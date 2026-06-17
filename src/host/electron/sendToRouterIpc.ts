import { BrowserWindow } from 'electron';
import type { Dialog, IpcMain, MessageBoxOptions, MessageBoxSyncOptions } from 'electron';
import { IpcEvent, IpcSend } from '../../transport/ipcRoutes';
import type { JsonValue } from '../../modules/metadata/dditree.types';
import * as cdb from '../../modules/metadata/codebook';
import type { AuxiliaryWindowManager } from './mainProcessAuxiliaryWindows';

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
    loadCodebookFile: (filePath: string) => Promise<unknown>;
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

export const registerSendToRouterIpc = (options: RegisterSendToRouterIpcOptions): void => {
    options.ipcMain.on(IpcSend.sendTo, async (_event, window, channel, ...args) => {
        const mainWindow = options.getMainWindow();

        if (window === 'main') {
            if (channel === 'setLanguage') {
                const lang = (args[0] || 'en') as string;
                options.setLocale(lang);

                try { options.settings.set('language', lang); } catch {}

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
                        } catch {}
                        try { await options.backendBoot.ensureBoot(); } catch { return; }
                    }
                    try { cdb.setLoadedCodebookImportSource('dragdrop'); } catch {}
                    await options.codebookActions.loadCodebookFile(filePath);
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
                    } catch {}
                    try { await options.backendBoot.ensureBoot(); } catch { return; }
                }
                void options.codebookActions.promptLoadCodebook();
                return;
            }

            if (channel === 'updateCodebook') {
                const payload = args[0];
                if (payload && typeof payload === 'object') {
                    const nextCodebook = payload as JsonValue;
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
                            } catch {}
                            return;
                        }
                        cdb.stripChildXmlLang(nextCodebook);
                    }

                    cdb.setLoadedCodebook(nextCodebook);
                    try { cdb.setCodebookDirty(true); } catch {}
                    options.codebookActions.broadcastMonolang();
                    try {
                        if (mainWindow && !mainWindow.isDestroyed()) {
                            mainWindow.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                        }
                    } catch {}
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
                    void options.dialog.showMessageBox(mainWindow, messageOptions);
                } else {
                    void options.dialog.showMessageBox(messageOptions);
                }
                return;
            }

            return;
        }

        if (window === 'all') {
            BrowserWindow.getAllWindows().forEach((win) => {
                win.webContents.send(`message-from-main-${channel}`, ...args);
            });
            return;
        }

        const win = BrowserWindow.fromId(options.windowIds[window]);
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send(`message-from-main-${channel}`, ...args);
        }
    });
};
