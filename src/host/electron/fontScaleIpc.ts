/** Persists the renderer font scale and broadcasts bounded changes to every window. */

import { BrowserWindow } from 'electron';
import type { IpcMain } from 'electron';
import { IpcEvent, IpcInvoke } from '../../transport/ipcRoutes';
import { createLogger } from '../../library/logger';

const logger = createLogger('host:ipc:font-scale');

type SettingsStore = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
};

type RegisterFontScaleIpcOptions = {
    ipcMain: IpcMain;
    settings: SettingsStore;
};

const clampFontScale = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return 1;
    const min = 0.7; const max = 1.4;
    return Math.min(max, Math.max(min, n));
};

export const registerFontScaleIpc = (options: RegisterFontScaleIpcOptions): void => {
    const { ipcMain, settings } = options;

    ipcMain.handle(IpcInvoke.fontScaleGet, () => {
        return clampFontScale(settings.get('fontScale'));
    });

    ipcMain.handle(IpcInvoke.fontScaleSet, (_event, value: unknown) => {
        const clamped = clampFontScale(value);
        settings.set('fontScale', clamped);
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                try { win.webContents.send(IpcEvent.fontScaleChanged, clamped); } catch (error) {
                    logger.warn('failed to broadcast font scale', { error });
                }
            }
        });
        return clamped;
    });
};
