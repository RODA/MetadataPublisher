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

type RegisterCodebookCoreIpcOptions = {
    ipcMain: IpcMain;
    applyCodebookMutation: ApplyCodebookMutation;
};

export const createApplyCodebookMutation = (): ApplyCodebookMutation => {
    return (payload: string) => {
        const loaded = cdb.getLoadedCodebook();
        if (!loaded || typeof loaded !== 'object') {
            return { ok: false as const, reason: 'no-codebook' as const };
        }
        const result = applyCodebookCommandJs(loaded, payload);
        if (!result.ok) {
            return { ok: false as const, reason: 'apply-failed' as const, error: result.error };
        }
        cdb.setLoadedCodebook(loaded);
        try { cdb.setCodebookDirty(true); } catch {}
        hostView.broadcastMonolangValue(cdb.getMonolang());
        hostView.broadcastLoadedCodebook({ book: cdb.getLoadedCodebook() });
        cdbact.scheduleShadowRebuild();
        return { ok: true as const };
    };
};

export const registerCodebookCoreIpc = (options: RegisterCodebookCoreIpcOptions): void => {
    const { applyCodebookMutation, ipcMain } = options;

    ipcMain.handle(IpcInvoke.getXmlCodebook, () => cdb.getLoadedCodebook());
    ipcMain.handle(IpcInvoke.monolangGet, () => cdb.getMonolang());
    ipcMain.handle(IpcInvoke.applyCodebookCommand, async (_event, cmdJson: unknown) => {
        try { cdb.markUserAction(); } catch {}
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
