/** Shared readiness, error-reporting, and result-normalization helpers for backend callers. */

import { i18n } from '../../i18n';
import * as hostDialogs from '../../host/electron/codebookFileDialogs';
import type { Backend, BackendRunResult } from './types';

export const showBackendError = (message: string) => {
    try {
        hostDialogs.showErrorBox(i18n.t('messages.rerror'), message);
    } catch {}
};

export const ensureBackendReady = async (backend: Backend): Promise<boolean> => {
    try {
        const init = await backend.ensureReady();
        return init === 'ready';
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message) {
            showBackendError(message);
        }
        return false;
    }
};

export const runOrThrow = async (
    backend: Backend,
    cmd: string,
    opts?: { returnValue?: boolean; silent?: boolean }
): Promise<unknown> => {
    const res: BackendRunResult = await backend.run(cmd, { returnValue: opts?.returnValue }).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, error: message };
    });
    if (!res.ok) {
        const message = String(res.error ?? 'Backend error');
        if (!opts?.silent) {
            showBackendError(message);
        }
        throw new Error(message);
    }
    return res.result;
};
