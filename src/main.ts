const development = process.env.NODE_ENV === 'development';

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import * as path from 'path';
import * as fs from "fs";
import * as os from "os";
import { i18n } from './i18n';
import * as utils from './library/utils';
import * as cdbact from './modules/metadata/codebookActions';
import { getBackendMode, settings } from './modules/settings';
import { getBackend, type BackendMode } from './modules/backend';
import type { JsonValue } from './modules/metadata/dditree.types';
import type { SearchOptions } from './modules/metadata/codebook.types';
import { getOrBuildDDITree } from './modules/metadata/dditree';
import * as cdb from './modules/metadata/codebook';
import { prefixXmlFragment } from './modules/metadata/shadowXml';

app.setName('MetadataPublisher');


let mainWindow: BrowserWindow;
let pickerWindow: BrowserWindow | null = null;
let aboutWindow: BrowserWindow | null = null;
let pendingPickerOptions: any = null;

let uiReady = false;
let booting = true; // Block UI until R is ready and initial data loaded
let pendingBootComplete = false;
let backendInitStarted = false;

const safeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => {
    try {
        if (!win || win.isDestroyed()) return;
        const wc = win.webContents;
        if (!wc || wc.isDestroyed()) return;
        wc.send(channel, ...args);
    } catch {}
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

        // Warm up the backend in background (especially for native R) without blocking the UI.
        void backend.ensureReady().catch(() => { /* ignore */ });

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

    if (development) setTimeout(() => { mainWindow.focus(); }, 0);

    mainWindow.loadFile(path.join(__dirname, '../src/pages/main.html'));

    const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
    Menu.setApplicationMenu(mainMenu);

    // Ensure renderer picks up current language on first load
    try {
        mainWindow.webContents.on('dom-ready', () => {
            uiReady = true;
            safeSend(mainWindow, 'i18nLanguageChanged', i18n.getLocale());
            // Always show the startup cover once the DOM is ready to avoid a white flash.
            const backend = getBackend();
            const useWebR = backend.mode === 'webr';
            let key = useWebR ? 'messages.app.initializing.webr' : 'messages.app.initializing';
            // Finding Rscript is typically fast; avoid showing "Determining R location..." during normal startup.

            safeSend(mainWindow, 'addCover', i18n.t(key));

            if (!backendInitStarted) {
                backendInitStarted = true;
                initializeBackend().catch((error) => {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    dialog.showErrorBox(i18n.t('messages.rerror'), errorMessage);
                });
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
            try { pickerWindow.webContents.send('pickerOptions', pendingPickerOptions); } catch {}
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
        safeSend(pickerWindow, 'i18nLanguageChanged', i18n.getLocale());

        if (pendingPickerOptions) {
            safeSend(pickerWindow, 'pickerOptions', pendingPickerOptions);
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

    aboutWindow.loadFile(path.join(__dirname, '../src/pages/about.html'));
    aboutWindow.webContents.once('did-finish-load', () => {
        safeSend(aboutWindow, 'i18nLanguageChanged', i18n.getLocale());
    });

    windowid.aboutWindow = aboutWindow.id;
}

function setupIPC() {
    ipcMain.on('send-to', (_event, window, channel, ...args) => {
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
                        safeSend(win, 'i18nLanguageChanged', lang);
                    }
                });
                return;
            }

            if (channel === 'loadFile') {
                const filePath = String(args[0] ?? '');
                if (filePath) {
                    try { cdb.setLoadedCodebookImportSource('dragdrop'); } catch {}
                    codebookActions.loadCodebookFile(filePath);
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
        ipcMain.handle('get-xmlcodebook', () => cdb.getLoadedCodebook());
        ipcMain.handle('get-monolang', () => cdb.getMonolang());
        ipcMain.handle('get-font-scale', () => {
            const raw = settings.get('fontScale');
            const n = typeof raw === 'number' ? raw : Number(raw);
            if (!Number.isFinite(n)) return 1;
            const min = 0.7; const max = 1.4;
            return Math.min(max, Math.max(min, n));
        });
        ipcMain.handle('set-font-scale', (_event, value: unknown) => {
            const n = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(n)) return 1;
            const min = 0.7; const max = 1.4;
            const clamped = Math.min(max, Math.max(min, n));
            try { settings.set('fontScale', clamped); } catch {}
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    try { win.webContents.send('fontScaleChanged', clamped); } catch {}
                }
            });
            return clamped;
        });
        ipcMain.handle('get-ddi-elements', () => cdb.getDDIElements());
        ipcMain.handle('get-ddi-tree', () => cdb.getDDITree());
        ipcMain.handle('get-ddi-global-attributes', () => cdb.getDDIGlobalAttributes());
        ipcMain.handle('apply-codebook-command', async (_event, cmdJson: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const payload = typeof cmdJson === 'string' ? cmdJson : '';
            if (!payload) return { ok: false, reason: 'invalid-command' };
            try {
                const backend = getBackend();
                const result = await cdbact.applyCodebookCommand(backend, payload);
                if (!result.ok || !result.updated) {
                    return { ok: false, reason: 'apply-failed', error: result.error };
                }
                cdb.setLoadedCodebook(result.updated);
                try { cdb.setCodebookDirty(true); } catch {}
                try {
                    BrowserWindow.getAllWindows().forEach((win) => {
                        if (!win.isDestroyed()) {
                            win.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                        }
                    });
                } catch {}
                return { ok: true };
            } catch (e) {
                try { console.error('[codebook] apply command failed', { error: e, payload }); } catch {}
                return { ok: false, reason: 'apply-failed', error: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle('apply-variable-doc-command', async (_event, variableName: unknown, cmdJson: unknown) => {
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

                // If we don't have indexing/shadow state, fall back to the legacy R-based mutation.
                if (!index || !sourcePath || !entry || !shadowPath) {
                    const result = await cdbact.applyVariableDocCommand(backend, name, payload);
                    if (!result.ok || !result.updated) {
                        return { ok: false, reason: 'apply-failed', error: result.error };
                    }
                    cdb.setLoadedCodebook(result.updated);
                    try { cdb.setCodebookDirty(true); } catch {}
                    try {
                        BrowserWindow.getAllWindows().forEach((win) => {
                            if (!win.isDestroyed()) {
                                win.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                            }
                        });
                    } catch {}
                    return { ok: true };
                }

                // Read current <var> XML from overrides or from source, apply the DDI command in R as a transformer,
                // then store the updated fragment as an override and rebuild the shadow file in background.
                const existingOverride = cdb.getVarXmlOverride(name);
                const currentXml = existingOverride?.xml
                    ? existingOverride.xml
                    : await (async () => {
                        const len = Math.max(0, entry.end - entry.start);
                        const fh = await fs.promises.open(sourcePath, 'r');
                        try {
                            const buf = Buffer.alloc(len);
                            await fh.read(buf, 0, len, entry.start);
                            return buf.toString('utf8');
                        } finally {
                            await fh.close();
                        }
                    })();
                const currentB64 = Buffer.from(currentXml, 'utf8').toString('base64');

                const res = await cdbact.applyVariableDocCommandToFragmentB64(
                    backend,
                    name,
                    currentB64,
                    index.xmlns || '',
                    payload
                );
                let finalRes = res;
                if (
                    (!finalRes.ok || !finalRes.varB64) &&
                    typeof finalRes.error === 'string' &&
                    /Failed to parse var XML/i.test(finalRes.error) &&
                    !!existingOverride
                ) {
                    // Recovery path: existing override may have been malformed.
                    // Retry once from the original source fragment so editing can continue.
                    try {
                        const len = Math.max(0, entry.end - entry.start);
                        const fh = await fs.promises.open(sourcePath, 'r');
                        let sourceXml = '';
                        try {
                            const buf = Buffer.alloc(len);
                            await fh.read(buf, 0, len, entry.start);
                            sourceXml = buf.toString('utf8');
                        } finally {
                            await fh.close();
                        }
                        const sourceB64 = Buffer.from(sourceXml, 'utf8').toString('base64');
                        finalRes = await cdbact.applyVariableDocCommandToFragmentB64(
                            backend,
                            name,
                            sourceB64,
                            index.xmlns || '',
                            payload
                        );
                    } catch {}
                }
                if (!finalRes.ok || !finalRes.varB64) {
                    try {
                        console.error('[doc-fragment] applyVariableDocCommandToFragmentB64 failed', {
                            variable: name,
                            error: finalRes.error,
                            cmd: payload,
                        });
                    } catch {}
                    return { ok: false, reason: 'apply-failed', error: finalRes.error };
                }

                const outXml = Buffer.from(finalRes.varB64, 'base64').toString('utf8');
                const prefix = (existingOverride?.prefix ?? entry.prefix ?? '') || '';
                const outPrefixed = prefixXmlFragment(outXml, prefix);
                cdb.setVarXmlOverride(name, outPrefixed, prefix);
                try { cdb.setCodebookDirty(true); } catch {}

                // If Documentation edits touched labels/missing values, keep the dataset metadata in sync.
                // This is best-effort and must not block UI.
                try {
                    void cdbact.updateDatasetVarSignalsBatchVoid(
                        backend,
                        index.xmlns || '',
                        [{ name, xml: outPrefixed }]
                    );
                } catch {}

                cdbact.scheduleShadowRebuild();
                return { ok: true, xml: outPrefixed };
            } catch (e) {
                try { console.error('[codebook] apply variable doc command failed', e); } catch {}
                return { ok: false, reason: 'apply-failed', error: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle('get-variable-xml-fragment', async (_event, variableName: unknown) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            try {
                const index = cdb.getVarXmlIndex();
                const sourcePath = cdb.getLoadedCodebookSourcePath();
                const entry = index?.vars.get(name) ?? null;
                const existingOverride = cdb.getVarXmlOverride(name);
                if (existingOverride?.xml) {
                    return {
                        ok: true,
                        xml: existingOverride.xml,
                        xmlns: index?.xmlns || '',
                        prefix: existingOverride.prefix || entry?.prefix || '',
                    };
                }
                if (index && sourcePath && entry) {
                    const len = Math.max(0, entry.end - entry.start);
                    const fh = await fs.promises.open(sourcePath, 'r');
                    try {
                        const buf = Buffer.alloc(len);
                        await fh.read(buf, 0, len, entry.start);
                        const xml = buf.toString('utf8');
                        return { ok: true, xml, xmlns: index.xmlns || '', prefix: entry.prefix || '' };
                    } finally {
                        await fh.close();
                    }
                }
                // Fallback: ask the backend for the current var node from codeBook, if available.
                const backend = getBackend();
                const out = await cdbact.getVariableXmlB64(backend, name);
                if (out.ok && out.varB64) {
                    const xml = Buffer.from(out.varB64, 'base64').toString('utf8');
                    return { ok: true, xml, xmlns: '', prefix: '' };
                }
                return { ok: false, reason: 'not-found' };
            } catch (e) {
                return { ok: false, reason: 'read-failed', error: String((e as any)?.message ?? e) };
            }
        });
        ipcMain.handle('ddi-search-elements', (_event, query: unknown, opts: unknown) => {
            const q = typeof query === 'string' ? query : '';
            const options = (opts && typeof opts === 'object') ? opts as SearchOptions : undefined;
            return cdb.searchDDIElements(q, options);
        });
        ipcMain.handle('ddi-get-element', (_event, name: unknown) => {
            const key = typeof name === 'string' ? name : '';
            if (!key) return null;
            return cdb.getDDIElement(key);
        });
        ipcMain.handle('ddi-insert-element', async (_event, name: unknown, attrs: unknown, includeValue: unknown, allowExisting: unknown, explicitPath: unknown) => {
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
                const backend = getBackend();

                if (missingParent) {
                    const resPath = await cdbact.applyCodebookCommand(
                        backend,
                        JSON.stringify({ op: 'makePath', xpath: parentXpath })
                    );
                    if (!resPath.ok || !resPath.updated) {
                        return { ok: false, reason: 'apply-failed', error: resPath.error };
                    }
                    cdb.setLoadedCodebook(resPath.updated);
                    try { cdb.setCodebookDirty(true); } catch {}
                }

                if (!existed) {
                    const withNode: any = { name: targetName };
                    if (selectedAttrs.length) {
                        withNode.attrs = Object.fromEntries(selectedAttrs.map((a) => [a, '']));
                    }
                    if (wantValue) withNode.value = '';
                    const resAdd = await cdbact.applyCodebookCommand(
                        backend,
                        JSON.stringify({ op: 'addChildren', xpath: parentXpath, with: withNode })
                    );
                    if (!resAdd.ok || !resAdd.updated) {
                        return { ok: false, reason: 'apply-failed', error: resAdd.error };
                    }
                    cdb.setLoadedCodebook(resAdd.updated);
                    try { cdb.setCodebookDirty(true); } catch {}
                } else if (allowExistingFlag) {
                    const existingAttrs = (cursor && cursor.attributes && typeof cursor.attributes === 'object')
                        ? cursor.attributes as Record<string, unknown>
                        : {};
                    const attrsToAdd = selectedAttrs.filter((a) => !(a in existingAttrs));
                    if (attrsToAdd.length) {
                        const attrsObj = Object.fromEntries(attrsToAdd.map((a) => [a, '']));
                        const resAttr = await cdbact.applyCodebookCommand(
                            backend,
                            JSON.stringify({ op: 'addAttributes', xpath: elementXpath, attrs: attrsObj })
                        );
                        if (!resAttr.ok || !resAttr.updated) {
                            return { ok: false, reason: 'apply-failed', error: resAttr.error };
                        }
                        cdb.setLoadedCodebook(resAttr.updated);
                        try { cdb.setCodebookDirty(true); } catch {}
                    }
                    const hasValue = cursor && 'value' in cursor && (cursor as any).value !== undefined && (cursor as any).value !== null;
                    if (wantValue && !hasValue) {
                        const resVal = await cdbact.applyCodebookCommand(
                            backend,
                            JSON.stringify({ op: 'addContent', xpath: elementXpath, value: '' })
                        );
                        if (!resVal.ok || !resVal.updated) {
                            return { ok: false, reason: 'apply-failed', error: resVal.error };
                        }
                        cdb.setLoadedCodebook(resVal.updated);
                        try { cdb.setCodebookDirty(true); } catch {}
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
        ipcMain.handle('get-variable-names', async () => {
            try {
                const backend = getBackend();
                return await cdbact.listVariableNames(backend);
            } catch {
                return [] as string[];
            }
        });
        ipcMain.handle('get-variable-metadata', async () => {
            try {
                const backend = getBackend();
                return await cdbact.listVariableMetadata(backend);
            } catch {
                return [] as unknown[];
            }
        });
        ipcMain.handle('describe-variable', async (_event, variableName: string, weightVariableName?: string) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return null;

            try {
                const backend = getBackend();
                return await cdbact.describeVariable(backend, name, weightVariableName);
            } catch {
                return null;
            }
        });
        ipcMain.handle('update-variable-meta', async (_event, variableName: unknown, patch: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            const patchObj = (patch && typeof patch === 'object') ? (patch as Record<string, unknown>) : {};
            try {
                const backend = getBackend();
                const res = await cdbact.updateVariableMeta(backend, name, patchObj);
                if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
                try { cdb.setCodebookDirty(true); } catch {}
                // Best-effort: patch the existing full <var> fragment and store as override so edits persist
                // without collapsing the variable subtree (the backend codeBook may be loaded with ignore="dataDscr").
                try {
                    const index = cdb.getVarXmlIndex();
                    const sourcePath = cdb.getLoadedCodebookSourcePath();
                    const entry = index?.vars.get(name) ?? null;
                    const existingOverride = cdb.getVarXmlOverride(name);
                    if (index && entry && sourcePath) {
                        const currentXml = existingOverride?.xml
                            ? existingOverride.xml
                            : await (async () => {
                                const len = Math.max(0, entry.end - entry.start);
                                const fh = await fs.promises.open(sourcePath, 'r');
                                try {
                                    const buf = Buffer.alloc(len);
                                    await fh.read(buf, 0, len, entry.start);
                                    return buf.toString('utf8');
                                } finally {
                                    await fh.close();
                                }
                            })();
                        const currentB64 = Buffer.from(currentXml, 'utf8').toString('base64');
                        const patchJson = JSON.stringify(patchObj ?? {});
                        const out = await cdbact.applyVariableMetaToFragmentB64(
                            backend,
                            name,
                            currentB64,
                            index.xmlns || '',
                            patchJson
                        );
                        if (out.ok && out.varB64) {
                            const outXml = Buffer.from(out.varB64, 'base64').toString('utf8');
                            const prefix = (existingOverride?.prefix ?? entry.prefix ?? '') || '';
                            const outPrefixed = prefixXmlFragment(outXml, prefix);
                            cdb.setVarXmlOverride(name, outPrefixed, prefix);
                            cdbact.scheduleShadowRebuild();
                        }
                    }
                } catch {}
                return { ok: true, name: res.name };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        ipcMain.handle('update-variable-categories', async (_event, variableName: unknown, payload: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            const obj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
            try {
                const backend = getBackend();
                const res = await cdbact.updateVariableCategories(backend, name, obj);
                if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
                try { cdb.setCodebookDirty(true); } catch {}
                // Best-effort: patch the existing full <var> fragment and store as override so label edits persist
                // without collapsing the variable subtree (the backend codeBook may be loaded with ignore="dataDscr").
                try {
                    const index = cdb.getVarXmlIndex();
                    const sourcePath = cdb.getLoadedCodebookSourcePath();
                    const entry = index?.vars.get(name) ?? null;
                    const existingOverride = cdb.getVarXmlOverride(name);
                    if (index && entry && sourcePath) {
                        const currentXml = existingOverride?.xml
                            ? existingOverride.xml
                            : await (async () => {
                                const len = Math.max(0, entry.end - entry.start);
                                const fh = await fs.promises.open(sourcePath, 'r');
                                try {
                                    const buf = Buffer.alloc(len);
                                    await fh.read(buf, 0, len, entry.start);
                                    return buf.toString('utf8');
                                } finally {
                                    await fh.close();
                                }
                            })();
                        const currentB64 = Buffer.from(currentXml, 'utf8').toString('base64');
                        const categoriesJson = JSON.stringify(obj ?? {});
                        const out = await cdbact.applyVariableCategoriesToFragmentB64(
                            backend,
                            name,
                            currentB64,
                            index.xmlns || '',
                            categoriesJson
                        );
                        if (out.ok && out.varB64) {
                            const outXml = Buffer.from(out.varB64, 'base64').toString('utf8');
                            const prefix = (existingOverride?.prefix ?? entry.prefix ?? '') || '';
                            const outPrefixed = prefixXmlFragment(outXml, prefix);
                            cdb.setVarXmlOverride(name, outPrefixed, prefix);
                            cdbact.scheduleShadowRebuild();
                        }
                    }
                } catch {}
                return { ok: true };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        ipcMain.handle('update-variable-doc-state', async (_event, variableName: unknown, docState: unknown) => {
            try { cdb.markUserAction(); } catch {}
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };
            const obj = (docState && typeof docState === 'object') ? (docState as Record<string, unknown>) : {};
            try {
                const backend = getBackend();
                const res = await cdbact.updateVariableDocState(backend, name, obj);
                if (!res.ok) return { ok: false, reason: 'apply-failed', error: res.error };
                try { cdb.setCodebookDirty(true); } catch {}
                return { ok: true };
            } catch {
                return { ok: false, reason: 'apply-failed' };
            }
        });
        ipcMain.handle('hydrate-variable-from-index', async (_event, variableName: unknown) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return { ok: false, reason: 'invalid-name' };

            const index = cdb.getVarXmlIndex();
            if (!index) return { ok: false, reason: 'no-index' };

            const entry = index.vars.get(name);
            if (!entry) return { ok: false, reason: 'not-cached' };

            try {
                const len = Math.max(0, entry.end - entry.start);
                const fh = await fs.promises.open(index.filePath, 'r');
                try {
                    const buf = Buffer.alloc(len);
                    await fh.read(buf, 0, len, entry.start);
                    const varXml = buf.toString('utf8');

                    const backend = getBackend();
                    const res = await cdbact.hydrateVariableFromFragment(
                        backend,
                        name,
                        varXml,
                        index.xmlns || ''
                    );
                    if (!res.ok || !res.updated) return { ok: false, reason: 'apply-failed', error: res.error };

                    cdb.setLoadedCodebook(res.updated);
                    try {
                        BrowserWindow.getAllWindows().forEach((win) => {
                            if (!win.isDestroyed()) {
                                win.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                            }
                        });
                    } catch {}

                    return { ok: true };
                } finally {
                    await fh.close();
                }
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                return { ok: false, reason: 'apply-failed', error: msg };
            }
        });
        // Dataset split proportions: left and top as fractions
        ipcMain.handle('get-dataset-split', () => {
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
        ipcMain.on('set-dataset-split', (_event, topLeftFrac: unknown, topFrac: unknown) => {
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
        ipcMain.handle('get-meta-split', () => {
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
        ipcMain.on('set-meta-split', (_event, topFrac: unknown, leftFrac: unknown) => {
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
        ipcMain.handle('get-doc-split', () => {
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
        ipcMain.on('set-doc-split', (_event, leftFrac: unknown) => {
            let left = Number(leftFrac);
            if (Number.isFinite(left) && left > 0 && left < 1) {
                const round3 = (v: number) => Math.round(v * 1000) / 1000;
                left = round3(left);
                try { settings.set('docSplit', { left }); } catch {}
            }
        });
        // Settings fetchers
        ipcMain.handle('get-tree-label-mode', () => {
            const v = settings.get('treeLabelMode');
            const mode = (v === 'name' || v === 'title' || v === 'both') ? (v as string) : 'both';
            return mode;
        });
        ipcMain.handle('load-dropped-file', async (_event, name: string, data: Buffer) => {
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
                                i18n.t('messages.close.export'),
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
                            await (codebookActions as any).promptExportDDIXml?.();
                            // If export didn't happen or failed, keep document open.
                            if (cdb.isCodebookDirty()) return;
                        }
                    }

                    // Clear current loaded codebook and notify renderers to reset UI to initial screen.
                    cdb.setLoadedCodebook(null);
                    try { cdb.setLoadedCodebookSourcePath(null); } catch {}
                    try { cdb.setLoadedCodebookImportSource('unknown'); } catch {}
                    try { cdb.setVarXmlIndex(null); } catch {}
                    try { cdb.setShadowXmlPath(null); } catch {}
                    try { cdb.clearVarXmlOverrides(); } catch {}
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
        { // Export DDI XML
            label: i18n.t('menu.file.exportddi'),
            accelerator: 'CommandOrControl+Shift+E',
            click: async () => { await (codebookActions as any).promptExportDDIXml?.(); }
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
                    try { win.webContents.send('i18nLanguageChanged', lang); } catch {}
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
                try { win.webContents.send('treeLabelModeChanged', mode); } catch {}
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

    const currentBackendMode = getBackendMode();
    const setBackend = (mode: BackendMode) => {
        try { settings.set('backendMode', mode); } catch {}
        const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
        Menu.setApplicationMenu(mainMenu);
        if (mode === 'webr') {
            safeSend(mainWindow, 'addCover', i18n.t('messages.app.initializing.webr'));
            getBackend().ensureReady()
                .catch(() => { /* ignore; UI will surface on next action if needed */ })
                .finally(() => { safeSend(mainWindow, 'removeCover'); });
        } else if (mode === 'nativer') {
            const backend = getBackend();
            backend.resetNotifications?.();
            // Finding Rscript is cheap; the slow part is starting R + loading the app library.
            // Always show "Initializing..." to avoid misleading "Determining R location..." during normal startup.
            safeSend(mainWindow, 'addCover', i18n.t('messages.app.initializing'));
            backend.ensureReady()
                .catch(() => { /* ignore; UI will surface on next action if needed */ })
                .finally(() => { safeSend(mainWindow, 'removeCover'); });
        }
    };

    const backendSubmenu: MenuItemConstructorOptions[] = [
        {
            label: i18n.t('settings.backend.nativer'),
            type: 'radio',
            checked: currentBackendMode === 'nativer',
            click: () => setBackend('nativer')
        },
        {
            label: i18n.t('settings.backend.webr'),
            type: 'radio',
            checked: currentBackendMode === 'webr',
            click: () => setBackend('webr')
        },
    ];

    const settingsSubmenu: MenuItemConstructorOptions[] = [
        {
            label: i18n.t('tree.labels'),
            submenu: treeLabelsSubmenu
        },
        { type: 'separator' },
        {
            label: i18n.t('settings.backend'),
            submenu: backendSubmenu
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
    try {
        const raw = settings.get('backendMode');
        const normalized = getBackendMode();
        if (raw !== normalized) settings.set('backendMode', normalized);
    } catch {}
});

app.on('window-all-closed', () => {
    app.quit();
});
