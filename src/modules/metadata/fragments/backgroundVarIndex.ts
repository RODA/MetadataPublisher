/** Builds variable-fragment indexes incrementally without competing with foreground work. */

import type { Backend } from '../../backend';
import { createLogger } from '../../../library/logger';
import { runMetadataCommandOrThrowNoUi } from '../runtime/rBackend';
import {
    updateDatasetVarSignalsBatchCommand,
    updateDatasetVarSignalsBatchRequest,
} from '../runtime/rCommands';
import { deriveVarSignalsFromVarXmlJs, type VarSignalPayload } from '../mutations/codebookMutations';
import { startVarXmlIndex, type VarXmlIndex } from './varXmlIndex';

export type VarSignalsBatchItem = { name: string; signal: VarSignalPayload };

type BackgroundVarIndexDeps = {
    getBackend: () => Backend;
    setVarXmlIndex: (index: VarXmlIndex | null) => void;
    readFragment: (filePath: string, start: number, end: number) => Promise<string>;
    setVarXmlFragment: (name: string, xml: string, prefix?: string) => void;
    persistVarFragmentAndOrder: (name: string, xml: string) => Promise<void>;
    getVarXmlOverride?: (name: string) => { xml: string } | null | undefined;
    primeLanguageProjections?: (name: string, xml: string) => void;
    isUserActive: (idleMs: number) => boolean;
    onResult?: (result: BackgroundVarIndexResult) => void;
};

export type BackgroundVarIndexResult =
    | { ok: true; status: 'completed'; processed: number; failures: number }
    | { ok: true; status: 'aborted'; processed: number; failures: number }
    | { ok: false; status: 'failed'; error: string; processed: number; failures: number };

const log = createLogger('metadata:background-index');
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const updateDatasetVarSignalsBatchVoid = async (
    backend: Backend,
    items: VarSignalsBatchItem[]
) => {
    if (!items.length) return;
    try {
        await runMetadataCommandOrThrowNoUi(
            backend,
            updateDatasetVarSignalsBatchRequest(items),
            updateDatasetVarSignalsBatchCommand(items),
            { returnValue: false }
        );
    } catch (error) {
        log.debug('failed to update dataset variable signals batch', {
            count: items.length,
            error,
        });
    }
};

export const createBackgroundVarIndexController = (deps: BackgroundVarIndexDeps) => {
    let bgIndexAbort: { aborted: boolean; index?: VarXmlIndex } | null = null;
    let bgIndexStartTimer: ReturnType<typeof setTimeout> | null = null;
    let scheduledResolve: ((result: BackgroundVarIndexResult) => void) | null = null;
    let scheduledPromise: Promise<BackgroundVarIndexResult> | null = null;
    let runInFlight: Promise<BackgroundVarIndexResult> | null = null;
    let lastResult: BackgroundVarIndexResult | null = null;
    let pauseCount = 0;
    const resumeWaiters = new Set<() => void>();
    const activeSteps = new Set<Promise<void>>();
    const wakePausedJobs = () => { for (const wake of resumeWaiters) wake(); resumeWaiters.clear(); };
    const waitUntilResumed = async (token: { aborted: boolean }) => {
        while (pauseCount && !token.aborted) {
            await new Promise<void>(resolve => resumeWaiters.add(resolve));
        }
    };
    const trackStep = async (step: () => Promise<void>) => {
        const promise = step();
        activeSteps.add(promise);
        try { await promise; } finally { activeSteps.delete(promise); }
    };
    const pause = async (): Promise<() => void> => {
        pauseCount++;
        let released = false;
        const resume = () => {
            if (released) return;
            released = true;
            pauseCount--;
            wakePausedJobs();
        };
        try {
            await Promise.all([...activeSteps]);
            return resume;
        } catch (error) {
            resume();
            throw error;
        }
    };


    const publish = (result: BackgroundVarIndexResult): BackgroundVarIndexResult => {
        lastResult = result;
        try { deps.onResult?.(result); } catch {}
        return result;
    };

    const abort = () => {
        wakePausedJobs();
        if (bgIndexStartTimer) {
            clearTimeout(bgIndexStartTimer);
            bgIndexStartTimer = null;
            const result = publish({ ok: true, status: 'aborted', processed: 0, failures: 0 });
            scheduledResolve?.(result);
            scheduledResolve = null;
            scheduledPromise = null;
        }
        if (bgIndexAbort) {
            bgIndexAbort.aborted = true;
            try { bgIndexAbort.index?.stop(); } catch (error) {
                log.warn('failed to stop variable XML index', { error });
            }
        }
    };

    const start = (hostFilePath: string): Promise<BackgroundVarIndexResult> => {
        if (bgIndexAbort) {
            bgIndexAbort.aborted = true;
            try { bgIndexAbort.index?.stop(); } catch (error) {
                log.warn('failed to stop replaced variable XML index', { error });
            }
        }
        const token: { aborted: boolean; index?: VarXmlIndex } = { aborted: false };
        bgIndexAbort = token;

        const index = ((): ReturnType<typeof startVarXmlIndex> | null => {
            try { return startVarXmlIndex(hostFilePath); } catch (error) {
                log.warn('failed to start variable XML index', { hostFilePath, error });
                return null;
            }
        })();
        if (!index) {
            return Promise.resolve(publish({
                ok: false,
                status: 'failed',
                error: 'variable XML index could not be started',
                processed: 0,
                failures: 0,
            }));
        }
        token.index = index;
        deps.setVarXmlIndex(index);

        const names: string[] = [];

        const run = async (): Promise<BackgroundVarIndexResult> => {
            const backend = deps.getBackend();
            // Prime enough variables for the initial UI quickly, then switch to
            // larger, less frequent batches and yield whenever the user is active.
            const eagerCount = 60;
            let eagerProcessed = 0;
            let processed = 0;
            let failures = 0;
            for (let tries = 0; tries < 50 && !token.aborted; tries += 1) {
                const current = Array.from(index.vars.keys());
                if (current.length || index.ready) {
                    names.push(...current);
                    break;
                }
                await sleep(100);
            }

            const batch: VarSignalsBatchItem[] = [];
            let lastFlushAt = Date.now();
            const flush = async (force = false) => {
                if (!batch.length) return;
                const now = Date.now();
                if (!force) {
                    if (eagerProcessed < eagerCount) {
                        if (now - lastFlushAt < 250 && batch.length < 8) return;
                    } else if (now - lastFlushAt < 1800 && batch.length < 20) {
                        return;
                    }
                }
                const items = batch.splice(0, batch.length).map(item => {
                    const edited = deps.getVarXmlOverride?.(item.name);
                    const signal = edited?.xml ? deriveVarSignalsFromVarXmlJs(edited.xml) : null;
                    return signal ? { ...item, signal } : item;
                });
                lastFlushAt = now;
                await updateDatasetVarSignalsBatchVoid(backend, items);
            };

            let cursor = 0;
            while (!token.aborted) {
                await waitUntilResumed(token);
                if (token.aborted) break;
                if (pauseCount) continue;
                const current = Array.from(index.vars.keys());
                if (current.length > names.length) {
                    names.push(...current.slice(names.length));
                }

                if (cursor >= names.length) {
                    if (index.ready) break;
                    await sleep(150);
                    continue;
                }

                if (eagerProcessed >= eagerCount && deps.isUserActive(1200)) {
                    await sleep(200);
                    continue;
                }

                const varName = names[cursor++];
                const entry = index.vars.get(varName);
                if (!entry) continue;

                await trackStep(async () => {
                    try {
                        const sourceXml = await deps.readFragment(index.filePath, entry.start, entry.end);
                        const xml = deps.getVarXmlOverride?.(varName)?.xml || sourceXml;
                        if (token.aborted) return;
                        try { deps.setVarXmlFragment(varName, xml, entry.prefix || ''); } catch (error) {
                            failures += 1;
                            log.warn('failed to cache background-indexed variable fragment', { name: varName, error });
                        }
                        try { await deps.persistVarFragmentAndOrder(varName, xml); } catch (error) {
                            failures += 1;
                            log.warn('failed to persist background-indexed variable fragment', { name: varName, error });
                        }
                        if (token.aborted) return;
                        if (!deps.isUserActive(1200)) {
                            try { deps.primeLanguageProjections?.(varName, xml); } catch (error) {
                                failures += 1;
                                log.debug('failed to prime variable language projections', { name: varName, error });
                            }
                        }
                        const signal = deriveVarSignalsFromVarXmlJs(xml);
                        if (!signal) return;
                        batch.push({ name: varName, signal });
                        eagerProcessed += 1;
                        processed += 1;
                        await flush(false);
                    } catch (error) {
                        failures += 1;
                        log.debug('failed to process background-indexed variable fragment', { name: varName, error });
                    }
                });
            }

            while (!token.aborted) {
                await waitUntilResumed(token);
                if (pauseCount) continue;
                if (!token.aborted) await trackStep(() => flush(true));
                break;
            }
            if (token.aborted) return { ok: true, status: 'aborted', processed, failures };
            if (index.error) {
                return {
                    ok: false,
                    status: 'failed',
                    error: `source-index-error:${index.error}`,
                    processed,
                    failures,
                };
            }
            return { ok: true, status: 'completed', processed, failures };
        };

        // The promise clears itself from the active-run slot in `finally`.
        let currentRun!: Promise<BackgroundVarIndexResult>;
        // eslint-disable-next-line prefer-const
        currentRun = run()
            .catch((error): BackgroundVarIndexResult => ({
                ok: false,
                status: 'failed',
                error: error instanceof Error ? error.message : String(error),
                processed: 0,
                failures: 0,
            }))
            .then(publish)
            .finally(() => {
                if (bgIndexAbort === token) bgIndexAbort = null;
                if (runInFlight === currentRun) runInFlight = null;
            });
        runInFlight = currentRun;
        return currentRun;
    };

    const schedule = (hostFilePath: string, delayMs = 250) => {
        abort();
        const filePath = String(hostFilePath || '');
        if (!filePath) {
            const result = publish({ ok: false, status: 'failed', error: 'missing-source-path', processed: 0, failures: 0 });
            return Promise.resolve(result);
        }
        let resolveJob!: (result: BackgroundVarIndexResult) => void;
        const currentScheduledPromise = new Promise<BackgroundVarIndexResult>((resolve) => {
            resolveJob = resolve;
        });
        scheduledPromise = currentScheduledPromise;
        scheduledResolve = resolveJob;
        bgIndexStartTimer = setTimeout(() => {
            bgIndexStartTimer = null;
            if (scheduledResolve === resolveJob) scheduledResolve = null;
            void start(filePath).then((result) => {
                resolveJob(result);
                if (scheduledPromise === currentScheduledPromise) scheduledPromise = null;
            });
        }, Math.max(0, Number(delayMs) || 0));
        return currentScheduledPromise;
    };

    return {
        abort,
        pause,
        getLastResult: () => lastResult,
        schedule,
        waitForIdle: () => scheduledPromise ?? runInFlight ?? Promise.resolve(lastResult ?? {
            ok: true as const,
            status: 'aborted' as const,
            processed: 0,
            failures: 0,
        }),
    };
};
