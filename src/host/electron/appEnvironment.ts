/** Exposes Electron-owned environment values without leaking Electron into shared modules. */

import { app } from 'electron';

export const getHostAppVersion = (): string => {
    return app.getVersion ? app.getVersion() : 'unknown';
};

export const getHostUserDataDir = (): string => {
    return app.getPath('userData');
};

export const isHostPackaged = (): boolean => {
    return Boolean((app as unknown as { isPackaged?: boolean } | undefined)?.isPackaged);
};
