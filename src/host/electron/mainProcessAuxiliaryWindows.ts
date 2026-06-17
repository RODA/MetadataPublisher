import { BrowserWindow, shell } from 'electron';
import * as path from 'path';
import { IpcEvent } from '../../transport/ipcRoutes';

type WindowIdMap = { [key: string]: number };

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type AuxiliaryWindowManagerOptions = {
    development: boolean;
    hostDirname: string;
    windowIds: WindowIdMap;
    getMainWindow: () => BrowserWindow | null;
    getLocale: () => string;
    getAboutTitle: () => string;
    safeSend: SafeSend;
};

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

    const focusPickerAfterDelay = (delayMs: number): void => {
        setTimeout(() => {
            try {
                if (pickerWindow && !pickerWindow.isDestroyed()) {
                    pickerWindow.focus();
                }
            } catch {}
        }, delayMs);
    };

    const createPickerWindow = (): void => {
        const mainWindow = options.getMainWindow();
        if (pickerWindow && !pickerWindow.isDestroyed()) {
            try {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    options.safeSend(mainWindow, 'addCover');
                }
            } catch {}

            if (pendingPickerOptions) {
                try { pickerWindow.webContents.send(IpcEvent.pickerOptions, pendingPickerOptions); } catch {}
                pendingPickerOptions = null;
            }

            pickerWindow.focus();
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
            webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                preload: path.join(options.hostDirname, 'preload/preloadPicker.js'),
                sandbox: false,
            },
        });
        try {
            pickerWindow.removeMenu();
            pickerWindow.setMenuBarVisibility(false);
        } catch {}

        pickerWindow.on('closed', () => {
            options.safeSend(options.getMainWindow(), 'removeCover');
            pickerWindow = null;
        });

        if (mainWindow && !mainWindow.isDestroyed()) {
            options.safeSend(mainWindow, 'addCover');
        }

        pickerWindow.loadFile(path.join(options.hostDirname, '../src/pages/picker.html'));
        pickerWindow.webContents.once('did-finish-load', () => {
            options.safeSend(pickerWindow, IpcEvent.i18nLanguageChanged, options.getLocale());

            if (pendingPickerOptions) {
                options.safeSend(pickerWindow, IpcEvent.pickerOptions, pendingPickerOptions);
                pendingPickerOptions = null;
            }

            focusPickerAfterDelay(200);
        });

        if (options.development) {
            pickerWindow.webContents.openDevTools({ mode: 'detach' });
            focusPickerAfterDelay(400);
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
            aboutWindow.focus();
            return;
        }

        aboutWindow = new BrowserWindow({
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
                sandbox: false,
            },
        });

        if (process.platform === 'win32') {
            try {
                aboutWindow.removeMenu();
                aboutWindow.setMenuBarVisibility(false);
            } catch {}
        }

        aboutWindow.on('closed', () => {
            aboutWindow = null;
        });

        try {
            aboutWindow.webContents.setWindowOpenHandler(({ url }) => {
                try { void shell.openExternal(url); } catch {}
                return { action: 'deny' };
            });
            aboutWindow.webContents.on('will-navigate', (event, url) => {
                if (typeof url === 'string' && url.startsWith('file:')) return;
                try { event.preventDefault(); } catch {}
                try { void shell.openExternal(url); } catch {}
            });
        } catch {}

        aboutWindow.loadFile(path.join(options.hostDirname, '../src/pages/about.html'));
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
