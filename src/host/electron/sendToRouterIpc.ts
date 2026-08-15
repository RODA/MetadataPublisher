/** Routes legacy one-way renderer messages to host services and auxiliary windows. */

import { BrowserWindow } from 'electron';
import type { Dialog, IpcMain, MessageBoxOptions, MessageBoxSyncOptions } from 'electron';
import { IpcEvent, IpcSend } from '../../transport/ipcRoutes';
import type { JsonValue } from '../../modules/metadata/dditree.types';
import * as cdb from '../../modules/metadata/codebook';
import type { AuxiliaryWindowManager } from './mainProcessAuxiliaryWindows';
import { createLogger } from '../../library/logger';
import * as hostView from './codebookHostView';

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type SettingsStore = {
    set: (key: string, value: unknown) => void;
};

type BackendBootGate = {
    ensureBoot: () => Promise<void>;
    isBooting: () => boolean;
};

type CodebookActions = {
    broadcastMonolang: () => void;
    loadCodebookFile: (filePath: string, importSource?: 'unknown' | 'menu' | 'dragdrop') => Promise<{ ok: boolean; reason?: string; error?: string }>;
    promptLoadCodebook: () => Promise<unknown> | unknown;
};

type RegisterSendToRouterIpcOptions = {
    auxiliaryWindows: AuxiliaryWindowManager;
    backendBoot: BackendBootGate;
    codebookActions: CodebookActions;
    dialog: Dialog;
    getMainWindow: () => BrowserWindow | null;
    ipcMain: IpcMain;
    rebuildApplicationMenu: () => void;
    safeSend: SafeSend;
    setLocale: (lang: string) => void;
    settings: SettingsStore;
    t: (key: string, vars?: Record<string, string>) => string;
    windowIds: { [key: string]: number };
};

const log = createLogger('host:send-to-router');

export const registerSendToRouterIpc = (options: RegisterSendToRouterIpcOptions): void => {
    const showBootFailure = (error: unknown): void => {
        const message = error instanceof Error ? error.message : String(error);
        try { options.safeSend(options.getMainWindow(), 'removeCover'); } catch (sendError) {
            log.warn('failed to remove backend boot cover', { sendError });
        }
        try {
            options.dialog.showErrorBox(options.t('messages.rerror'), message);
        } catch (dialogError) {
            log.warn('failed to show backend boot error', { dialogError, error });
        }
    };

    options.ipcMain.on(IpcSend.sendTo, async (_event, window, channel, ...args) => {
        const mainWindow = options.getMainWindow();

        if (window === 'main') {
            if (channel === 'setLanguage') {
                const lang = (args[0] || 'en') as string;
                try {
                    options.settings.set('language', lang);
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    log.error('failed to persist language setting', { lang, error });
                    try { options.dialog.showErrorBox('Metadata Publisher', message); } catch (dialogError) {
                        log.warn('failed to show language persistence error', { dialogError });
                    }
                    return;
                }
                options.setLocale(lang);

                options.rebuildApplicationMenu();

                BrowserWindow.getAllWindows().forEach((win) => {
                    if (!win.isDestroyed()) {
                        options.safeSend(win, IpcEvent.i18nLanguageChanged, lang);
                    }
                });
                return;
            }

            if (channel === 'loadFile') {
                const filePath = String(args[0] ?? '');
                if (filePath) {
                    if (options.backendBoot.isBooting()) {
                        try {
                            options.safeSend(mainWindow, 'addCover', options.t('messages.app.initializing'));
                        } catch (error) {
                            log.warn('failed to show backend initialization cover before load', { error });
                        }
                        try { await options.backendBoot.ensureBoot(); } catch (error) {
                            showBootFailure(error);
                            return;
                        }
                    }
                    try {
                        await options.codebookActions.loadCodebookFile(filePath, 'dragdrop');
                    } catch (error) {
                        showBootFailure(error);
                    }
                }
                return;
            }

            if (channel === 'openPicker') {
                options.auxiliaryWindows.openPickerWindow(args[0] || { mode: 'elements' });
                return;
            }

            if (channel === 'closePicker') {
                options.auxiliaryWindows.closePickerWindow();
                return;
            }

            if (channel === 'openLoadDialog') {
                if (options.backendBoot.isBooting()) {
                    try {
                        options.safeSend(mainWindow, 'addCover', options.t('messages.app.initializing'));
                    } catch (error) {
                        log.warn('failed to show backend initialization cover before load dialog', { error });
                    }
                    try { await options.backendBoot.ensureBoot(); } catch (error) {
                        showBootFailure(error);
                        return;
                    }
                }
                void Promise.resolve(options.codebookActions.promptLoadCodebook()).catch((error) => {
                    showBootFailure(error);
                });
                return;
            }

            if (channel === 'updateCodebook') {
                const payload = args[0];
                if (payload && typeof payload === 'object') {
                    const nextCodebook = payload as JsonValue;
                    const previousCodebook = cdb.getLoadedCodebook();
                    const prevMonolang = cdb.getMonolang();
                    const nextMonolang = cdb.detectMonolangFromCodebook(nextCodebook);

                    if (!prevMonolang && nextMonolang && cdb.hasChildXmlLang(nextCodebook)) {
                        const message = options.t(
                            'messages.monolang.switch',
                            undefined
                        ) || 'This attribute will change the document to mono language. All elements will lose their language attribute.';
                        const messageOptions: MessageBoxSyncOptions = {
                            type: 'warning',
                            buttons: ['Cancel', 'Continue'],
                            defaultId: 1,
                            cancelId: 0,
                            message,
                            normalizeAccessKeys: true,
                        };
                        const result = mainWindow
                            ? options.dialog.showMessageBoxSync(mainWindow, messageOptions)
                            : options.dialog.showMessageBoxSync(messageOptions);
                        if (result === 0) {
                            try {
                                if (mainWindow && !mainWindow.isDestroyed()) {
                                    mainWindow.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                                }
                            } catch (error) {
                                log.warn('failed to restore codebook after monolang cancellation', { error });
                            }
                            return;
                        }
                        cdb.stripChildXmlLang(nextCodebook);
                    }

                    cdb.setLoadedCodebook(nextCodebook);
                    cdb.recordLabelTranslationChanges('codebook', previousCodebook, nextCodebook);
                    cdb.setCodebookDirty(true);
                    options.codebookActions.broadcastMonolang();
                    hostView.broadcastDocumentLanguageState();
                    try {
                        if (mainWindow && !mainWindow.isDestroyed()) {
                            mainWindow.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                        }
                    } catch (error) {
                        log.warn('failed to broadcast renderer codebook update', { error });
                    }
                }
                return;
            }

            if (channel == "showErrorBox") {
                options.dialog.showErrorBox(options.t(String(args[0] || '')), String(args[1] || ''));
                return;
            }

            if (channel == "showMessageBox") {
                const messageOptions: MessageBoxOptions = {
                    type: args[0],
                    message: String(args[1] ?? ''),
                    detail: String(args[2] ?? ''),
                    title: String(args[1] ?? '')
                };
                if (mainWindow) {
                    void options.dialog.showMessageBox(mainWindow, messageOptions).catch((error) => {
                        log.warn('failed to show renderer message box', { error });
                    });
                } else {
                    void options.dialog.showMessageBox(messageOptions).catch((error) => {
                        log.warn('failed to show renderer message box', { error });
                    });
                }
                return;
            }

            return;
        }

        if (window === 'all') {
            BrowserWindow.getAllWindows().forEach((win) => {
                win.webContents.send(channel, ...args);
            });
            return;
        }

        const win = BrowserWindow.fromId(options.windowIds[window]);
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send(channel, ...args);
        }
    });
};
