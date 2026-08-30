/**
 * Electron main-process composition root. It wires application lifecycle, windows,
 * backend startup, menus, IPC registration, and orderly shutdown.
 */

const development = process.env.NODE_ENV === 'development';

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import * as path from 'path';
import * as os from "os";
import { i18n } from './i18n';
import * as utils from './library/utils';
import { createLogger } from './library/logger';
import { isUnattendedRun } from './library/runMode';
import * as cdbact from './modules/metadata/codebookActions';
import * as cdb from './modules/metadata/codebook';
import { settings } from './modules/settings';
import { getBackend } from './modules/backend';
import {
    configureLinuxRendering,
    createStartupFailureReporter,
    registerMainProcessDiagnostics,
} from './host/electron/mainProcessStartup';
import { createAuxiliaryWindowManager } from './host/electron/mainProcessAuxiliaryWindows';
import { createBackendBootController } from './host/electron/backendBootController';
import { createMainProcessMainWindow } from './host/electron/mainProcessMainWindow';
import { buildMainMenuTemplate, ensureDefaultTreeLabelMode } from './host/electron/mainProcessMenu';
import { registerMainProcessIpc } from './host/electron/mainProcessIpc';
import { runPackagedSecuritySmoke } from './host/electron/packagedSecuritySmoke';
import { createElectronUpdateService } from './host/electron/updater/electronUpdateService';
import * as hostDialogs from './host/electron/codebookFileDialogs';
import { createUnsavedChangesPrompt } from './host/electron/unsavedChangesPrompt';
import { createCodebookPdfActions } from './modules/metadata/actions/codebookPdfActions';

app.setName('MetadataPublisher');

const log = createLogger('main');
const packagedSecuritySmokeOutput = process.env.MP_PACKAGED_SECURITY_SMOKE_OUTPUT || '';
const reportStartupFailure = createStartupFailureReporter(dialog, {
    suppressDialog: isUnattendedRun(),
});
configureLinuxRendering(app);
registerMainProcessDiagnostics(app, reportStartupFailure);


let mainWindow: BrowserWindow;
let allowApplicationClose = false;
let closePromptInFlight = false;

let backendShutdownStarted = false;

const safeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => {
    try {
        if (!win || win.isDestroyed()) return;
        const wc = win.webContents;
        if (!wc || wc.isDestroyed()) return;
        wc.send(channel, ...args);
    } catch (error) {
        log.warn('failed to send renderer event', { channel, error });
    }
};

const shutdownBackend = () => {
    if (backendShutdownStarted) return;
    backendShutdownStarted = true;
    try { getBackend().shutdown?.(); } catch (error) {
        log.warn('backend shutdown failed', { error });
    }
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

const confirmDiscardUnsavedChanges = createUnsavedChangesPrompt({
    dialog,
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    hasUnsavedChanges: () => !!cdb.getLoadedCodebook() && cdb.isCodebookDirty(),
    save: async () => await codebookActions.promptSaveDDIXml(),
    t: (key) => i18n.t(key),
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
        confirmDiscardUnsavedChanges,
        checkForUpdates: () => updateService.checkForUpdates({ notifyWhenUpToDate: true }),
    }));
    Menu.setApplicationMenu(mainMenu);
};

const backendBoot = createBackendBootController({
    getBackend,
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    safeSend,
    rebuildApplicationMenu,
    showBootError: (message) => {
        // Routed through the shared helper so an unattended run logs instead of
        // blocking on a modal nobody can dismiss.
        hostDialogs.showErrorBox(i18n.t('messages.rerror'), message);
    },
});

const updateService = createElectronUpdateService({
    app,
    // The packaged security smoke drives the app unattended; a background network
    // check and a restart prompt have no place in it.
    enabled: !isUnattendedRun(),
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    reportError: (error) => log.warn('update check failed', { error }),
    confirmInstall: async (version) => {
        const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
        if (!win || isUnattendedRun()) return false;

        const { response } = await dialog.showMessageBox(win, {
            type: 'question',
            buttons: [i18n.t('menu.help.updateRestart'), i18n.t('menu.help.updateLater')],
            defaultId: 0,
            cancelId: 1,
            message: i18n.t('menu.help.updateReady', { version }),
            detail: i18n.t('menu.help.updateReadyDetail'),
        });

        return response === 0;
    },
    notifyUpToDate: () => {
        const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
        if (!win || isUnattendedRun()) return;
        void dialog.showMessageBox(win, {
            type: 'info',
            message: i18n.t('menu.help.updateNone'),
        }).catch((error) => log.warn('failed to report update status', { error }));
    },
});

const pdfActions = createCodebookPdfActions({
    getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    getBackend,
    getVariableMetadataBatch: cdbact.getVariableMetadataBatch,
});

const codebookActions = cdbact.createCodebookActions({
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    dropTempDir: DROP_TEMP_DIR,
    confirmDiscardUnsavedChanges,
    promptExportPdf: pdfActions.promptExportPdf,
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
        markBackendReady: () => {
            if (!packagedSecuritySmokeOutput) {
                backendBoot.markMainWindowReady();
                updateService.checkForUpdates();
            }
        },
    });
    mainWindow.on('close', (event) => {
        if (allowApplicationClose || !cdb.getLoadedCodebook() || !cdb.isCodebookDirty()) return;
        event.preventDefault();
        if (closePromptInFlight) return;
        closePromptInFlight = true;
        void confirmDiscardUnsavedChanges()
            .then((confirmed) => {
                if (!confirmed || mainWindow.isDestroyed()) return;
                allowApplicationClose = true;
                mainWindow.close();
            })
            .catch((error) => {
                log.error('failed to resolve unsaved changes before closing', { error });
            })
            .finally(() => {
                closePromptInFlight = false;
            });
    });
}

function setupIPC() {
    registerMainProcessIpc({
        app,
        auxiliaryWindows,
        backendBoot,
        codebookActions,
        dialog,
        dropTempDir: DROP_TEMP_DIR,
        getBackend,
        getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
        hostDirname: __dirname,
        ipcMain,
        rebuildApplicationMenu,
        safeSend,
        setLocale: (lang) => i18n.setLocale(lang),
        settings,
        t: (key, vars) => i18n.t(key, vars),
        windowIds: windowid,
    });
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
        } catch (error) {
            log.warn('failed to read saved language', { error });
        }

        i18n.init(lang, __dirname);

    } catch (error) {
        log.warn('failed to initialize saved or system locale, falling back to English', { error });
        i18n.init('en', __dirname);
    }

    const saved = utils.readWindowBounds();
    createMainWindow();
    if (saved) {
        try { mainWindow.setSize(saved.width, saved.height); } catch (error) {
            log.warn('failed to restore saved window bounds', { saved, error });
        }
    }

    try {
        mainWindow.on('resize', () => utils.saveWindowBounds(mainWindow));
    } catch (error) {
        log.warn('failed to register window resize persistence', { error });
    }

    setupIPC();

    ensureDefaultTreeLabelMode(settings);

    if (packagedSecuritySmokeOutput) {
        void runPackagedSecuritySmoke({
            mainWindow,
            auxiliaryWindows,
            outputPath: packagedSecuritySmokeOutput,
        }).catch((error) => {
            reportStartupFailure('Packaged security smoke failed.', error);
        });
    }
}).catch((error) => {
    reportStartupFailure('Application initialization failed.', error);
});

app.on('window-all-closed', () => {
    app.quit();
});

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
