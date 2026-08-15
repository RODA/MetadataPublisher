/** Applies documentation-editor commands to variable XML and reconciles derived metadata. */

import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { createLogger } from '../../library/logger';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import {
    applyCommandToVarXmlJs,
    deriveVarSignalsFromVarXmlJs,
} from '../../modules/metadata/mutations/codebookMutations';
import { prefixXmlFragment } from '../../modules/metadata/fragments/shadowXml';
import * as hostView from './codebookHostView';

const logger = createLogger('host:ipc:variable-xml');

type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

type RegisterVariableXmlCommandIpcOptions = {
    ensureVarFragmentFromBackend: (backend: Backend, varName: string) => Promise<string | null>;
    getBackend: () => Backend;
    ipcMain: IpcMain;
    readVarXmlFragmentFast: (varName: string) => Promise<VarXmlFragment | null>;
};

export const registerVariableXmlCommandIpc = (options: RegisterVariableXmlCommandIpcOptions): void => {
    const { ensureVarFragmentFromBackend, getBackend, ipcMain, readVarXmlFragmentFast } = options;

    ipcMain.handle(IpcInvoke.applyVariableDocCommand, async (_event, variableName: unknown, cmdJson: unknown) => {
        try { cdb.markUserAction(); } catch (error) {
            logger.debug('failed to mark variable XML command as user action', { error });
        }
        const name = typeof variableName === 'string' ? variableName : '';
        const payload = typeof cmdJson === 'string' ? cmdJson : '';
        if (!name || !payload) return { ok: false, reason: 'invalid-command' };
        try {
            const backend = getBackend();
            const index = cdb.getVarXmlIndex();
            const shadowPath = cdb.getShadowXmlPath();
            const entry = index?.vars.get(name) ?? null;
            if (!shadowPath) {
                return { ok: false, reason: 'shadow-not-ready' };
            }

            // Read current <var> XML from overrides or from source, apply the command in JS,
            // then store the updated fragment as an override and rebuild the shadow file in background.
            const existingOverride = cdb.getVarXmlOverride(name);
            let currentXml = existingOverride?.xml || '';
            if (!currentXml) {
                const fast = await readVarXmlFragmentFast(name);
                if (fast?.xml) currentXml = fast.xml;
            }
            if (!currentXml) {
                // Foreign source: create on demand from dataset metadata.
                const built = await ensureVarFragmentFromBackend(backend, name);
                if (built) currentXml = built;
            }
            if (!currentXml) {
                return { ok: false, reason: 'shadow-not-ready' };
            }
            const finalRes = applyCommandToVarXmlJs(currentXml, payload);
            if (!finalRes.ok || typeof finalRes.xml !== 'string') {
                logger.error('apply variable XML command failed', {
                    variable: name,
                    error: finalRes.error,
                    command: payload,
                });
                return { ok: false, reason: 'apply-failed', error: finalRes.error };
            }

            const outXml = finalRes.xml;
            const prefix = (existingOverride?.prefix ?? entry?.prefix ?? '') || '';
            const outPrefixed = prefixXmlFragment(outXml, prefix);
            try {
                await cdbact.persistVarFragmentAndOrder(name, outPrefixed);
            } catch (error) {
                logger.error('persist variable XML command failed', { name, error });
                return {
                    ok: false,
                    reason: 'fragment-sync-failed',
                    error: String((error as any)?.message ?? error),
                };
            }
            cdb.setVarXmlOverride(name, outPrefixed, prefix);
            cdb.setVarXmlFragment(name, outPrefixed, prefix);
            cdb.recordLabelTranslationChangesFromXml(`variable:${name}`, currentXml, outPrefixed);
            hostView.broadcastDocumentLanguageState();
            try { cdb.setDataDscrTouched(true); } catch (error) {
                logger.warn('failed to mark dataDscr touched after variable XML command', { name, error });
            }
            try { cdb.setCodebookDirty(true); } catch (error) {
                logger.warn('failed to mark codebook dirty after variable XML command', { name, error });
            }

            // If Documentation edits touched labels/missing values, keep the dataset metadata in sync.
            // This is best-effort and must not block UI.
            try {
                const signal = deriveVarSignalsFromVarXmlJs(outPrefixed);
                if (!signal) throw new Error('no-signal');
                void cdbact.updateDatasetVarSignalsBatchVoid(
                    backend,
                    [{ name, signal }]
                );
            } catch (error) {
                logger.warn('failed to update dataset signals after variable XML command', { name, error });
            }

            cdbact.scheduleShadowRebuild();
            return { ok: true, xml: outPrefixed };
        } catch (e) {
            logger.error('apply variable doc command failed', { error: e });
            return { ok: false, reason: 'apply-failed', error: String((e as any)?.message ?? e) };
        }
    });

    ipcMain.handle(IpcInvoke.variableXmlFragment, async (_event, variableName: unknown) => {
        const name = typeof variableName === 'string' ? variableName : '';
        if (!name) return { ok: false, reason: 'invalid-name' };
        try {
            const out = await readVarXmlFragmentFast(name);
            if (out?.xml) return { ok: true, xml: out.xml, xmlns: out.xmlns || '', prefix: out.prefix || '' };
            return { ok: false, reason: 'not-found' };
        } catch (e) {
            return { ok: false, reason: 'read-failed', error: String((e as any)?.message ?? e) };
        }
    });
};
