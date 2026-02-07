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
import * as cdb from './modules/metadata/codebook';

app.setName('MetadataPublisher');


let mainWindow: BrowserWindow;
let pickerWindow: BrowserWindow | null = null;
let aboutWindow: BrowserWindow | null = null;
let pendingPickerOptions: any = null;

let uiReady = false;
let booting = true; // Block UI until R is ready and initial data loaded
let pendingBootComplete = false;
let backendInitStarted = false;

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
        const init = await backend.ensureReady();
        if (init !== 'ready') return;

        const bundle = await cdbact.loadDDIBundle(backend);
        if (!bundle) return;

        cdb.setDDIBundle(bundle);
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
                mainWindow.webContents.send('removeCover');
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
            mainWindow.webContents.send('i18nLanguageChanged', i18n.getLocale());
            // Always show the startup cover once the DOM is ready to avoid a white flash.
            const backend = getBackend();
            const useWebR = backend.mode === 'webr';
            let key = useWebR ? 'messages.app.initializing.webr' : 'messages.app.initializing';
            if (!useWebR && !backend.getExecutablePath?.()) {
                key = 'messages.app.locatingR';
            }

            mainWindow.webContents.send('addCover', i18n.t(key));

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
                    mainWindow.webContents.send('removeCover');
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
                mainWindow.webContents.send('addCover');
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

    pickerWindow.on('closed', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('removeCover');
        }
        pickerWindow = null;
    });

    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('addCover');
    }

    pickerWindow.loadFile(path.join(__dirname, '../src/pages/picker.html'));
    pickerWindow.webContents.once('did-finish-load', () => {

        // Ensure picker starts in the same language as the main window
        pickerWindow?.webContents.send('i18nLanguageChanged', i18n.getLocale());

        if (pendingPickerOptions) {
            pickerWindow?.webContents.send('pickerOptions', pendingPickerOptions);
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

    aboutWindow.on('closed', () => {
        aboutWindow = null;
    });

    aboutWindow.loadFile(path.join(__dirname, '../src/pages/about.html'));
    aboutWindow.webContents.once('did-finish-load', () => {
        aboutWindow?.webContents.send('i18nLanguageChanged', i18n.getLocale());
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
                        win.webContents.send('i18nLanguageChanged', lang);
                    }
                });
                return;
            }

            if (channel === 'loadFile') {
                const filePath = String(args[0] ?? '');
                if (filePath) {
                    codebookActions.loadCodebookFile(filePath);
                }
                return;
            }
            if (channel === 'openPicker') {
                pendingPickerOptions = args[0] || null;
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
            const payload = typeof cmdJson === 'string' ? cmdJson : '';
            if (!payload) return { ok: false, reason: 'invalid-command' };
            try {
                const backend = getBackend();
                const result = await cdbact.applyCodebookCommand(backend, payload);
                if (!result.ok || !result.updated) {
                    return { ok: false, reason: 'apply-failed', error: result.error };
                }
                cdb.setLoadedCodebook(result.updated);
                try {
                    BrowserWindow.getAllWindows().forEach((win) => {
                        if (!win.isDestroyed()) {
                            win.webContents.send('xmlcodebook', { book: cdb.getLoadedCodebook() });
                        }
                    });
                } catch {}
                return { ok: true };
            } catch {
                return { ok: false, reason: 'apply-failed' };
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
        ipcMain.handle('ddi-insert-element', (_event, name: unknown, attrs: unknown, includeValue: unknown, allowExisting: unknown, explicitPath: unknown) => {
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
            let cursor: any = currentCodebook;
            let existed = false;
            const idxPath: number[] = [];
            // Skip the root if it matches the loaded codebook name
            const startIndex = (path[0] === (currentCodebook as any)?.name) ? 1 : 0;
            for (let i = startIndex; i < path.length; i++) {
                const nodeName = path[i];
                const nextIsLeaf = i === path.length - 1;
                const { child, index } = cdb.findChildWithIndex(cursor, nodeName);
                if (child && index >= 0) {
                    cursor = child;
                    idxPath.push(index);
                    if (nextIsLeaf) existed = true;
                    continue;
                }
                const init: any = nextIsLeaf ? {} : undefined;
                if (nextIsLeaf) {
                    if (wantValue) init.value = '';
                    if (selectedAttrs.length) init.attributes = Object.fromEntries(selectedAttrs.map((a) => [a, '']));
                }
                const createdRes = cdb.ensureChild(cursor, nodeName, init);
                if (!createdRes) return { ok: false, reason: 'insert-failed' };
                cursor = createdRes.child;
                idxPath.push(createdRes.index);
            }

            if (existed) {
                if (!allowExistingFlag) return { ok: false, reason: 'exists' };
                const existingAttrs = (cursor && cursor.attributes && typeof cursor.attributes === 'object')
                    ? cursor.attributes as Record<string, unknown>
                    : {};
                const beforeSnapshot = {
                    value: cursor && 'value' in cursor ? cursor.value : undefined,
                    attributes: existingAttrs,
                };

                // Preserve order from the DDI definition when possible
                const attrOrder = Array.isArray(entry.attributes)
                    ? entry.attributes.map((a: any) => (a && typeof a.name === 'string') ? a.name : '').filter((n: string) => !!n)
                    : [];
                const selectedSet = new Set(selectedAttrs);
                const nextAttrs: Record<string, string> = {};
                const added = new Set<string>();

                const addAttr = (name: string) => {
                    if (!name || added.has(name)) return;
                    const prev = existingAttrs[name];
                    nextAttrs[name] = typeof prev === 'string' ? prev : '';
                    added.add(name);
                };

                // First, follow the defined attribute order, keeping both existing and newly selected
                attrOrder.forEach((name) => {
                    if (name in existingAttrs || selectedSet.has(name)) addAttr(name);
                });
                // Then, include any remaining existing attributes not in the order list
                Object.keys(existingAttrs).forEach((name) => addAttr(name));
                // Finally, include any remaining selected attributes (if they weren't in the order list)
                selectedAttrs.forEach((name) => addAttr(name));

                cursor.attributes = nextAttrs;
                if (wantValue) {
                    cursor.value = typeof cursor.value === 'string' ? cursor.value : (cursor.value ?? '');
                }
                // console.log('[Main] merge existing element', {
                //     name: targetName,
                //     before: beforeSnapshot,
                //     after: {
                //         value: cursor && 'value' in cursor ? cursor.value : undefined,
                //         attributes: cursor.attributes,
                //     },
                // });
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('xmlcodebook', { book: currentCodebook, expandIdx: idxPath });
                }
                return { ok: true, updated: true, path: idxPath };
            }

            try {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('xmlcodebook', { book: currentCodebook, expandPath: path, expandIdx: idxPath });
                }
            } catch {}

            return { ok: true, name: targetName, path };
        });
        ipcMain.handle('add-sibling-node', (_event, idxPath: unknown) => {
            const currentCodebook = cdb.getLoadedCodebook();
            if (!currentCodebook) return { ok: false, reason: 'no-codebook' };
            const pathIdx = Array.isArray(idxPath) ? (idxPath as unknown[]).map((n) => Number(n)).filter((n) => Number.isInteger(n)) : [];
            if (!pathIdx.length) return { ok: false, reason: 'invalid-path' };
            // Find target and parent
            const target = cdb.getNodeByIdxPath(currentCodebook, pathIdx);
            if (!target.parent || !Array.isArray(target.parent.children) || !target.node) return { ok: false, reason: 'not-found' };
            // Duplicate node name and attribute/value *structure* but clear values
            const newNode: any = { name: target.node.name };

            // If original has a text value, create an empty value field
            if ('value' in target.node) {
                newNode.value = '';
            }

            // If original has attributes, copy keys but reset values to empty strings
            if (target.node.attributes && typeof target.node.attributes === 'object') {
                const origAttrs = target.node.attributes as Record<string, unknown>;
                const newAttrs: Record<string, string> = {};
                Object.keys(origAttrs).forEach((key) => {
                    newAttrs[key] = '';
                });
                newNode.attributes = newAttrs;
            }
            const insertAt = target.index + 1;
            target.parent.children.splice(insertAt, 0, newNode);
            const newIdxPath = [...pathIdx.slice(0, -1), insertAt];
            try {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('xmlcodebook', { book: currentCodebook, expandIdx: newIdxPath });
                }
            } catch {}
            return { ok: true, path: newIdxPath };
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
                    // Clear current loaded codebook and notify renderers to reset UI
                    cdb.setLoadedCodebook(null);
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
            try { mainWindow?.webContents.send('addCover', i18n.t('messages.app.initializing.webr')); } catch {}
            getBackend().ensureReady()
                .catch(() => { /* ignore; UI will surface on next action if needed */ })
                .finally(() => { try { mainWindow?.webContents.send('removeCover'); } catch {} });
        } else if (mode === 'nativer') {
            const backend = getBackend();
            backend.resetNotifications?.();
            try {
                const key = backend.getExecutablePath?.()
                    ? 'messages.app.initializing'
                    : 'messages.app.locatingR';
                mainWindow?.webContents.send('addCover', i18n.t(key));
            } catch {}
            backend.ensureReady()
                .catch(() => { /* ignore; UI will surface on next action if needed */ })
                .finally(() => { try { mainWindow?.webContents.send('removeCover'); } catch {} });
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
