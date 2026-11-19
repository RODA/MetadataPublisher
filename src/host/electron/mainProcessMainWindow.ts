/** Creates the hardened main BrowserWindow and reports renderer startup failures. */

import { BrowserWindow } from 'electron';
import * as path from 'path';
import { createLogger } from '../../library/logger';
import { IpcEvent } from '../../transport/ipcRoutes';
import type { StartupFailureReporter } from './mainProcessStartup';

type WindowIdMap = { [key: string]: number };

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type CreateMainProcessMainWindowOptions = {
    background: boolean;
    development: boolean;
    hostDirname: string;
    windowIds: WindowIdMap;
    getLocale: () => string;
    getInitializingMessage: () => string;
    safeSend: SafeSend;
    reportStartupFailure: StartupFailureReporter;
    rebuildApplicationMenu: () => void;
    markBackendReady: () => void;
};

const log = createLogger('host:main-window');

export const createMainProcessMainWindow = (
    options: CreateMainProcessMainWindowOptions
): BrowserWindow => {
    const mainWindow = new BrowserWindow({
        width: 1200,
        height: 860,
        minWidth: 1200,
        minHeight: 860,
        center: true,
        backgroundColor: '#cfe6d9',
        show: !options.background,
        focusable: !options.background,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(options.hostDirname, 'preload/preloadMain.js'),
            sandbox: true,
        },
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        options.reportStartupFailure(
            'The renderer process exited unexpectedly.',
            new Error(`reason=${details.reason}; exitCode=${details.exitCode}`)
        );
    });

    mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
        options.reportStartupFailure(
            'The main window failed to load.',
            new Error(`code=${errorCode}; description=${errorDescription}; url=${validatedURL}`)
        );
    });

    if (options.development) setTimeout(() => {
        if (!mainWindow.isDestroyed()) mainWindow.focus();
    }, 0);

    void mainWindow.loadFile(path.join(options.hostDirname, '../src/pages/main.html')).catch((error) => {
        options.reportStartupFailure('The main window failed to load.', error);
    });

    options.rebuildApplicationMenu();

    try {
        mainWindow.webContents.on('dom-ready', () => {
            options.safeSend(mainWindow, IpcEvent.i18nLanguageChanged, options.getLocale());
            options.safeSend(mainWindow, 'addCover', options.getInitializingMessage());
            options.markBackendReady();
        });
    } catch (error) {
        log.warn('failed to register main window dom-ready handler', { error });
    }

    if (options.development) {
        try {
            mainWindow.webContents.openDevTools();
        } catch (error) {
            log.warn('failed to open main window developer tools', { error });
        }
        setTimeout(() => {
            if (!mainWindow.isDestroyed()) {
                mainWindow.focus();
            }
        }, 400);
    }

    options.windowIds.mainWindow = mainWindow.id;

    return mainWindow;
};
