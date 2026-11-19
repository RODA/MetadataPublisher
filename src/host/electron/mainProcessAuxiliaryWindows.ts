/**
 * Owns picker and About window lifecycles, including modal-style main-window
 * covering, focus restoration, and external-link navigation guards.
 */

import { BrowserWindow, shell } from 'electron';
import * as path from 'path';
import { IpcEvent } from '../../transport/ipcRoutes';
import { createLogger } from '../../library/logger';

type WindowIdMap = { [key: string]: number };

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type AuxiliaryWindowManagerOptions = {
    background: boolean;
    development: boolean;
    hostDirname: string;
    windowIds: WindowIdMap;
    getMainWindow: () => BrowserWindow | null;
    getLocale: () => string;
    getAboutTitle: () => string;
    safeSend: SafeSend;
};

const log = createLogger('host:auxiliary-windows');

export type AuxiliaryWindowManager = {
    openPickerWindow: (options: any) => void;
    closePickerWindow: () => void;
    createAboutWindow: () => void;
};

export const createAuxiliaryWindowManager = (
    options: AuxiliaryWindowManagerOptions
): AuxiliaryWindowManager => {
    let pickerWindow: BrowserWindow | null = null;
    let aboutWindow: BrowserWindow | null = null;
    let pendingPickerOptions: any = null;
    let pickerCoversMain = false;

    const coverMainWindow = (): void => {
        if (pickerCoversMain) return;
        const mainWindow = options.getMainWindow();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        options.safeSend(mainWindow, 'addCover');
        pickerCoversMain = true;
    };

    const releaseMainWindow = (): void => {
        if (!pickerCoversMain) return;
        options.safeSend(options.getMainWindow(), 'removeCover');
        pickerCoversMain = false;
    };

    const restoreMainWindowFocus = (): void => {
        const mainWindow = options.getMainWindow();
        try {
            if (!options.background && mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
        } catch (error) {
            log.debug('failed to restore main window focus after picker close', { error });
        }
    };

    const createPickerWindow = (): void => {
        const mainWindow = options.getMainWindow();
        if (pickerWindow && !pickerWindow.isDestroyed()) {
            // Reuse the existing picker so repeated requests update its context
            // instead of creating competing auxiliary windows.
            coverMainWindow();
            if (pendingPickerOptions) {
                try { pickerWindow.webContents.send(IpcEvent.pickerOptions, pendingPickerOptions); } catch (error) {
                    log.warn('failed to update existing picker options', { error });
                }
                pendingPickerOptions = null;
            }

            if (!options.background) pickerWindow.show();
            return;
        }

        pickerWindow = new BrowserWindow({
            width: 1000,
            height: 750,
            minWidth: 720,
            minHeight: 640,
            center: true,
            parent: mainWindow ?? undefined,
            modal: false,
            show: false,
            focusable: !options.background,
            webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                preload: path.join(options.hostDirname, 'preload/preloadPicker.js'),
                sandbox: true,
            },
        });
        if (process.platform !== 'darwin') {
            try {
                pickerWindow.removeMenu();
                pickerWindow.setMenuBarVisibility(false);
            } catch (error) {
                log.debug('failed to hide picker menu', { error });
            }
        }

        pickerWindow.on('closed', () => {
            releaseMainWindow();
            pickerWindow = null;
            restoreMainWindowFocus();
        });

        coverMainWindow();

        void pickerWindow.loadFile(path.join(options.hostDirname, '../src/pages/picker.html')).catch((error) => {
            log.error('failed to load picker window', { error });
            if (pickerWindow && !pickerWindow.isDestroyed()) pickerWindow.close();
        });
        pickerWindow.webContents.once('did-finish-load', () => {
            options.safeSend(pickerWindow, IpcEvent.i18nLanguageChanged, options.getLocale());

            if (pendingPickerOptions) {
                options.safeSend(pickerWindow, IpcEvent.pickerOptions, pendingPickerOptions);
                pendingPickerOptions = null;
            }

            if (!options.background && pickerWindow && !pickerWindow.isDestroyed()) {
                pickerWindow.show();
            }
        });

        if (options.development) {
            pickerWindow.webContents.openDevTools({ mode: 'detach', activate: false });
        }

        options.windowIds.pickerWindow = pickerWindow.id;
    };

    const openPickerWindow = (pickerOptions: any): void => {
        pendingPickerOptions = pickerOptions || { mode: 'elements' };
        createPickerWindow();
    };

    const closePickerWindow = (): void => {
        if (pickerWindow && !pickerWindow.isDestroyed()) {
            pickerWindow.close();
        }
    };

    const createAboutWindow = (): void => {
        if (aboutWindow && !aboutWindow.isDestroyed()) {
            if (!options.background) aboutWindow.focus();
            return;
        }

        aboutWindow = new BrowserWindow({
            show: !options.background,
            focusable: !options.background,
            width: 610,
            height: 400,
            resizable: false,
            minimizable: false,
            maximizable: false,
            title: options.getAboutTitle(),
            parent: options.getMainWindow() ?? undefined,
            modal: false,
            center: true,
            webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                preload: path.join(options.hostDirname, 'preload/preloadAbout.js'),
                sandbox: true,
            },
        });

        if (process.platform === 'win32') {
            try {
                aboutWindow.removeMenu();
                aboutWindow.setMenuBarVisibility(false);
            } catch (error) {
                log.debug('failed to hide About menu', { error });
            }
        }

        aboutWindow.on('closed', () => {
            aboutWindow = null;
        });

        try {
            // About content is local, but its links must leave the sandbox through
            // the system browser rather than navigating the Electron window.
            aboutWindow.webContents.setWindowOpenHandler(({ url }) => {
                void shell.openExternal(url).catch((error) => {
                    log.warn('failed to open external About link', { url, error });
                });
                return { action: 'deny' };
            });
            aboutWindow.webContents.on('will-navigate', (event, url) => {
                if (typeof url === 'string' && url.startsWith('file:')) return;
                try { event.preventDefault(); } catch (error) {
                    log.warn('failed to prevent external navigation in About window', { url, error });
                }
                void shell.openExternal(url).catch((error) => {
                    log.warn('failed to open external About navigation', { url, error });
                });
            });
        } catch (error) {
            log.warn('failed to install About external-navigation guards', { error });
        }

        void aboutWindow.loadFile(path.join(options.hostDirname, '../src/pages/about.html')).catch((error) => {
            log.error('failed to load About window', { error });
            if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.close();
        });
        aboutWindow.webContents.once('did-finish-load', () => {
            options.safeSend(aboutWindow, IpcEvent.i18nLanguageChanged, options.getLocale());
        });

        options.windowIds.aboutWindow = aboutWindow.id;
    };

    return {
        openPickerWindow,
        closePickerWindow,
        createAboutWindow,
    };
};
