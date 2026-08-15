/** Applies variable metadata/category edits and keeps XML shadow state synchronized. */

import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { createLogger } from '../../library/logger';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import {
    applyVariableCategoriesPatchToVarXmlJs,
    applyVariableMetaPatchToVarXmlJs,
} from '../../modules/metadata/mutations/codebookMutations';
import { prefixXmlFragment } from '../../modules/metadata/fragments/shadowXml';
import * as hostView from './codebookHostView';

type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

type RegisterVariableUpdateIpcOptions = {
    ensureVarFragmentFromBackend: (backend: Backend, varName: string) => Promise<string | null>;
    getBackend: () => Backend;
    ipcMain: IpcMain;
    readVarXmlFragmentFast: (varName: string) => Promise<VarXmlFragment | null>;
};

const log = createLogger('host:ipc:variable-update');

const errorMessage = (error: unknown): string => {
    return error instanceof Error ? error.message : String(error);
};

export const registerVariableUpdateIpc = (options: RegisterVariableUpdateIpcOptions): void => {
    const { ensureVarFragmentFromBackend, getBackend, ipcMain, readVarXmlFragmentFast } = options;

    ipcMain.handle(IpcInvoke.updateVariableMeta, async (_event, variableName: unknown, patch: unknown) => {
        try { cdb.markUserAction(); } catch (error) {
            log.debug('failed to mark variable metadata update as user action', { error });
        }
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        const patchObj = (patch && typeof patch === 'object') ? (patch as Record<string, unknown>) : {};
        try {
            const backend = getBackend();
            const res = await cdbact.updateVariableMeta(backend, name, patchObj);
            if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
            try { cdb.setDataDscrTouched(true); } catch (error) {
                log.warn('failed to mark dataDscr touched after metadata update', { name, error });
            }
            try { cdb.setCodebookDirty(true); } catch (error) {
                log.warn('failed to mark codebook dirty after metadata update', { name, error });
            }
            try {
                const index = cdb.getVarXmlIndex();
                const entry = index?.vars.get(name) ?? null;
                const existingOverride = cdb.getVarXmlOverride(name);
                const fast = existingOverride?.xml
                    ? { xml: existingOverride.xml, prefix: existingOverride.prefix || '' }
                    : await readVarXmlFragmentFast(name);
                let currentXml = fast?.xml || '';
                if (!currentXml) {
                    const built = await ensureVarFragmentFromBackend(backend, name);
                    if (built) currentXml = built;
                }
                if (!currentXml) {
                    return { ok: false, reason: 'fragment-sync-failed', error: 'variable XML fragment unavailable' };
                }
                const out = applyVariableMetaPatchToVarXmlJs(currentXml, patchObj ?? {}, {
                    language: cdb.getSelectedDocumentLanguage(),
                    languages: cdb.getDocumentLanguageState().languages,
                });
                if (!out.ok || typeof out.xml !== 'string') {
                    return { ok: false, reason: 'fragment-sync-failed', error: out.error || 'variable XML patch failed' };
                }
                const outXml = out.xml;
                const prefix = (existingOverride?.prefix ?? fast?.prefix ?? entry?.prefix ?? '') || '';
                const outPrefixed = prefixXmlFragment(outXml, prefix);
                await cdbact.persistVarFragmentAndOrder(name, outPrefixed);
                cdb.setVarXmlOverride(name, outPrefixed, prefix);
                cdb.setVarXmlFragment(name, outPrefixed, prefix);
                cdb.recordLabelTranslationChangesFromXml(`variable:${name}`, currentXml, outPrefixed);
                hostView.broadcastDocumentLanguageState();
                cdbact.scheduleShadowRebuild();
            } catch (error) {
                log.warn('failed to update variable XML fragment after metadata patch', { name, error });
                return { ok: false, reason: 'fragment-sync-failed', error: errorMessage(error) };
            }
            return { ok: true, name: res.name };
        } catch (error) {
            return { ok: false, reason: 'apply-failed', error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.updateVariableCategories, async (_event, variableName: unknown, payload: unknown) => {
        try { cdb.markUserAction(); } catch (error) {
            log.debug('failed to mark category update as user action', { error });
        }
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        const obj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
        try {
            const backend = getBackend();
            const res = await cdbact.updateVariableCategories(backend, name, obj);
            if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
            try { cdb.setDataDscrTouched(true); } catch (error) {
                log.warn('failed to mark dataDscr touched after category update', { name, error });
            }
            try { cdb.setCodebookDirty(true); } catch (error) {
                log.warn('failed to mark codebook dirty after category update', { name, error });
            }
            try {
                const index = cdb.getVarXmlIndex();
                const entry = index?.vars.get(name) ?? null;
                const existingOverride = cdb.getVarXmlOverride(name);
                const fast = existingOverride?.xml
                    ? { xml: existingOverride.xml, prefix: existingOverride.prefix || '' }
                    : await readVarXmlFragmentFast(name);
                let currentXml = fast?.xml || '';
                if (!currentXml) {
                    const built = await ensureVarFragmentFromBackend(backend, name);
                    if (built) currentXml = built;
                }
                if (!currentXml) {
                    return { ok: false, reason: 'fragment-sync-failed', error: 'variable XML fragment unavailable' };
                }
                const out = applyVariableCategoriesPatchToVarXmlJs(currentXml, obj ?? {}, {
                    language: cdb.getSelectedDocumentLanguage(),
                    languages: cdb.getDocumentLanguageState().languages,
                });
                if (!out.ok || typeof out.xml !== 'string') {
                    return { ok: false, reason: 'fragment-sync-failed', error: out.error || 'variable XML patch failed' };
                }
                const outXml = out.xml;
                const prefix = (existingOverride?.prefix ?? fast?.prefix ?? entry?.prefix ?? '') || '';
                const outPrefixed = prefixXmlFragment(outXml, prefix);
                await cdbact.persistVarFragmentAndOrder(name, outPrefixed);
                cdb.setVarXmlOverride(name, outPrefixed, prefix);
                cdb.setVarXmlFragment(name, outPrefixed, prefix);
                cdb.recordLabelTranslationChangesFromXml(`variable:${name}`, currentXml, outPrefixed);
                hostView.broadcastDocumentLanguageState();
                cdbact.scheduleShadowRebuild();
            } catch (error) {
                log.warn('failed to update variable XML fragment after category patch', { name, error });
                return { ok: false, reason: 'fragment-sync-failed', error: errorMessage(error) };
            }
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: 'apply-failed', error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.updateVariableDocState, async (_event, variableName: unknown, docState: unknown) => {
        try { cdb.markUserAction(); } catch (error) {
            log.debug('failed to mark variable doc-state update as user action', { error });
        }
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        const obj = (docState && typeof docState === 'object') ? (docState as Record<string, unknown>) : {};
        try {
            const backend = getBackend();
            const res = await cdbact.updateVariableDocState(backend, name, obj);
            if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
            try { cdb.setDataDscrTouched(true); } catch (error) {
                log.warn('failed to mark dataDscr touched after doc-state update', { name, error });
            }
            try { cdb.setCodebookDirty(true); } catch (error) {
                log.warn('failed to mark codebook dirty after doc-state update', { name, error });
            }
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: 'apply-failed', error: errorMessage(error) };
        }
    });
};
