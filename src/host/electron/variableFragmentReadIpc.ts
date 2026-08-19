/**
 * Serves variable XML fragments and background cache priming while yielding to
 * foreground statistics work and recent user activity.
 */

import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import { deriveVarSignalsFromVarXmlJs } from '../../modules/metadata/mutations/codebookMutations';
import { createLogger } from '../../library/logger';

const logger = createLogger('host:ipc:variable-fragment-read');

type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

type RegisterVariableFragmentReadIpcOptions = {
    fetchVarFragmentsFromBackendBatch: (
        backend: Backend,
        variableNames: string[]
    ) => Promise<Map<string, string>>;
    getBackend: () => Backend;
    ipcMain: IpcMain;
    readVarXmlFragmentFast: (
        varName: string,
        options?: { preferSource?: boolean }
    ) => Promise<VarXmlFragment | null>;
};

export const registerVariableFragmentReadIpc = (options: RegisterVariableFragmentReadIpcOptions): void => {
    let foregroundStatsRequests = 0;

    options.ipcMain.handle(IpcInvoke.primeVariableFragmentsBatch, async (_event, variableNames: unknown) => {
        try {
            const names = Array.isArray(variableNames)
                ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
                : [];
            if (!names.length) return { ok: true, processed: [] as string[], remaining: [] as string[] };
            const backend = options.getBackend();
            const processed: string[] = [];
            let stopAt = names.length;
            let deferredReason: 'foreground' | 'user-active' | null = null;
            const missingForBatch: string[] = [];
            for (let i = 0; i < names.length; i += 1) {
                // Priming is opportunistic; foreground work must remain responsive.
                if (foregroundStatsRequests > 0) {
                    stopAt = i;
                    deferredReason = 'foreground';
                    break;
                }
                if (cdb.isUserActive(1200)) {
                    stopAt = i;
                    deferredReason = 'user-active';
                    break;
                }
                const name = names[i];
                const existing = await options.readVarXmlFragmentFast(name);
                if (existing?.xml) {
                    processed.push(name);
                    continue;
                }
                missingForBatch.push(name);
            }
            if (missingForBatch.length) {
                if (foregroundStatsRequests > 0) {
                    const remaining = names.filter((n) => !processed.includes(n));
                    return { ok: true, processed, remaining, deferred: 'foreground' };
                }
                const builtMap = await options.fetchVarFragmentsFromBackendBatch(backend, missingForBatch);
                for (const name of missingForBatch) {
                    const built = builtMap.get(name) ?? '';
                    if (!built) continue;
                    try {
                        cdb.setVarXmlFragment(name, built, '');
                        await cdbact.persistVarFragmentShadowVoid(name, built);
                        processed.push(name);
                    } catch (error) {
                        logger.warn('failed to cache primed variable fragment', { name, error });
                    }
                }
            }
            const remaining = names.slice(stopAt).filter((n) => !processed.includes(n));
            return { ok: true, processed, remaining, deferred: deferredReason };
        } catch (e) {
            return { ok: false, error: String((e as any)?.message ?? e), processed: [] as string[], remaining: [] as string[] };
        }
    });

    options.ipcMain.handle(IpcInvoke.variableCategoriesFromFragment, async (_event, variableName: unknown) => {
        const name = typeof variableName === 'string' ? variableName.trim() : '';
        if (!name) return null;
        try {
            const frag = await options.readVarXmlFragmentFast(name, { preferSource: true });
            if (!frag?.xml) return null;
            const signal = deriveVarSignalsFromVarXmlJs(frag.xml, cdb.getSelectedDocumentLanguage());
            if (!signal) return null;
            return {
                values: signal.categories.map((c) => String(c.value ?? '')),
                labels: signal.categories.map((c) => String(c.label ?? '')),
                na_values: Array.isArray(signal.missing_values) ? [...signal.missing_values] : [],
                na_range: signal.missing_range ?? null,
                possible_weight: undefined,
                type: [],
            };
        } catch (error) {
            throw new Error(`variable-categories-read-failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    });

    options.ipcMain.handle(IpcInvoke.describeVariable, async (_event, variableName: string, weightVariableName?: string) => {
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) throw new Error('invalid-variable-name');
        return cdbact.describeVariable(options.getBackend(), name, weightVariableName);
    });

    options.ipcMain.handle(IpcInvoke.describeVariableStats, async (_event, variableName: string, weightVariableName?: string) => {
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) throw new Error('invalid-variable-name');
        foregroundStatsRequests += 1;
        try {
            return await cdbact.describeVariableStats(options.getBackend(), name, weightVariableName);
        } finally {
            foregroundStatsRequests = Math.max(0, foregroundStatsRequests - 1);
        }
    });
};
