const development = process.env.NODE_ENV === 'development';

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { shell } from 'electron';
import * as path from 'path';
import * as fs from "fs";
import * as os from "os";
import { i18n } from './i18n';
import * as utils from './library/utils';
import * as cdbact from './modules/metadata/codebookActions';
import { settings } from './modules/settings';
import { getBackend } from './modules/backend';
import type { JsonValue } from './modules/metadata/dditree.types';
import type { SearchOptions } from './modules/metadata/codebook.types';
import { getOrBuildDDITree } from './modules/metadata/dditree';
import { IpcEvent, IpcInvoke, IpcSend } from './transport/ipcRoutes';
import * as cdb from './modules/metadata/codebook';
import { readFragment, varFragFileName } from './modules/metadata/varFragmentStore';
import { prefixXmlFragment } from './modules/metadata/shadowXml';
import { applyCodebookCommandJs, applyCommandToVarXmlJs, applyVariableMetaPatchToVarXmlJs, applyVariableCategoriesPatchToVarXmlJs, deriveVarSignalsFromVarXmlJs } from './modules/metadata/codebookMutations';

app.setName('MetadataPublisher');

let foregroundStatsRequests = 0;

const reportStartupFailure = (title: string, error: unknown): void => {
    const details = error instanceof Error
        ? `${error.message}${error.stack ? `\n\n${error.stack}` : ''}`
        : String(error);
    const message = `${title}\n\n${details}`;

    try {
        console.error(message);
    } catch {}

    try {
        dialog.showErrorBox('MetadataPublisher startup error', message);
    } catch {}
};

const readLinuxSystemHint = (filePath: string): string => {
    try {
        return fs.readFileSync(filePath, 'utf8').toLowerCase();
    } catch {
        return '';
    }
};

const isLikelyVirtualizedLinux = (): boolean => {
    if (process.platform !== 'linux') return false;

    const hints = [
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/sys_vendor'),
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/product_name'),
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/board_vendor'),
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/bios_vendor'),
        readLinuxSystemHint('/proc/cpuinfo'),
        readLinuxSystemHint('/proc/device-tree/model'),
    ].join('\n');

    return [
        'parallels',
        'vmware',
        'virtualbox',
        'kvm',
        'qemu',
        'xen',
        'hyper-v',
        'microsoft corporation',
        'bochs',
        'bhyve',
        'hypervisor',
        'virtio',
    ].some((marker) => hints.includes(marker));
};

if (process.platform === 'linux') {
    const ozone = String(process.env.MP_OZONE_PLATFORM || '').trim().toLowerCase();
    if (ozone === 'wayland' || ozone === 'x11') {
        app.commandLine.appendSwitch('ozone-platform', ozone);
    } else if (ozone === 'auto') {
        app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
    }
    if (ozone === 'wayland') {
        app.commandLine.appendSwitch('enable-features', 'UseOzonePlatform');
    }
}

const forceSoftwareRenderingOnLinux =
    process.platform === 'linux' &&
    (process.env.MP_FORCE_SOFTWARE_RENDERING === '1' ||
        ((isLikelyVirtualizedLinux() || process.arch === 'arm64') && process.env.MP_ENABLE_GPU !== '1'));

if (forceSoftwareRenderingOnLinux) {
    // Linux VMs and some arm64 environments can crash in the Chromium GPU process at startup.
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('disable-software-rasterizer');
}

process.on('uncaughtException', (error) => {
    reportStartupFailure('Uncaught exception in the main process.', error);
});

process.on('unhandledRejection', (reason) => {
    reportStartupFailure('Unhandled promise rejection in the main process.', reason);
});

app.on('child-process-gone', (_event, details) => {
    if (details.type === 'GPU') {
        reportStartupFailure(
            'The GPU process exited unexpectedly.',
            new Error(`reason=${details.reason}; exitCode=${details.exitCode}`)
        );
    }
});

// Suppress noisy DevTools protocol Autofill warnings printed by Chromium/Electron.
// These are unrelated to app behavior and appear when DevTools are open.
app.on('web-contents-created', (_event, contents) => {
    contents.on('console-message', (event, _level, message, _line, sourceId) => {
        const fromDevTools = typeof sourceId === 'string' && sourceId.startsWith('devtools://');
        const isAutofillNoise =
            typeof message === 'string' &&
            (message.includes('Autofill.enable') || message.includes('Autofill.setAddresses'));
        if (fromDevTools && isAutofillNoise) {
            event.preventDefault();
        }
    });
});


let mainWindow: BrowserWindow;
let pickerWindow: BrowserWindow | null = null;
let aboutWindow: BrowserWindow | null = null;
let pendingPickerOptions: any = null;

let uiReady = false;
let booting = true; // Block UI until R is ready and initial data loaded
let pendingBootComplete = false;
let backendInitStarted = false;
let backendInitPromise: Promise<void> | null = null;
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

const readVarXmlFragmentFast = async (
    varName: string
): Promise<{ xml: string; prefix: string; xmlns: string } | null> => {
    const name = String(varName || '').trim();
    if (!name) return null;
    const index = cdb.getVarXmlIndex();
    const sourcePath = cdb.getLoadedCodebookSourcePath();
    const entry = index?.vars.get(name) ?? null;
    const xmlns = index?.xmlns || '';

    const mem = cdb.getVarXmlFragment(name);
    if (mem?.xml) return { xml: mem.xml, prefix: mem.prefix || entry?.prefix || '', xmlns };

    const ov = cdb.getVarXmlOverride(name);
    if (ov?.xml) {
        try { cdb.setVarXmlFragment(name, ov.xml, ov.prefix || entry?.prefix || ''); } catch {}
        return { xml: ov.xml, prefix: ov.prefix || entry?.prefix || '', xmlns };
    }

    const storeDir = cdb.getVarFragmentStoreDir();
    if (storeDir) {
        const fp = path.join(storeDir, varFragFileName(name));
        try {
            const xml = await fs.promises.readFile(fp, 'utf8');
            if (xml) {
                try { cdb.setVarXmlFragment(name, xml, entry?.prefix || ''); } catch {}
                return { xml, prefix: entry?.prefix || '', xmlns };
            }
        } catch {}
    }

    if (index && sourcePath && entry) {
        const xml = await readFragment(sourcePath, entry.start, entry.end);
        try { cdb.setVarXmlFragment(name, xml, entry.prefix || ''); } catch {}
        void cdbact.persistVarFragmentShadowVoid(name, xml);
        return { xml, prefix: entry.prefix || '', xmlns };
    }

    return null;
};

const readVarMetaFromFragment = (varName: string, xml: string) => {
    const signals = deriveVarSignalsFromVarXmlJs(xml);
    if (!signals) return null;
    const mNature = /\bnature\s*=\s*"([^"]*)"/i.exec(xml);
    const rawMeasure = String(mNature?.[1] ?? '').trim().toLowerCase();
    const measure = (['nominal', 'ordinal', 'interval', 'ratio', 'percent', 'other'] as const).includes(rawMeasure as any)
        ? rawMeasure
        : '';

    let type = '';
    const mFmtType = /<\s*(?:[A-Za-z0-9_.-]+:)?varFormat\b[^>]*\btype\s*=\s*"([^"]*)"/i.exec(xml);
    const rawType = String(mFmtType?.[1] ?? '').trim().toLowerCase();
    if (rawType === 'numeric') type = 'numeric';
    else if (rawType === 'character') type = 'string';
    else if (rawType === 'date') type = 'date';

    return {
        name: String(varName || ''),
        label: signals.label ?? '',
        type,
        width: signals.width,
        decimals: signals.decimals,
        measure,
        has_more_doc: signals.has_more_doc,
        possible_weight: true,
    };
};

const fetchVarFragmentsFromBackendBatch = async (
    backend: any,
    variableNames: string[]
): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    const names = Array.isArray(variableNames)
        ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];
    if (!names.length) return out;
    const rows = await (cdbact as any).getVariableMetadataBatch?.(backend, names);
    if (!Array.isArray(rows)) return out;
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const nm = String((row as any).name ?? '').trim();
        const xml = String((row as any).var_xml ?? '');
        if (!nm || !xml.trim()) continue;
        out.set(nm, xml);
    }
    return out;
};

const ensureVarFragmentFromBackend = async (backend: any, varName: string): Promise<string | null> => {
    const map = await fetchVarFragmentsFromBackendBatch(backend, [varName]);
    const xml = map.get(varName) ?? '';
    if (!xml) return null;
    try {
        cdb.setVarXmlFragment(varName, xml, '');
        await cdbact.persistVarFragmentShadowVoid(varName, xml);
    } catch {}
    return xml;
};

// temp dir for (copying) dropped files
const DROP_TEMP_DIR = path.join(os.tmpdir(), 'metadata-publisher-drops');

const windowid: { [key: string]: number } = {
    mainWindow: 1,  // these numbers are just placeholders
    aboutWindow: 2, // until the windows are created
    pickerWindow: 3
};

const codebookActions = cdbact.createCodebookActions({
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    dropTempDir: DROP_TEMP_DIR,
});


async function initializeBackend() {
    const backend = getBackend();
    try {
        // Load the DDI spec from cache if available, so startup does not block on native R init.
        const payload = await getOrBuildDDITree(async () => {
            const init = await backend.ensureReady();
            if (init !== 'ready') {
                throw new Error('Backend not ready');
            }
            const bundle = await cdbact.loadDDIBundle(backend);
            if (!bundle) {
                throw new Error('Failed to load DDI bundle');
            }
            return bundle;
        });

        const isBundle = !!payload && typeof payload === 'object' && ('tree' in (payload as any)) && ('elements' in (payload as any));
        if (isBundle) {
            cdb.setDDIBundle(payload as any);
        }

        // Keep startup blocked until the backend is truly ready so the initialization
        // cover reflects reality and users cannot start loading files prematurely.
        const ready = await backend.ensureReady();
        if (ready !== 'ready') {
            throw new Error('Backend not ready');
        }

        const elements = cdb.getDDIElements();
        if (elements) {
            try {
                BrowserWindow.getAllWindows().forEach((win) => {
                    if (!win.isDestroyed()) win.webContents.send('ddi-elements', elements);
                });
            } catch {}
        }
        const globals = cdb.getDDIGlobalAttributes();
        if (globals) {
            try {
                BrowserWindow.getAllWindows().forEach((win) => {
                    if (!win.isDestroyed()) win.webContents.send('ddi-global-attributes', globals);
                });
            } catch {}
        }
    } catch {
        // keep silent or rethrow; outer caller handles dialog
    } finally {
        booting = false;
        const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
        Menu.setApplicationMenu(mainMenu);
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (uiReady) {
                safeSend(mainWindow, 'removeCover');
            } else {
                pendingBootComplete = true;
            }
        }
    }
}

const ensureBackendBoot = async (): Promise<void> => {
    if (backendInitPromise) {
        await backendInitPromise;
        return;
    }
    backendInitStarted = true;
    backendInitPromise = initializeBackend().catch((error) => {
        const errorMessage = error instanceof Error ? error.message : String(error);
        dialog.showErrorBox(i18n.t('messages.rerror'), errorMessage);
        throw error;
    }).finally(() => {
        backendInitPromise = null;
    });
    await backendInitPromise;
};

function createMainWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 860,
        minWidth: 1200,
        minHeight: 860,
        center: true,
        backgroundColor: '#cfe6d9',
        show: true,
        webPreferences: {
        contextIsolation: true,
        nodeIntegration: true,
        preload: path.join(__dirname, 'preload/preloadMain.js'),
        sandbox: false,
        },
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        reportStartupFailure(
            'The renderer process exited unexpectedly.',
            new Error(`reason=${details.reason}; exitCode=${details.exitCode}`)
        );
    });

    mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
        reportStartupFailure(
            'The main window failed to load.',
            new Error(`code=${errorCode}; description=${errorDescription}; url=${validatedURL}`)
        );
    });

    if (development) setTimeout(() => { mainWindow.focus(); }, 0);

    mainWindow.loadFile(path.join(__dirname, '../src/pages/main.html'));

    const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
    Menu.setApplicationMenu(mainMenu);

    // Ensure renderer picks up current language on first load
    try {
        mainWindow.webContents.on('dom-ready', () => {
            uiReady = true;
            safeSend(mainWindow, IpcEvent.i18nLanguageChanged, i18n.getLocale());
            // Always show the startup cover once the DOM is ready to avoid a white flash.
            safeSend(mainWindow, 'addCover', i18n.t('messages.app.initializing'));

            if (!backendInitStarted) {
                void ensureBackendBoot();
            }

            if (pendingBootComplete || !booting) {
                pendingBootComplete = false;
                setTimeout(() => {
                    safeSend(mainWindow, 'removeCover');
                }, 200);
            }
        });
    } catch {}

    if (development) {
        mainWindow.webContents.openDevTools();
        // Ensure focus returns to the main window after DevTools opens
        setTimeout(() => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.focus();
            }
        }, 400);
    }

    windowid.mainWindow = mainWindow.id;
}

function createPickerWindow() {
    if (pickerWindow && !pickerWindow.isDestroyed()) {
        try {
            if (mainWindow && !mainWindow.isDestroyed()) {
                safeSend(mainWindow, 'addCover');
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
        parent: mainWindow,
        modal: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(__dirname, 'preload/preloadPicker.js'),
            sandbox: false,
        },
    });
    try {
        pickerWindow.removeMenu();
        pickerWindow.setMenuBarVisibility(false);
    } catch {}

    pickerWindow.on('closed', () => {
        safeSend(mainWindow, 'removeCover');
        pickerWindow = null;
    });

    if (mainWindow && !mainWindow.isDestroyed()) {
        safeSend(mainWindow, 'addCover');
    }

    pickerWindow.loadFile(path.join(__dirname, '../src/pages/picker.html'));
    pickerWindow.webContents.once('did-finish-load', () => {

        // Ensure picker starts in the same language as the main window
        safeSend(pickerWindow, IpcEvent.i18nLanguageChanged, i18n.getLocale());

        if (pendingPickerOptions) {
            safeSend(pickerWindow, IpcEvent.pickerOptions, pendingPickerOptions);
            pendingPickerOptions = null;
        }

        // After content is ready, focus the picker window
        setTimeout(() => {
            try {
                if (pickerWindow && !pickerWindow.isDestroyed()) {
                    pickerWindow.focus();
                }
            } catch {}
        }, 200);

    });

    if (development) {
        pickerWindow.webContents.openDevTools({ mode: 'detach' });

        // Ensure focus returns to the picker after DevTools opens
        setTimeout(() => {
            try {
                if (pickerWindow && !pickerWindow.isDestroyed()) {
                    pickerWindow.focus();
                }
            } catch {}
        }, 400);
    }

    windowid.pickerWindow = pickerWindow.id;
}

function createAboutWindow() {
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
        title: i18n.t('menu.help.about'),
        parent: mainWindow,
        modal: false,
        center: true,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(__dirname, 'preload/preloadAbout.js'),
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

    aboutWindow.loadFile(path.join(__dirname, '../src/pages/about.html'));
    aboutWindow.webContents.once('did-finish-load', () => {
        safeSend(aboutWindow, IpcEvent.i18nLanguageChanged, i18n.getLocale());
    });

    windowid.aboutWindow = aboutWindow.id;
}

function setupIPC() {
    ipcMain.on(IpcSend.sendTo, async (_event, window, channel, ...args) => {
        if (window === 'main') {
            if (channel === 'setLanguage') {
                const lang = (args[0] || 'en') as string;
                i18n.setLocale(lang);

                try { settings.set('language', lang); } catch {}

                // Rebuild menus and update window titles
                const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
                Menu.setApplicationMenu(mainMenu);

                // Notify all renderer processes
                BrowserWindow.getAllWindows().forEach((win) => {
                    if (!win.isDestroyed()) {
                        safeSend(win, IpcEvent.i18nLanguageChanged, lang);
                    }
                });
                return;
            }

            if (channel === 'loadFile') {
                const filePath = String(args[0] ?? '');
                if (filePath) {
                    if (booting) {
                        try {
                            safeSend(mainWindow, 'addCover', i18n.t('messages.app.initializing'));
                        } catch {}
                        try { await ensureBackendBoot(); } catch { return; }
                    }
                    try { cdb.setLoadedCodebookImportSource('dragdrop'); } catch {}
                    await codebookActions.loadCodebookFile(filePath);
                }
                return;
            }
            if (channel === 'openPicker') {
                pendingPickerOptions = args[0] || { mode: 'elements' };
                createPickerWindow();
                return;
            }
            if (channel === 'closePicker') {
                if (pickerWindow && !pickerWindow.isDestroyed()) {
                    pickerWindow.close();
                }
                return;
            }
            if (channel === 'openLoadDialog') {
                if (booting) {
                    try {
                        safeSend(mainWindow, 'addCover', i18n.t('messages.app.initializing'));
                    } catch {}
                    try { await ensureBackendBoot(); } catch { return; }
                }
                void codebookActions.promptLoadCodebook();
                return;
            }
            if (channel === 'updateCodebook') {
                const payload = args[0];
                if (payload && typeof payload === 'object') {
                    const nextCodebook = payload as JsonValue;
                    const prevMonolang = cdb.getMonolang();
                    const nextMonolang = cdb.detectMonolangFromCodebook(nextCodebook);

                    // If we are switching from multi-language to monolingual and there are
                    // xml:lang attributes on children, warn the user before stripping them.
                    if (!prevMonolang && nextMonolang && cdb.hasChildXmlLang(nextCodebook)) {
                        const message = i18n.t(
                            'messages.monolang.switch',
                            undefined
                        ) || 'This attribute will change the document to mono language. All elements will lose their language attribute.';
                        const result = dialog.showMessageBoxSync(mainWindow ?? undefined, {
                            type: 'warning',
                            buttons: ['Cancel', 'Continue'],
                            defaultId: 1,
                            cancelId: 0,
                            message,
                            normalizeAccessKeys: true,
                        });
                        if (result === 0) {
                            // User cancelled – revert renderer back to previous codebook
                            try {
                                if (mainWindow && !mainWindow.isDestroyed()) {
                                    // Treat revert as an incremental update so dataset view state is preserved.
                                    mainWindow.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                                }
                            } catch {}
                            return;
                        }
                        // User accepted – strip child xml:lang attributes
                        cdb.stripChildXmlLang(nextCodebook);
                    }

                    cdb.setLoadedCodebook(nextCodebook);
                    try { cdb.setCodebookDirty(true); } catch {}
                    codebookActions.broadcastMonolang();
                    // Push the normalized codebook back to the renderer so local state matches.
                    // Wrap in { book } so the renderer can treat this as an incremental update.
                    try {
                        if (mainWindow && !mainWindow.isDestroyed()) {
                            mainWindow.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                        }
                    } catch {}
                }
                return;
            }
            if (channel == "showErrorBox") {
                dialog.showErrorBox(i18n.t(String(args[0] || '')), String(args[1] || ''));
                return;
            }
            if (channel == "showMessageBox") {
                dialog.showMessageBox(mainWindow ?? undefined, {
                    type: args[0],
                    // title: args[1],
                    // message: args[2]
                    // On macOS, 'title' isn't shown for sheet dialogs; use 'message' for the visible header
                    message: String(args[1] ?? ''),
                    detail: String(args[2] ?? ''),
                    // Keep 'title' as a fallback for platforms that display it
                    title: String(args[1] ?? '')
                });
                return;
            }

            return; // just in case
        }

        if (window === 'all') {
            BrowserWindow.getAllWindows().forEach((win) => {
                win.webContents.send(`message-from-main-${channel}`, ...args);
            });
            return;
        }

        const win = BrowserWindow.fromId(windowid[window]);
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send(`message-from-main-${channel}`, ...args);
        }
    });

    // Provide fetch endpoint for late windows to retrieve current loaded codebook
    try {
        type AboutProfile = {
            authorName?: unknown;
            authorUrl?: unknown;
            authorLabel?: unknown;
            body?: unknown;
            highlights?: unknown;
            copyrightHolder?: unknown;
            copyrightStartYear?: unknown;
        };

        const readPackageJson = (): any => {
            const candidates = [
                path.join(app.getAppPath(), 'package.json'),
                path.resolve(__dirname, '../package.json'),
                path.resolve(process.cwd(), 'package.json'),
            ];
            for (const file of candidates) {
                try {
                    const raw = fs.readFileSync(file, 'utf8');
                    return JSON.parse(raw || '{}');
                } catch {}
            }
            return {};
        };

        const readAboutProfile = (): AboutProfile => {
            const candidates = [
                path.resolve(process.cwd(), 'profile', 'about.json'),
                (typeof process !== 'undefined' && (process as any).resourcesPath)
                    ? path.resolve((process as any).resourcesPath, 'profile', 'about.json')
                    : '',
            ].filter(Boolean) as string[];

            for (const file of candidates) {
                try {
                    if (!fs.existsSync(file)) continue;
                    const raw = fs.readFileSync(file, 'utf8');
                    const parsed = JSON.parse(raw || '{}');
                    if (parsed && typeof parsed === 'object') return parsed as AboutProfile;
                } catch {}
            }
            return {};
        };

        const parseAuthor = (author: unknown): { name?: string; email?: string; url?: string } => {
            if (!author) return {};
            if (typeof author === 'object') {
                const a = author as any;
                const name = typeof a.name === 'string' ? a.name.trim() : '';
                const email = typeof a.email === 'string' ? a.email.trim() : '';
                const url = typeof a.url === 'string' ? a.url.trim() : '';
                return {
                    name: name || undefined,
                    email: email || undefined,
                    url: url || undefined,
                };
            }

            const text = String(author || '').trim();
            if (!text) return {};
            const emailMatch = text.match(/<([^>]+)>/);
            const urlMatch = text.match(/\(([^)]+)\)/);
            const name = text
                .replace(/<[^>]+>/g, '')
                .replace(/\([^)]+\)/g, '')
                .trim();
            const email = (emailMatch && emailMatch[1]) ? emailMatch[1].trim() : '';
            const url = (urlMatch && urlMatch[1]) ? urlMatch[1].trim() : '';
            return {
                name: name || undefined,
                email: email || undefined,
                url: url || undefined,
            };
        };

        ipcMain.handle(IpcInvoke.getAboutInfo, () => {
            const pkg = readPackageJson();
            const profile = readAboutProfile();
            const author = parseAuthor(pkg?.author);

            const profileAuthorName = String(profile.authorName || '').trim();
            const profileAuthorUrl = String(profile.authorUrl || '').trim();
            const authorName = profileAuthorName || author.name || 'Adrian Dusa';
            const authorUrl = profileAuthorUrl || author.url || '';
            return {
                version: app.getVersion(),
                authorName,
                authorUrl,
            };
        });

        const broadcastLoadedCodebook = () => {
            try {
                BrowserWindow.getAllWindows().forEach((win) => {
                    if (!win.isDestroyed()) {
                        win.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                    }
                });
            } catch {}
        };
        const applyCodebookMutation = (payload: string) => {
            const loaded = cdb.getLoadedCodebook();
            if (!loaded || typeof loaded !== 'object') {
                return { ok: false as const, reason: 'no-codebook' as const };
            }
            const result = applyCodebookCommandJs(loaded, payload);
            if (!result.ok) {
                return { ok: false as const, reason: 'apply-failed' as const, error: result.error };
            }
            cdb.setLoadedCodebook(loaded);
            try { cdb.setCodebookDirty(true); } catch {}
            codebookActions.broadcastMonolang();
            broadcastLoadedCodebook();
            cdbact.scheduleShadowRebuild();
            return { ok: true as const };
        };

        ipcMain.handle(IpcInvoke.getXmlCodebook, () => cdb.getLoadedCodebook());
        ipcMain.handle(IpcInvoke.monolangGet, () => cdb.getMonolang());
        ipcMain.handle(IpcInvoke.fontScaleGet, () => {
            const raw = settings.get('fontScale');
            const n = typeof raw === 'number' ? raw : Number(raw);
            if (!Number.isFinite(n)) return 1;
            const min = 0.7; const max = 1.4;
            return Math.min(max, Math.max(min, n));
        });
        ipcMain.handle(IpcInvoke.fontScaleSet, (_event, value: unknown) => {
            const n = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(n)) return 1;
            const min = 0.7; const max = 1.4;
            const clamped = Math.min(max, Math.max(min, n));
            try { settings.set('fontScale', clamped); } catch {}
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    try { win.webContents.send(IpcEvent.fontScaleChanged, clamped); } catch {}
                }
            });
            return clamped;
        });
        ipcMain.handle(IpcInvoke.ddiElements, () => cdb.getDDIElements());
        ipcMain.handle(IpcInvoke.ddiTree, () => cdb.getDDITree());
        ipcMain.handle(IpcInvoke.ddiGlobalAttributes, () => cdb.getDDIGlobalAttributes());
        ipcMain.handle(IpcInvoke.applyCodebookCommand, async (_event, cmdJson: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const payload = typeof cmdJson === 'string' ? cmdJson : '';
            if (!payload) return { ok: false, reason: 'invalid-command' };
            try {
                return applyCodebookMutation(payload);
            } catch (e) {
                try { console.error('[codebook] apply command failed', { error: e, payload }); } catch {}
                return { ok: false, reason: 'apply-failed', error: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle(IpcInvoke.applyVariableDocCommand, async (_event, variableName: unknown, cmdJson: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            const payload = typeof cmdJson === 'string' ? cmdJson : '';
            if (!name || !payload) return { ok: false, reason: 'invalid-command' };
            try {
                const backend = getBackend();
                const index = cdb.getVarXmlIndex();
                const sourcePath = cdb.getLoadedCodebookSourcePath();
                const shadowPath = cdb.getShadowXmlPath();
                const entry = index?.vars.get(name) ?? null;
                if (!shadowPath) {
                    return { ok: false, reason: 'shadow-not-ready' };
                }

                // Read current <var> XML from overrides or from source, apply the command in JS,
                // then store the updated fragment as an override and rebuild the shadow file in background.
                const existingOverride = cdb.getVarXmlOverride(name);
                let currentXml = existingOverride?.xml || '';
                if (!currentXml) {
                    const fast = await readVarXmlFragmentFast(name);
                    if (fast?.xml) currentXml = fast.xml;
                }
                if (!currentXml) {
                    // Foreign source: create on demand from dataset metadata.
                    const built = await ensureVarFragmentFromBackend(backend, name);
                    if (built) currentXml = built;
                }
                if (!currentXml) {
                    return { ok: false, reason: 'shadow-not-ready' };
                }
                const finalRes = applyCommandToVarXmlJs(currentXml, payload);
                if (!finalRes.ok || typeof finalRes.xml !== 'string') {
                    try {
                        console.error('[doc-fragment] applyCommandToVarXmlJs failed', {
                            variable: name,
                            error: finalRes.error,
                            cmd: payload,
                        });
                    } catch {}
                    return { ok: false, reason: 'apply-failed', error: finalRes.error };
                }

                const outXml = finalRes.xml;
                const prefix = (existingOverride?.prefix ?? entry?.prefix ?? '') || '';
                const outPrefixed = prefixXmlFragment(outXml, prefix);
                cdb.setVarXmlOverride(name, outPrefixed, prefix);
                cdb.setVarXmlFragment(name, outPrefixed, prefix);
                void cdbact.persistVarFragmentShadowVoid(name, outPrefixed);
                try { cdb.setDataDscrTouched(true); } catch {}
                try { cdb.setCodebookDirty(true); } catch {}

                // If Documentation edits touched labels/missing values, keep the dataset metadata in sync.
                // This is best-effort and must not block UI.
                try {
                    const signal = deriveVarSignalsFromVarXmlJs(outPrefixed);
                    if (!signal) throw new Error('no-signal');
                    void cdbact.updateDatasetVarSignalsBatchVoid(
                        backend,
                        [{ name, signal }]
                    );
                } catch {}

                cdbact.scheduleShadowRebuild();
                try { (cdbact as any).invalidateForeignDataDscrCache?.(cdb.getLoadedCodebookSourcePath()); } catch {}
                return { ok: true, xml: outPrefixed };
            } catch (e) {
                try { console.error('[codebook] apply variable doc command failed', e); } catch {}
                return { ok: false, reason: 'apply-failed', error: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle(IpcInvoke.variableXmlFragment, async (_event, variableName: unknown) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            try {
                const out = await readVarXmlFragmentFast(name);
                if (out?.xml) return { ok: true, xml: out.xml, xmlns: out.xmlns || '', prefix: out.prefix || '' };
                return { ok: false, reason: 'not-found' };
            } catch (e) {
                return { ok: false, reason: 'read-failed', error: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle(IpcInvoke.ddiSearchElements, (_event, query: unknown, opts: unknown) => {
            const q = typeof query === 'string' ? query : '';
            const options = (opts && typeof opts === 'object') ? opts as SearchOptions : undefined;
            return cdb.searchDDIElements(q, options);
        });
        ipcMain.handle(IpcInvoke.ddiGetElement, (_event, name: unknown) => {
            const key = typeof name === 'string' ? name : '';
            if (!key) return null;
            return cdb.getDDIElement(key);
        });
        ipcMain.handle(IpcInvoke.ddiInsertElement, async (_event, name: unknown, attrs: unknown, includeValue: unknown, allowExisting: unknown, explicitPath: unknown) => {
            const targetName = typeof name === 'string' ? name : '';
            if (!targetName) return { ok: false, reason: 'invalid-name' };
            const currentCodebook = cdb.getLoadedCodebook();
            if (!currentCodebook) return { ok: false, reason: 'no-codebook' };
            const entry = cdb.getDDIElement(targetName);
            if (!entry) return { ok: false, reason: 'not-found' };
            const selectedAttrs = Array.isArray(attrs) ? (attrs as unknown[]).filter((a) => typeof a === 'string') as string[] : [];
            const wantValue = includeValue === undefined ? false : Boolean(includeValue);
            const allowExistingFlag = Boolean(allowExisting);
            // console.log('[Main] ddi-insert-element', { targetName, wantValue, selectedAttrs, allowExisting: allowExistingFlag });

            const chosenPath = Array.isArray(explicitPath)
                ? (explicitPath as unknown[]).filter((s) => typeof s === 'string') as string[]
                : [];
            const path = chosenPath.length
                ? chosenPath
                : (entry.allPaths && entry.allPaths.length
                    ? entry.allPaths[0]
                    : (entry.path && entry.path.length ? entry.path : [targetName]));

            const rootName = typeof (currentCodebook as any)?.name === 'string' ? String((currentCodebook as any).name) : 'codeBook';
            const fullPath = path[0] === rootName ? path : [rootName, ...path];
            if (fullPath.length < 2) return { ok: false, reason: 'invalid-path' };
            const parentPath = fullPath.slice(0, -1);
            const parentXpath = parentPath.join('/');
            const elementXpath = fullPath.join('/');
            const computeExpandIdx = (book: any, namePath: string[]): number[] | null => {
                try {
                    if (!book || typeof book !== 'object') return null;
                    const norm = (s: string) => String(s || '').replace(/\.\d+$/u, '').toLowerCase();
                    const segs = Array.isArray(namePath) ? namePath.filter(Boolean) : [];
                    if (segs.length < 2) return null;
                    let cur = book;
                    // Some callers include root name, some don't.
                    let start = 0;
                    if (typeof cur?.name === 'string' && norm(cur.name) === norm(segs[0])) start = 1;
                    const out: number[] = [];
                    for (let i = start; i < segs.length; i += 1) {
                        const kids = Array.isArray(cur.children) ? cur.children : [];
                        const idx = kids.findIndex((k: any) => k && typeof k === 'object' && typeof k.name === 'string' && norm(k.name) === norm(segs[i]));
                        if (idx < 0) return null;
                        out.push(idx);
                        cur = kids[idx];
                    }
                    return out;
                } catch {
                    return null;
                }
            };

            let cursor: any = currentCodebook;
            let existed = false;
            let missingParent = false;
            for (let i = 1; i < fullPath.length; i += 1) {
                const nodeName = fullPath[i];
                const nextIsLeaf = i === fullPath.length - 1;
                const { child } = cdb.findChildWithIndex(cursor, nodeName);
                if (child) {
                    cursor = child;
                    if (nextIsLeaf) existed = true;
                } else {
                    if (!nextIsLeaf) missingParent = true;
                    break;
                }
            }

            if (existed && !allowExistingFlag) return { ok: false, reason: 'exists' };

            try {
                if (missingParent) {
                    const resPath = applyCodebookMutation(JSON.stringify({ op: 'makePath', xpath: parentXpath }));
                    if (!resPath.ok) return { ok: false, reason: 'apply-failed', error: (resPath as any).error };
                }

                if (!existed) {
                    const withNode: any = { name: targetName };
                    if (selectedAttrs.length) {
                        withNode.attrs = Object.fromEntries(selectedAttrs.map((a) => [a, '']));
                    }
                    if (wantValue) withNode.value = '';
                    const resAdd = applyCodebookMutation(JSON.stringify({ op: 'addChildren', xpath: parentXpath, with: withNode }));
                    if (!resAdd.ok) return { ok: false, reason: 'apply-failed', error: (resAdd as any).error };
                } else if (allowExistingFlag) {
                    const existingAttrs = (cursor && cursor.attributes && typeof cursor.attributes === 'object')
                        ? cursor.attributes as Record<string, unknown>
                        : {};
                    const attrsToAdd = selectedAttrs.filter((a) => !(a in existingAttrs));
                    if (attrsToAdd.length) {
                        const attrsObj = Object.fromEntries(attrsToAdd.map((a) => [a, '']));
                        const resAttr = applyCodebookMutation(JSON.stringify({ op: 'addAttributes', xpath: elementXpath, attrs: attrsObj }));
                        if (!resAttr.ok) return { ok: false, reason: 'apply-failed', error: (resAttr as any).error };
                    }
                    const hasValue = cursor && 'value' in cursor && (cursor as any).value !== undefined && (cursor as any).value !== null;
                    if (wantValue && !hasValue) {
                        const resVal = applyCodebookMutation(JSON.stringify({ op: 'addContent', xpath: elementXpath, value: '' }));
                        if (!resVal.ok) return { ok: false, reason: 'apply-failed', error: (resVal as any).error };
                    }
                }

                try {
                    const updated = cdb.getLoadedCodebook();
                    const expandIdx = computeExpandIdx(updated as any, fullPath);
                    safeSend(mainWindow, 'xmlcodebook', expandIdx ? { book: updated, expandIdx } : { book: updated });
                } catch {}
                return { ok: true };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        ipcMain.handle(IpcInvoke.variableNames, async () => {
            try {
                const backend = getBackend();
                return await cdbact.listVariableNames(backend);
            } catch {
                return [] as string[];
            }
        });
        ipcMain.handle(IpcInvoke.variableMetadata, async () => {
            try {
                const backend = getBackend();
                return await cdbact.listVariableMetadata(backend);
            } catch {
                return [] as unknown[];
            }
        });
        ipcMain.handle(IpcInvoke.variableOrderSet, async (_event, names: unknown) => {
            try {
                const list = Array.isArray(names) ? names.map((x) => String(x ?? '')).filter(Boolean) : [];
                if (!list.length) return { ok: false, reason: 'invalid-order' };
                await (cdbact as any).setVarFragmentOrderAndPersistVoid?.(list);
                try { cdb.setDataDscrTouched(true); } catch {}
                return { ok: true };
            } catch (e) {
                return { ok: false, reason: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle(IpcInvoke.variableMetaBatch, async (_event, variableNames: unknown) => {
            try {
                const names = Array.isArray(variableNames)
                    ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
                    : [];
                if (!names.length) return [] as unknown[];
                const out: Array<Record<string, unknown>> = [];
                const pending = new Set<string>(names);
                // Fast batch from backend (native R path can use makeXMLvars(data = dataset[, batch], MetadataPublisher=TRUE)).
                try {
                    const backend = getBackend();
                    const rows = await (cdbact as any).getVariableMetadataBatch?.(backend, names);
                    if (Array.isArray(rows)) {
                        for (const row of rows) {
                            if (!row || typeof row !== 'object') continue;
                            const nm = String((row as any).name ?? '').trim();
                            if (!nm) continue;
                            const cleaned = { ...(row as Record<string, unknown>) };
                            delete (cleaned as any).var_xml;
                            out.push(cleaned);
                            pending.delete(nm);
                        }
                    }
                } catch {}
                // Fallback for any missing names.
                for (const name of Array.from(pending)) {
                    try {
                        const frag = await readVarXmlFragmentFast(name);
                        if (frag?.xml) {
                            const fromFrag = readVarMetaFromFragment(name, frag.xml);
                            if (fromFrag) {
                                out.push(fromFrag as Record<string, unknown>);
                                continue;
                            }
                        }
                    } catch {}
                    try {
                        const backend = getBackend();
                        const one = await cdbact.getVariableMetadataOne(backend, name);
                        if (one && typeof one === 'object') out.push(one as Record<string, unknown>);
                    } catch {}
                }
                return out;
            } catch {
                return [] as unknown[];
            }
        });
        ipcMain.handle(IpcInvoke.primeVariableFragmentsBatch, async (_event, variableNames: unknown) => {
            try {
                const names = Array.isArray(variableNames)
                    ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
                    : [];
                if (!names.length) return { ok: true, processed: [] as string[], remaining: [] as string[] };
                const backend = getBackend();
                const processed: string[] = [];
                let stopAt = names.length;
                let deferredReason: 'foreground' | 'user-active' | null = null;
                const missingForBatch: string[] = [];
                for (let i = 0; i < names.length; i += 1) {
                    if (foregroundStatsRequests > 0) {
                        stopAt = i;
                        deferredReason = 'foreground';
                        break;
                    }
                    if (cdb.isUserActive(1200)) {
                        stopAt = i;
                        deferredReason = 'user-active';
                        break;
                    }
                    const name = names[i];
                    const existing = await readVarXmlFragmentFast(name);
                    if (existing?.xml) {
                        processed.push(name);
                        continue;
                    }
                    missingForBatch.push(name);
                }
                if (missingForBatch.length) {
                    if (foregroundStatsRequests > 0) {
                        const remaining = names.filter((n) => !processed.includes(n));
                        return { ok: true, processed, remaining, deferred: 'foreground' };
                    }
                    const builtMap = await fetchVarFragmentsFromBackendBatch(backend, missingForBatch);
                    for (const name of missingForBatch) {
                        const built = builtMap.get(name) ?? '';
                        if (!built) continue;
                        try {
                            cdb.setVarXmlFragment(name, built, '');
                            await cdbact.persistVarFragmentShadowVoid(name, built);
                            processed.push(name);
                        } catch {}
                    }
                }
                const remaining = names.slice(stopAt).filter((n) => !processed.includes(n));
                return { ok: true, processed, remaining, deferred: deferredReason };
            } catch (e) {
                return { ok: false, error: String((e as any)?.message ?? e), processed: [] as string[], remaining: [] as string[] };
            }
        });
        ipcMain.handle(IpcInvoke.variableCategoriesFromFragment, async (_event, variableName: unknown) => {
            const name = typeof variableName === 'string' ? variableName.trim() : '';
            if (!name) return null;
            try {
                const frag = await readVarXmlFragmentFast(name);
                if (!frag?.xml) return null;
                const signal = deriveVarSignalsFromVarXmlJs(frag.xml);
                if (!signal) return null;
                return {
                    values: signal.categories.map((c) => String(c.value ?? '')),
                    labels: signal.categories.map((c) => String(c.label ?? '')),
                    na_values: Array.isArray(signal.missing_values) ? [...signal.missing_values] : [],
                    na_range: signal.missing_range ?? null,
                    possible_weight: true,
                    type: [],
                };
            } catch {
                return null;
            }
        });
        ipcMain.handle(IpcInvoke.describeVariable, async (_event, variableName: string, weightVariableName?: string) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return null;

            try {
                const backend = getBackend();
                return await cdbact.describeVariable(backend, name, weightVariableName);
            } catch {
                return null;
            }
        });
        ipcMain.handle(IpcInvoke.describeVariableStats, async (_event, variableName: string, weightVariableName?: string) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return null;
            foregroundStatsRequests += 1;
            try {
                const backend = getBackend();
                // Stats endpoint is intentionally separate from labels rendering path in renderer.
                return await cdbact.describeVariableStats(backend, name, weightVariableName);
            } catch {
                return null;
            } finally {
                foregroundStatsRequests = Math.max(0, foregroundStatsRequests - 1);
            }
        });
        ipcMain.handle(IpcInvoke.updateVariableMeta, async (_event, variableName: unknown, patch: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            const patchObj = (patch && typeof patch === 'object') ? (patch as Record<string, unknown>) : {};
            try {
                const backend = getBackend();
                const res = await cdbact.updateVariableMeta(backend, name, patchObj);
                if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
                try { cdb.setDataDscrTouched(true); } catch {}
                try { cdb.setCodebookDirty(true); } catch {}
                try { (cdbact as any).invalidateForeignDataDscrCache?.(cdb.getLoadedCodebookSourcePath()); } catch {}
                // Best-effort: patch the existing full <var> fragment and store as override so edits persist
                // without collapsing the variable subtree (the backend codeBook may be loaded with ignore="dataDscr").
                try {
                    const index = cdb.getVarXmlIndex();
                    const entry = index?.vars.get(name) ?? null;
                    const existingOverride = cdb.getVarXmlOverride(name);
                    const fast = existingOverride?.xml
                        ? { xml: existingOverride.xml, prefix: existingOverride.prefix || '' }
                        : await readVarXmlFragmentFast(name);
                    let currentXml = fast?.xml || '';
                    if (!currentXml) {
                        const built = await ensureVarFragmentFromBackend(backend, name);
                        if (built) currentXml = built;
                    }
                    if (currentXml) {
                        const out = applyVariableMetaPatchToVarXmlJs(currentXml, patchObj ?? {});
                        if (out.ok && typeof out.xml === 'string') {
                            const outXml = out.xml;
                            const prefix = (existingOverride?.prefix ?? fast?.prefix ?? entry?.prefix ?? '') || '';
                            const outPrefixed = prefixXmlFragment(outXml, prefix);
                            cdb.setVarXmlOverride(name, outPrefixed, prefix);
                            cdb.setVarXmlFragment(name, outPrefixed, prefix);
                            void cdbact.persistVarFragmentShadowVoid(name, outPrefixed);
                            cdbact.scheduleShadowRebuild();
                        }
                    }
                } catch {}
                return { ok: true, name: res.name };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        ipcMain.handle(IpcInvoke.updateVariableCategories, async (_event, variableName: unknown, payload: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            const obj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
            try {
                const backend = getBackend();
                const res = await cdbact.updateVariableCategories(backend, name, obj);
                if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
                try { cdb.setDataDscrTouched(true); } catch {}
                try { cdb.setCodebookDirty(true); } catch {}
                try { (cdbact as any).invalidateForeignDataDscrCache?.(cdb.getLoadedCodebookSourcePath()); } catch {}
                // Best-effort: patch the existing full <var> fragment and store as override so label edits persist
                // without collapsing the variable subtree (the backend codeBook may be loaded with ignore="dataDscr").
                try {
                    const index = cdb.getVarXmlIndex();
                    const entry = index?.vars.get(name) ?? null;
                    const existingOverride = cdb.getVarXmlOverride(name);
                    const fast = existingOverride?.xml
                        ? { xml: existingOverride.xml, prefix: existingOverride.prefix || '' }
                        : await readVarXmlFragmentFast(name);
                    let currentXml = fast?.xml || '';
                    if (!currentXml) {
                        const built = await ensureVarFragmentFromBackend(backend, name);
                        if (built) currentXml = built;
                    }
                    if (currentXml) {
                        const out = applyVariableCategoriesPatchToVarXmlJs(currentXml, obj ?? {});
                        if (out.ok && typeof out.xml === 'string') {
                            const outXml = out.xml;
                            const prefix = (existingOverride?.prefix ?? fast?.prefix ?? entry?.prefix ?? '') || '';
                            const outPrefixed = prefixXmlFragment(outXml, prefix);
                            cdb.setVarXmlOverride(name, outPrefixed, prefix);
                            cdb.setVarXmlFragment(name, outPrefixed, prefix);
                            void cdbact.persistVarFragmentShadowVoid(name, outPrefixed);
                            cdbact.scheduleShadowRebuild();
                        }
                    }
                } catch {}
                return { ok: true };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        ipcMain.handle(IpcInvoke.updateVariableDocState, async (_event, variableName: unknown, docState: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            const obj = (docState && typeof docState === 'object') ? (docState as Record<string, unknown>) : {};
            try {
                const backend = getBackend();
                const res = await cdbact.updateVariableDocState(backend, name, obj);
                if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
                try { cdb.setDataDscrTouched(true); } catch {}
                try { cdb.setCodebookDirty(true); } catch {}
                try { (cdbact as any).invalidateForeignDataDscrCache?.(cdb.getLoadedCodebookSourcePath()); } catch {}
                return { ok: true };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        // Dataset split proportions: left and top as fractions
        ipcMain.handle(IpcInvoke.splitDatasetGet, () => {
            let topLeft = 0.5, top = 0.5;
            try {
                const v = settings.get('dsSplit') as any;
                if (v && typeof v === 'object') {
                    const lfTop = Number((v as any).topLeft ?? (v as any).left);
                    const tf = Number(v.top);
                    if (!Number.isNaN(lfTop) && lfTop > 0 && lfTop < 1) topLeft = lfTop;
                    if (!Number.isNaN(tf) && tf > 0 && tf < 1) top = tf;
                }
            } catch {}
            return { topLeft, top };
        });
        ipcMain.on(IpcSend.splitDatasetSet, (_event, topLeftFrac: unknown, topFrac: unknown) => {
            let topLeft = Number(topLeftFrac);
            let top = Number(topFrac);
            if (
                Number.isFinite(topLeft) && Number.isFinite(top) &&
                topLeft > 0 && topLeft < 1 && top > 0 && top < 1
            ) {
                // round to 3 decimals before persisting
                const round3 = (v: number) => Math.round(v * 1000) / 1000;
                topLeft = round3(topLeft); top = round3(top);
                try { settings.set('dsSplit', { topLeft, top }); } catch {}
            }
        });
        // Metadata split proportions: top and left as fractions
        ipcMain.handle(IpcInvoke.splitMetaGet, () => {
            let top = 0.55, left = 0.5;
            try {
                const v = settings.get('metaSplit') as any;
                if (v && typeof v === 'object') {
                    const t = Number(v.top);
                    const l = Number(v.left);
                    if (!Number.isNaN(t) && t > 0 && t < 1) top = t;
                    if (!Number.isNaN(l) && l > 0 && l < 1) left = l;
                }
            } catch {}
            return { top, left };
        });
        ipcMain.on(IpcSend.splitMetaSet, (_event, topFrac: unknown, leftFrac: unknown) => {
            let top = Number(topFrac);
            let left = Number(leftFrac);
            if (
                Number.isFinite(top) && Number.isFinite(left) &&
                top > 0 && top < 1 && left > 0 && left < 1
            ) {
                const round3 = (v: number) => Math.round(v * 1000) / 1000;
                top = round3(top); left = round3(left);
                try { settings.set('metaSplit', { top, left }); } catch {}
            }
        });
        // Documentation splitter (bottom doc tree vs metadata): left as fraction
        ipcMain.handle(IpcInvoke.splitDocGet, () => {
            let left = 0.5;
            try {
                const v = settings.get('docSplit') as any;
                if (v && typeof v === 'object') {
                    const l = Number(v.left);
                    if (!Number.isNaN(l) && l > 0 && l < 1) left = l;
                }
            } catch {}
            return { left };
        });
        ipcMain.on(IpcSend.splitDocSet, (_event, leftFrac: unknown) => {
            let left = Number(leftFrac);
            if (Number.isFinite(left) && left > 0 && left < 1) {
                const round3 = (v: number) => Math.round(v * 1000) / 1000;
                left = round3(left);
                try { settings.set('docSplit', { left }); } catch {}
            }
        });
        // Settings fetchers
        ipcMain.handle(IpcInvoke.getTreeLabelMode, () => {
            const v = settings.get('treeLabelMode');
            const mode = (v === 'name' || v === 'title' || v === 'both') ? (v as string) : 'both';
            return mode;
        });
        ipcMain.handle(IpcInvoke.loadDroppedFile, async (_event, name: string, data: Buffer) => {
            if (booting) {
                try {
                    safeSend(mainWindow, 'addCover', i18n.t('messages.app.initializing'));
                } catch {}
                try { await ensureBackendBoot(); } catch { return ''; }
            }
            const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
            // Show loader with filename
            try {
                const cleanName = utils.sanitizeFilename(name) || 'text-file';
                console.log("[Main] handling dropped file", cleanName);
                const msg = `${i18n.t('page.main.loader')} ${cleanName}`;
                mainWindow?.webContents.send('addCover', msg);
            } catch {}
            const filePath = await utils.writeDroppedFile(DROP_TEMP_DIR, name, payload);
            try {
                await codebookActions.loadCodebookFile(filePath);
                // await codebookActions.dumpLoadedCodebook();
            } finally {
                // Cleanup temp file immediately after reading
                try { await fs.promises.unlink(filePath); } catch {}
                try { mainWindow?.webContents.send('removeCover'); } catch {}
            }
            return filePath;
        });
    } catch { /* noop: handler may already be registered in some hot-reload flows */ }
}

function buildMainMenuTemplate(): MenuItemConstructorOptions[] {
    const fileSubmenu: MenuItemConstructorOptions[] = [
        { // New document (reset)
            label: i18n.t('menu.file.new'),
            accelerator: 'CommandOrControl+N',
            click: async () => {
                try {
                    // Reset UI state first (tabs/panels), then seed a fresh in-memory codeBook.
                    BrowserWindow.getAllWindows().forEach((win) => {
                        if (!win.isDestroyed()) win.webContents.send('newDocument');
                    });
                    await (codebookActions as any).newCodebook?.();
                } catch {}
            }
        },
        { // Close document (back to initial screen)
            label: i18n.t('menu.file.close'),
            accelerator: 'CommandOrControl+W',
            click: async () => {
                try {
                    const loaded = cdb.getLoadedCodebook();
                    if (loaded && cdb.isCodebookDirty()) {
                        const res = dialog.showMessageBoxSync(mainWindow ?? undefined, {
                            type: 'warning',
                            buttons: [
                                i18n.t('messages.close.save'),
                                i18n.t('messages.close.discard'),
                                i18n.t('messages.close.cancel'),
                            ],
                            defaultId: 0,
                            cancelId: 2,
                            message: i18n.t('messages.close.unsaved.title'),
                            detail: i18n.t('messages.close.unsaved.detail'),
                            normalizeAccessKeys: true,
                        });
                        if (res === 2) return; // cancel
                        if (res === 0) {
                            await (codebookActions as any).promptSaveDDIXml?.();
                            // If save didn't happen or failed, keep document open.
                            if (cdb.isCodebookDirty()) return;
                        }
                    }

                    // Clear current loaded codebook and notify renderers to reset UI to initial screen.
                    cdb.setLoadedCodebook(null);
                    try { cdb.setLoadedCodebookSourcePath(null); } catch {}
                    try { cdb.setLoadedCodebookExportHintPath(null); } catch {}
                    try { cdb.setLoadedCodebookSavePath(null); } catch {}
                    try { cdb.setLoadedCodebookImportSource('unknown'); } catch {}
                    try { cdb.setVarXmlIndex(null); } catch {}
                    try { cdb.setShadowXmlPath(null); } catch {}
                    try { cdb.clearVarXmlOverrides(); } catch {}
                    try { cdb.clearVarXmlFragments(); } catch {}
                    try { cdb.setCodebookDirty(false); } catch {}

                    BrowserWindow.getAllWindows().forEach((win) => {
                        if (!win.isDestroyed()) win.webContents.send('newDocument');
                    });
                } catch {}
            }
        },
        { // Load
            label: i18n.t('menu.file.load'),
            accelerator: 'CommandOrControl+L',
            click: async () => { await codebookActions.promptLoadCodebook(); }
        },
        { // Save
            label: i18n.t('menu.file.save'),
            accelerator: 'CommandOrControl+S',
            click: async () => { await (codebookActions as any).promptSaveDDIXml?.(); }
        },
        { // Save As
            label: i18n.t('menu.file.saveas'),
            accelerator: 'CommandOrControl+Shift+S',
            click: async () => { await (codebookActions as any).promptSaveAsDDIXml?.(); }
        },
        { role: 'quit', label: i18n.t('menu.quit') },
    ];

    const editMenu: MenuItemConstructorOptions = {
        label: i18n.t('menu.edit'),
        submenu: [
        { role: 'undo', label: i18n.t('menu.edit.undo') },
        { role: 'redo', label: i18n.t('menu.edit.redo') },
        { type: 'separator' },
        { role: 'cut', label: i18n.t('menu.edit.cut') },
        { role: 'copy', label: i18n.t('menu.edit.copy') },
        { role: 'paste', label: i18n.t('menu.edit.paste') },
        { role: 'selectAll', label: i18n.t('menu.edit.selectAll') },
        ],
    };

    const template: MenuItemConstructorOptions[] = [];
    template.push({ label: i18n.t('menu.file'), submenu: fileSubmenu, enabled: !booting });
    // Disable the whole Edit menu while booting to avoid accelerators
    template.push({ ...editMenu, enabled: !booting });

    // const toolsSubmenu: MenuItemConstructorOptions[] = [
    //     {
    //         label: 'Add DDI element…',
    //         accelerator: 'CommandOrControl+Shift+A',
    //         enabled: !booting,
    //         click: () => createPickerWindow(),
    //     },
    // ];
    // template.push({ label: 'DDI', submenu: toolsSubmenu, enabled: !booting });

    // Language submenu (simple demo, lists available locales)
    const langs = i18n.availableLocales(__dirname);
    const languageDisplay: Record<string, string> = {
        en: 'English',
        fr: 'Français',
        ro: 'Română',
        es: 'Español',
        de: 'Deutsch',
        it: 'Italiano',
        pt: 'Português',
        zh: '中文',
        ja: '日本語',
        ko: '한국어',
    };

    const langSubmenu: MenuItemConstructorOptions[] = langs.map((lang) => ({
        label: `${languageDisplay[lang] ?? lang}${lang === i18n.getLocale() ? ' ✓' : ''}`,
        type: 'normal',
        click: () => {
            i18n.setLocale(lang);
            try { settings.set('language', lang); } catch {}

            const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
            Menu.setApplicationMenu(mainMenu);

            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    try { win.webContents.send(IpcEvent.i18nLanguageChanged, lang); } catch {}
                }
            });
        },
    }));

    template.push({ label: i18n.t('menu.language'), submenu: langSubmenu, enabled: !booting });

    // Settings menu: Tree label mode
    const currentLabelMode = (() => {
        const v = settings.get('treeLabelMode');
        return (v === 'name' || v === 'title' || v === 'both') ? (v as string) : 'both';
    })();

    const setMode = (mode: 'name' | 'title' | 'both') => {
        try { settings.set('treeLabelMode', mode); } catch {}
        // Notify all renderers
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                try { win.webContents.send(IpcEvent.treeLabelModeChanged, mode); } catch {}
            }
        });
        // Rebuild menus to update radio checkmarks
        const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
        Menu.setApplicationMenu(mainMenu);
    };

    const treeLabelsSubmenu: MenuItemConstructorOptions[] = [
        { label: i18n.t('tree.names'), type: 'radio', checked: currentLabelMode === 'name', click: () => setMode('name') },
        { label: i18n.t('tree.titles'), type: 'radio', checked: currentLabelMode === 'title', click: () => setMode('title') },
        { label: i18n.t('tree.nametitles'), type: 'radio', checked: currentLabelMode === 'both', click: () => setMode('both') },
    ];

    const settingsSubmenu: MenuItemConstructorOptions[] = [
        {
            label: i18n.t('tree.labels'),
            submenu: treeLabelsSubmenu
        },
    ];

    template.push({
        label: i18n.t('menu.settings'),
        submenu: settingsSubmenu,
        enabled: !booting
    });

    const helpSubmenu: MenuItemConstructorOptions[] = [
        {
            label: i18n.t('menu.help.about'),
            click: () => createAboutWindow()
        },
    ];

    template.push({
        label: i18n.t('menu.help'),
        submenu: helpSubmenu
    });

    return template;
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

    // Ensure a default label mode exists
    try {
        const v = settings.get('treeLabelMode');
        if (v !== 'name' && v !== 'title' && v !== 'both') settings.set('treeLabelMode', 'both');
    } catch {}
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
