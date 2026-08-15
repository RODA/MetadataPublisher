/** Registers whole-codebook IPC operations and commits validated mutation batches atomically. */

import type { IpcMain } from 'electron';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { createLogger } from '../../library/logger';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import { applyCodebookCommandJs } from '../../modules/metadata/mutations/codebookMutations';
import * as hostView from './codebookHostView';

const logger = createLogger('host:ipc:codebook');

export type ApplyCodebookMutation = (payload: string) => {
    ok: boolean;
    reason?: string;
    error?: unknown;
};

export type ApplyCodebookMutations = (payloads: string[]) => ReturnType<ApplyCodebookMutation>;

type RegisterCodebookCoreIpcOptions = {
    ipcMain: IpcMain;
    applyCodebookMutation: ApplyCodebookMutation;
};

export const createApplyCodebookMutations = (): ApplyCodebookMutations => {
    return (payloads: string[]) => {
        const loaded = cdb.getLoadedCodebook();
        if (!loaded || typeof loaded !== 'object') {
            return { ok: false as const, reason: 'no-codebook' as const };
        }

        // Apply the complete batch to a clone so a failed command cannot leave the
        // live codebook half-mutated.
        const working = JSON.parse(JSON.stringify(loaded));
        for (const payload of payloads) {
            const result = applyCodebookCommandJs(working, payload);
            if (!result.ok) {
                return { ok: false as const, reason: 'apply-failed' as const, error: result.error };
            }
        }

        cdb.setLoadedCodebook(working);
        cdb.recordLabelTranslationChanges('codebook', loaded, working);
        cdb.setCodebookDirty(true);
        hostView.broadcastMonolangValue(cdb.getMonolang());
        hostView.broadcastDocumentLanguageState();
        hostView.broadcastLoadedCodebook({ book: cdb.getLoadedCodebook() });
        cdbact.scheduleShadowRebuild();
        return { ok: true as const };
    };
};

export const createApplyCodebookMutation = (
    applyCodebookMutations: ApplyCodebookMutations = createApplyCodebookMutations()
): ApplyCodebookMutation => {
    return (payload: string) => applyCodebookMutations([payload]);
};

export const registerCodebookCoreIpc = (options: RegisterCodebookCoreIpcOptions): void => {
    const { applyCodebookMutation, ipcMain } = options;

    ipcMain.handle(IpcInvoke.getXmlCodebook, () => hostView.cloneCodebookForRenderer(cdb.getLoadedCodebook()));
    ipcMain.handle(IpcInvoke.monolangGet, () => cdb.getMonolang());
    ipcMain.handle(IpcInvoke.documentLanguageGet, () => cdb.getDocumentLanguageState());
    ipcMain.handle(IpcInvoke.documentLanguageSet, (_event, language: unknown) => {
        const ok = cdb.setSelectedDocumentLanguage(typeof language === 'string' ? language : '');
        const state = cdb.getDocumentLanguageState();
        if (ok) hostView.broadcastDocumentLanguageState(state);
        return ok ? { ok: true, state } : { ok: false, reason: 'invalid-language', state };
    });
    ipcMain.handle(IpcInvoke.documentLanguageConfirm, () => {
        const ok = cdb.confirmSelectedDocumentLanguageReviews();
        const state = cdb.getDocumentLanguageState();
        if (ok) hostView.broadcastDocumentLanguageState(state);
        return ok ? { ok: true, state } : { ok: false, reason: 'nothing-to-confirm', state };
    });
    ipcMain.handle(IpcInvoke.applyCodebookCommand, async (_event, cmdJson: unknown) => {
        cdb.markUserAction();
        const payload = typeof cmdJson === 'string' ? cmdJson : '';
        if (!payload) return { ok: false, reason: 'invalid-command' };
        try {
            return applyCodebookMutation(payload);
        } catch (e) {
            logger.error('apply codebook command failed', { error: e, payload });
            return { ok: false, reason: 'apply-failed', error: String((e as any)?.message ?? e) };
        }
    });
};
