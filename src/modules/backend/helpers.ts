import { dialog } from 'electron';
import { i18n } from '../../i18n';
import type { Backend } from './types';

export const showBackendError = (message: string) => {
    try {
        dialog.showErrorBox(i18n.t('messages.rerror'), message);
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
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    const res = await backend.run(cmd, opts);
    if (!res.ok) {
        const message = String(res.error ?? 'Backend error');
        showBackendError(message);
        throw new Error(message);
    }
    return res.result;
};
