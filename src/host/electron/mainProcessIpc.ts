/** Composes all main-process IPC feature registrars behind one lifecycle boundary. */

import type { App, BrowserWindow, Dialog, IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { createLogger } from '../../library/logger';
import { IpcSend, IpcInvoke } from '../../transport/ipcRoutes';
import { runRendererRequest } from '../../modules/metadata/runtime/documentOperations';
import { registerAboutInfoIpc } from './aboutInfoIpc';
import { createApplyCodebookMutation, createApplyCodebookMutations, registerCodebookCoreIpc } from './codebookCoreIpc';
import { registerDdiInsertElementIpc } from './ddiInsertElementIpc';
import { registerDdiLookupIpc } from './ddiLookupIpc';
import { registerDroppedFileIpc } from './droppedFileIpc';
import { registerFontScaleIpc } from './fontScaleIpc';
import { registerLayoutSettingsIpc } from './layoutSettingsIpc';
import { registerSendToRouterIpc } from './sendToRouterIpc';
import type { AuxiliaryWindowManager } from './mainProcessAuxiliaryWindows';
import type { BackendBootController } from './backendBootController';
import {
    ensureVarFragmentFromBackend,
    fetchVarFragmentsFromBackendBatch,
    readVarMetaFromFragment,
    readVarXmlFragmentFast,
} from './variableFragmentAccess';
import { registerVariableFragmentReadIpc } from './variableFragmentReadIpc';
import { registerVariableMetadataIpc } from './variableMetadataIpc';
import { registerVariableUpdateIpc } from './variableUpdateIpc';
import { registerVariableXmlCommandIpc } from './variableXmlCommandIpc';
import { registerDatasetEditorIpc } from './datasetEditorIpc';

const log = createLogger('host:ipc');

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type SettingsStore = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
};

type CodebookActions = {
    loadCodebookFile: (filePath: string) => Promise<{ ok: boolean; reason?: string; error?: string }>;
    promptLoadCodebook: () => Promise<unknown> | unknown;
    broadcastMonolang: () => void;
};

type RegisterMainProcessIpcOptions = {
    /** Installs the downloaded update when the toolbar button is pressed. */
    onAppUpdateAction?: () => void;
    app: App;
    auxiliaryWindows: AuxiliaryWindowManager;
    backendBoot: BackendBootController;
    codebookActions: CodebookActions;
    dialog: Dialog;
    dropTempDir: string;
    getBackend: () => Backend;
    getMainWindow: () => BrowserWindow | null;
    hostDirname: string;
    ipcMain: IpcMain;
    rebuildApplicationMenu: () => void;
    safeSend: SafeSend;
    setLocale: (lang: string) => void;
    settings: SettingsStore;
    t: (key: string, vars?: Record<string, string>) => string;
    windowIds: { [key: string]: number };
};

export const isDuplicateIpcHandlerError = (error: unknown): boolean => {
    const message = error instanceof Error ? error.message : String(error);
    return /second handler|already registered|handler.*exists/i.test(message);
};

export const registerMainProcessIpc = (options: RegisterMainProcessIpcOptions): void => {
    // This registrar runs in Electron and the portal. Loading is an action
    // entry point; ordinary IPC reads/edits must drain before replacement.
    const uncoordinated = new Set<string>([IpcInvoke.loadDroppedFile,
        IpcInvoke.getAboutInfo, IpcInvoke.fontScaleGet, IpcInvoke.fontScaleSet,
        IpcInvoke.splitDatasetGet, IpcInvoke.splitDocGet, IpcInvoke.splitMetaGet,
        IpcInvoke.getTreeLabelMode]);
    const originalIpc = options.ipcMain;
    options = { ...options, ipcMain: new Proxy(originalIpc, {
        get(target, property) {
            if (property === 'handle') return (route: string, handler: (...args: any[]) => unknown) => {
                target.handle(route, uncoordinated.has(route) ? handler
                    : (...args) => runRendererRequest(() => handler(...args)));
            };
            if (property === 'on') return (route: string, handler: (...args: any[]) => unknown) => {
                target.on(route, route === IpcSend.sendTo ? (event, window, channel, ...args) => {
                    if (window === 'main' && channel === 'updateCodebook') {
                        void runRendererRequest(() => handler(event, window, channel, ...args))
                            .catch(error => log.warn('renderer document update rejected', { error }));
                    } else handler(event, window, channel, ...args);
                } : handler);
            };
            const value = Reflect.get(target, property);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    }) };
    registerSendToRouterIpc({
        auxiliaryWindows: options.auxiliaryWindows,
        backendBoot: options.backendBoot,
        codebookActions: options.codebookActions,
        dialog: options.dialog,
        getMainWindow: options.getMainWindow,
        ipcMain: options.ipcMain,
        rebuildApplicationMenu: options.rebuildApplicationMenu,
        safeSend: options.safeSend,
        setLocale: options.setLocale,
        settings: options.settings,
        t: options.t,
        windowIds: options.windowIds,
    });

    try {
        registerAboutInfoIpc({ app: options.app, ipcMain: options.ipcMain, mainDirname: options.hostDirname });
        registerLayoutSettingsIpc({ ipcMain: options.ipcMain, settings: options.settings });
        registerFontScaleIpc({ ipcMain: options.ipcMain, settings: options.settings });
        registerDdiLookupIpc({ ipcMain: options.ipcMain });
        options.ipcMain.on(IpcSend.appUpdateAction, () => {
            try {
                options.onAppUpdateAction?.();
            } catch (error) {
                log.warn('failed to act on the update button', { error });
            }
        });
        registerDroppedFileIpc({
            ipcMain: options.ipcMain,
            backendBoot: options.backendBoot,
            codebookActions: options.codebookActions,
            dropTempDir: options.dropTempDir,
            getMainWindow: options.getMainWindow,
            safeSend: options.safeSend,
            t: (key) => options.t(key),
        });

        const applyCodebookMutations = createApplyCodebookMutations();
        const applyCodebookMutation = createApplyCodebookMutation(applyCodebookMutations);
        registerCodebookCoreIpc({
            ipcMain: options.ipcMain,
            applyCodebookMutation,
        });
        registerDdiInsertElementIpc({
            ipcMain: options.ipcMain,
            applyCodebookMutations,
            getMainWindow: options.getMainWindow,
            safeSend: options.safeSend,
        });
        registerVariableMetadataIpc({
            getBackend: options.getBackend,
            ipcMain: options.ipcMain,
            readVarMetaFromFragment,
            readVarXmlFragmentFast,
        });
        registerVariableFragmentReadIpc({
            fetchVarFragmentsFromBackendBatch,
            getBackend: options.getBackend,
            ipcMain: options.ipcMain,
            readVarXmlFragmentFast,
        });
        registerVariableUpdateIpc({
            ensureVarFragmentFromBackend,
            getBackend: options.getBackend,
            ipcMain: options.ipcMain,
            readVarXmlFragmentFast,
        });
        registerVariableXmlCommandIpc({
            ensureVarFragmentFromBackend,
            getBackend: options.getBackend,
            ipcMain: options.ipcMain,
            readVarXmlFragmentFast,
        });
        registerDatasetEditorIpc({
            ensureVarFragmentFromBackend,
            getBackend: options.getBackend,
            ipcMain: options.ipcMain,
            readVarXmlFragmentFast,
        });
    } catch (error) {
        if (!isDuplicateIpcHandlerError(error)) throw error;
        // Hot reload may re-register handlers that are already live.
    }
};
