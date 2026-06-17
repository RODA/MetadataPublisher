import type { Backend } from '../../backend';
import { escapeForR } from '../../backend/rUtils';
import { runOrThrowNoUi } from '../runtime/rBackend';
import { deriveVarSignalsFromVarXmlJs, type VarSignalPayload } from '../mutations/codebookMutations';
import { startVarXmlIndex, type VarXmlIndex } from './varXmlIndex';

export type VarSignalsBatchItem = { name: string; signal: VarSignalPayload };

type BackgroundVarIndexDeps = {
    getBackend: () => Backend;
    setVarXmlIndex: (index: VarXmlIndex | null) => void;
    readFragment: (filePath: string, start: number, end: number) => Promise<string>;
    setVarXmlFragment: (name: string, xml: string, prefix?: string) => void;
    persistVarFragmentAndOrder: (name: string, xml: string) => Promise<void>;
    isUserActive: (idleMs: number) => boolean;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const updateDatasetVarSignalsBatchVoid = async (
    backend: Backend,
    items: VarSignalsBatchItem[]
) => {
    if (!items.length) return;
    try {
        const payload = escapeForR(JSON.stringify({ vars: items }));
        await runOrThrowNoUi(
            backend,
            `update_dataset_var_signals_batch("${payload}")`,
            { returnValue: false }
        );
    } catch {
        // ignore; best-effort background task
    }
};

export const createBackgroundVarIndexController = (deps: BackgroundVarIndexDeps) => {
    let bgIndexAbort: { aborted: boolean } | null = null;
    let bgIndexStartTimer: ReturnType<typeof setTimeout> | null = null;

    const abort = () => {
        if (bgIndexStartTimer) {
            clearTimeout(bgIndexStartTimer);
            bgIndexStartTimer = null;
        }
        if (bgIndexAbort) bgIndexAbort.aborted = true;
    };

    const start = (hostFilePath: string) => {
        if (bgIndexAbort) bgIndexAbort.aborted = true;
        const token = { aborted: false };
        bgIndexAbort = token;

        const index = ((): ReturnType<typeof startVarXmlIndex> | null => {
            try { return startVarXmlIndex(hostFilePath); } catch { return null; }
        })();
        if (!index) return;
        deps.setVarXmlIndex(index);

        const backend = deps.getBackend();
        const names: string[] = [];

        const run = async () => {
            const eagerCount = 60;
            let eagerProcessed = 0;
            for (let tries = 0; tries < 50 && !token.aborted; tries += 1) {
                const current = Array.from(index.vars.keys());
                if (current.length) {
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
                const items = batch.splice(0, batch.length);
                lastFlushAt = now;
                await updateDatasetVarSignalsBatchVoid(backend, items);
            };

            let cursor = 0;
            while (!token.aborted) {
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

                try {
                    const xml = await deps.readFragment(index.filePath, entry.start, entry.end);
                    try { deps.setVarXmlFragment(varName, xml, entry.prefix || ''); } catch {}
                    try { await deps.persistVarFragmentAndOrder(varName, xml); } catch {}
                    const signal = deriveVarSignalsFromVarXmlJs(xml);
                    if (!signal) continue;
                    batch.push({ name: varName, signal });
                    eagerProcessed += 1;
                    await flush(false);
                } catch {
                    // ignore; continue
                }
            }

            if (!token.aborted) await flush(true);
        };

        void run();
    };

    const schedule = (hostFilePath: string, delayMs = 250) => {
        if (bgIndexStartTimer) {
            clearTimeout(bgIndexStartTimer);
            bgIndexStartTimer = null;
        }
        const filePath = String(hostFilePath || '');
        if (!filePath) return;
        bgIndexStartTimer = setTimeout(() => {
            bgIndexStartTimer = null;
            start(filePath);
        }, Math.max(0, Number(delayMs) || 0));
    };

    return { abort, schedule };
};
