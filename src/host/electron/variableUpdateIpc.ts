import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import {
    applyVariableCategoriesPatchToVarXmlJs,
    applyVariableMetaPatchToVarXmlJs,
} from '../../modules/metadata/mutations/codebookMutations';
import { prefixXmlFragment } from '../../modules/metadata/fragments/shadowXml';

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

const invalidateForeignDataDscrCache = (): void => {
    try { (cdbact as any).invalidateForeignDataDscrCache?.(cdb.getLoadedCodebookSourcePath()); } catch {}
};

export const registerVariableUpdateIpc = (options: RegisterVariableUpdateIpcOptions): void => {
    const { ensureVarFragmentFromBackend, getBackend, ipcMain, readVarXmlFragmentFast } = options;

    ipcMain.handle(IpcInvoke.updateVariableMeta, async (_event, variableName: unknown, patch: unknown) => {
        try { cdb.markUserAction(); } catch {}
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        const patchObj = (patch && typeof patch === 'object') ? (patch as Record<string, unknown>) : {};
        try {
            const backend = getBackend();
            const res = await cdbact.updateVariableMeta(backend, name, patchObj);
            if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
            try { cdb.setDataDscrTouched(true); } catch {}
            try { cdb.setCodebookDirty(true); } catch {}
            invalidateForeignDataDscrCache();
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
                if (currentXml) {
                    const out = applyVariableMetaPatchToVarXmlJs(currentXml, patchObj ?? {});
                    if (out.ok && typeof out.xml === 'string') {
                        const outXml = out.xml;
                        const prefix = (existingOverride?.prefix ?? fast?.prefix ?? entry?.prefix ?? '') || '';
                        const outPrefixed = prefixXmlFragment(outXml, prefix);
                        cdb.setVarXmlOverride(name, outPrefixed, prefix);
                        cdb.setVarXmlFragment(name, outPrefixed, prefix);
                        void cdbact.persistVarFragmentShadowVoid(name, outPrefixed);
                        cdbact.scheduleShadowRebuild();
                    }
                }
            } catch {}
            return { ok: true, name: res.name };
        } catch {
            return { ok: false, reason: 'apply-failed' };
        }
    });

    ipcMain.handle(IpcInvoke.updateVariableCategories, async (_event, variableName: unknown, payload: unknown) => {
        try { cdb.markUserAction(); } catch {}
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        const obj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
        try {
            const backend = getBackend();
            const res = await cdbact.updateVariableCategories(backend, name, obj);
            if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
            try { cdb.setDataDscrTouched(true); } catch {}
            try { cdb.setCodebookDirty(true); } catch {}
            invalidateForeignDataDscrCache();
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
                if (currentXml) {
                    const out = applyVariableCategoriesPatchToVarXmlJs(currentXml, obj ?? {});
                    if (out.ok && typeof out.xml === 'string') {
                        const outXml = out.xml;
                        const prefix = (existingOverride?.prefix ?? fast?.prefix ?? entry?.prefix ?? '') || '';
                        const outPrefixed = prefixXmlFragment(outXml, prefix);
                        cdb.setVarXmlOverride(name, outPrefixed, prefix);
                        cdb.setVarXmlFragment(name, outPrefixed, prefix);
                        void cdbact.persistVarFragmentShadowVoid(name, outPrefixed);
                        cdbact.scheduleShadowRebuild();
                    }
                }
            } catch {}
            return { ok: true };
        } catch {
            return { ok: false, reason: 'apply-failed' };
        }
    });

    ipcMain.handle(IpcInvoke.updateVariableDocState, async (_event, variableName: unknown, docState: unknown) => {
        try { cdb.markUserAction(); } catch {}
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        const obj = (docState && typeof docState === 'object') ? (docState as Record<string, unknown>) : {};
        try {
            const backend = getBackend();
            const res = await cdbact.updateVariableDocState(backend, name, obj);
            if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
            try { cdb.setDataDscrTouched(true); } catch {}
            try { cdb.setCodebookDirty(true); } catch {}
            invalidateForeignDataDscrCache();
            return { ok: true };
        } catch {
            return { ok: false, reason: 'apply-failed' };
        }
    });
};
