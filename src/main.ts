const development = process.env.NODE_ENV === 'development';

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import * as path from 'path';
import * as os from "os";
import { i18n } from './i18n';
import * as utils from './library/utils';
import * as cdbact from './modules/metadata/codebookActions';
import { settings } from './modules/settings';
import { getBackend } from './modules/backend';
import {
    configureLinuxRendering,
    createStartupFailureReporter,
    registerMainProcessDiagnostics,
} from './host/electron/mainProcessStartup';
import { registerAboutInfoIpc } from './host/electron/aboutInfoIpc';
import { createAuxiliaryWindowManager } from './host/electron/mainProcessAuxiliaryWindows';
import { createBackendBootController } from './host/electron/backendBootController';
import { createMainProcessMainWindow } from './host/electron/mainProcessMainWindow';
import { registerLayoutSettingsIpc } from './host/electron/layoutSettingsIpc';
import { registerFontScaleIpc } from './host/electron/fontScaleIpc';
import { registerDroppedFileIpc } from './host/electron/droppedFileIpc';
import { registerDdiLookupIpc } from './host/electron/ddiLookupIpc';
import { registerDdiInsertElementIpc } from './host/electron/ddiInsertElementIpc';
import { registerSendToRouterIpc } from './host/electron/sendToRouterIpc';
import { createApplyCodebookMutation, registerCodebookCoreIpc } from './host/electron/codebookCoreIpc';
import { registerVariableMetadataIpc } from './host/electron/variableMetadataIpc';
import { registerVariableFragmentReadIpc } from './host/electron/variableFragmentReadIpc';
import { registerVariableUpdateIpc } from './host/electron/variableUpdateIpc';
import { registerVariableXmlCommandIpc } from './host/electron/variableXmlCommandIpc';
import {
    ensureVarFragmentFromBackend,
    fetchVarFragmentsFromBackendBatch,
    readVarMetaFromFragment,
    readVarXmlFragmentFast,
} from './host/electron/variableFragmentAccess';
import { buildMainMenuTemplate, ensureDefaultTreeLabelMode } from './host/electron/mainProcessMenu';

app.setName('MetadataPublisher');

const reportStartupFailure = createStartupFailureReporter(dialog);
configureLinuxRendering(app);
registerMainProcessDiagnostics(app, reportStartupFailure);


let mainWindow: BrowserWindow;

let backendShutdownStarted = false;

const safeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => {
    try {
        if (!win || win.isDestroyed()) return;
        const wc = win.webContents;
        if (!wc || wc.isDestroyed()) return;
        wc.send(channel, ...args);
    } catch {}
};

const shutdownBackend = () => {
    if (backendShutdownStarted) return;
    backendShutdownStarted = true;
    try { getBackend().shutdown?.(); } catch {}
};

// temp dir for (copying) dropped files
const DROP_TEMP_DIR = path.join(os.tmpdir(), 'metadata-publisher-drops');

const windowid: { [key: string]: number } = {
    mainWindow: 1,  // these numbers are just placeholders
    aboutWindow: 2, // until the windows are created
    pickerWindow: 3
};

const auxiliaryWindows = createAuxiliaryWindowManager({
    development,
    hostDirname: __dirname,
    windowIds: windowid,
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    getLocale: () => i18n.getLocale(),
    getAboutTitle: () => i18n.t('menu.help.about'),
    safeSend,
});

const rebuildApplicationMenu = () => {
    const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate({
        auxiliaryWindows,
        backendBoot,
        codebookActions,
        dialog,
        getLocale: () => i18n.getLocale(),
        getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
        getLocales: () => i18n.availableLocales(__dirname),
        rebuildApplicationMenu,
        setLocale: (lang) => i18n.setLocale(lang),
        settings,
        t: (key) => i18n.t(key),
    }));
    Menu.setApplicationMenu(mainMenu);
};

const backendBoot = createBackendBootController({
    getBackend,
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    safeSend,
    rebuildApplicationMenu,
    showBootError: (message) => {
        dialog.showErrorBox(i18n.t('messages.rerror'), message);
    },
});

const codebookActions = cdbact.createCodebookActions({
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    dropTempDir: DROP_TEMP_DIR,
});

function createMainWindow() {
    mainWindow = createMainProcessMainWindow({
        development,
        hostDirname: __dirname,
        windowIds: windowid,
        getLocale: () => i18n.getLocale(),
        getInitializingMessage: () => i18n.t('messages.app.initializing'),
        safeSend,
        reportStartupFailure,
        rebuildApplicationMenu,
        markBackendReady: () => backendBoot.markMainWindowReady(),
    });
}

function setupIPC() {
    registerSendToRouterIpc({
        auxiliaryWindows,
        backendBoot,
        codebookActions,
        dialog,
        getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
        ipcMain,
        rebuildApplicationMenu,
        safeSend,
        setLocale: (lang) => i18n.setLocale(lang),
        settings,
        t: (key, vars) => i18n.t(key, vars),
        windowIds: windowid,
    });

    // Provide fetch endpoint for late windows to retrieve current loaded codebook
    try {
        registerAboutInfoIpc({ app, ipcMain, mainDirname: __dirname });
        registerLayoutSettingsIpc({ ipcMain, settings });
        registerFontScaleIpc({ ipcMain, settings });
        registerDdiLookupIpc({ ipcMain });
        registerDroppedFileIpc({
            ipcMain,
            backendBoot,
            codebookActions,
            dropTempDir: DROP_TEMP_DIR,
            getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
            safeSend,
            t: (key) => i18n.t(key),
        });

        const applyCodebookMutation = createApplyCodebookMutation();
        registerCodebookCoreIpc({
            ipcMain,
            applyCodebookMutation,
        });
        registerDdiInsertElementIpc({
            ipcMain,
            applyCodebookMutation,
            getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
            safeSend,
        });
        registerVariableMetadataIpc({
            getBackend,
            ipcMain,
            readVarMetaFromFragment,
            readVarXmlFragmentFast,
        });
        registerVariableFragmentReadIpc({
            fetchVarFragmentsFromBackendBatch,
            getBackend,
            ipcMain,
            readVarXmlFragmentFast,
        });
        registerVariableUpdateIpc({
            ensureVarFragmentFromBackend,
            getBackend,
            ipcMain,
            readVarXmlFragmentFast,
        });
        registerVariableXmlCommandIpc({
            ensureVarFragmentFromBackend,
            getBackend,
            ipcMain,
            readVarXmlFragmentFast,
        });
    } catch { /* noop: handler may already be registered in some hot-reload flows */ }
}

app.whenReady().then(async () => {
    // Initialize i18n with saved language or system locale (best-effort)
    try {
        const sysLocale = app.getLocale ? app.getLocale() : 'en';
        const short = (sysLocale || 'en').slice(0, 2);
        let lang = short;
        try {
            const saved = settings.get('language');
            if (typeof saved === 'string' && saved) {
                lang = saved;
            }
        } catch {}

        i18n.init(lang, __dirname);

    } catch {
        i18n.init('en', __dirname);
    }

    const saved = utils.readWindowBounds();
    createMainWindow();
    if (saved) {
        try { mainWindow.setSize(saved.width, saved.height); } catch {}
    }

    try {
        mainWindow.on('resize', () => utils.saveWindowBounds(mainWindow));
    } catch {}

    setupIPC();

    ensureDefaultTreeLabelMode(settings);
});

app.on('window-all-closed', () => {
    app.quit();
});

app.on('before-quit', shutdownBackend);
app.on('will-quit', shutdownBackend);
app.on('quit', shutdownBackend);
process.once('exit', shutdownBackend);
process.once('SIGINT', () => {
    shutdownBackend();
    setTimeout(() => process.exit(130), 1600);
});
process.once('SIGTERM', () => {
    shutdownBackend();
    setTimeout(() => process.exit(143), 1600);
});
