const development = process.env.NODE_ENV === 'development';
const Windows_OS = process.platform === 'win32';

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import * as path from 'path';
import * as fs from "fs";
import * as os from "os";
import { execFile } from 'child_process';
import { WebR } from "webr";
import { ungzip } from "pako";
import { i18n } from './i18n';
import { utils } from './library/utils';
import { settings } from './modules/settings';
import { MountArgs } from './interfaces/main';
import { getOrBuildDDITree, JsonValue, DDIBundle } from './modules/dditree';
import { resolveBundledRDir } from './modules/appPaths';
import { NativeRWorker, NativeWorkerInitError } from './modules/nativeWorker';
import { buildElementIndex, ElementIndexEntry, SearchOptions } from './modules/elementIndex';

app.setName('MetadataPublisher');

const SUPPORTED_CODEBOOK_EXTENSIONS = [
    'xml', 'sav', 'por', 'dta', 'rds', 'sas7bdat', 'xls', 'xlsx'
];

const getExtension = (filePath: string): string => {
    return path.extname(filePath).replace(/^\./, '').toLowerCase();
};

const isSupportedCodebookFile = (filePath: string): boolean => {
    return utils.isElementOf(
        getExtension(filePath),
        SUPPORTED_CODEBOOK_EXTENSIONS
    );
};

type BackendMode = 'native' | 'webr';
type NativeInitResult = 'ready' | 'fallback' | 'refused';


// Static DDI structure (template)
let dditree: JsonValue | null = null;

// Static elements map associated with the DDI structure
let ddielements: any | null = null;

// Global DDI attributes (from DDIwR::DDIC_global_attributes)
let ddiglobalAttributes: JsonValue | null = null;

// In-memory search index for DDI elements
let ddielementIndex: { byName: Map<string, ElementIndexEntry>; search: (query: string, opts?: SearchOptions) => any[] } | null = null;
// Template child order map: parent name -> array of child names in order
let ddiChildOrder: Map<string, string[]> = new Map();

// Mutable currently loaded codebook (from user XML or dataset)
let loadedCodebook: JsonValue | null = null;

// Whether the current codebook is monolingual (xml:lang set on root codeBook)
let monolang = false;

const normalizeAttrNameMain = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
};

function detectMonolangFromCodebook(root: JsonValue | null): boolean {
    try {
        if (!root || typeof root !== 'object') return false;
        const obj = root as any;
        const name = String(obj.name || '').toLowerCase();
        if (name !== 'codebook') return false;
        const attrs = obj.attributes as Record<string, unknown> | undefined;
        if (!attrs || typeof attrs !== 'object') return false;
        const keys = Object.keys(attrs);
        return keys.some((key) => normalizeAttrNameMain(key) === 'xml:lang');
    } catch {
        return false;
    }
}

function hasChildXmlLang(root: JsonValue | null): boolean {
    const visit = (node: any, isRoot: boolean): boolean => {
        if (!node || typeof node !== 'object') return false;
        if (!isRoot && node.attributes && typeof node.attributes === 'object') {
            const attrs = node.attributes as Record<string, unknown>;
            for (const key of Object.keys(attrs)) {
                if (normalizeAttrNameMain(key) === 'xml:lang') return true;
            }
        }
        if (Array.isArray(node.children)) {
            for (const child of node.children) {
                if (visit(child, false)) return true;
            }
        }
        return false;
    };
    return visit(root, true);
}

function stripChildXmlLang(root: JsonValue | null): void {
    const visit = (node: any, isRoot: boolean): void => {
        if (!node || typeof node !== 'object') return;
        if (!isRoot && node.attributes && typeof node.attributes === 'object') {
            const attrs = node.attributes as Record<string, unknown>;
            Object.keys(attrs).forEach((key) => {
                if (normalizeAttrNameMain(key) === 'xml:lang') {
                    delete attrs[key];
                }
            });
        }
        if (Array.isArray(node.children)) {
            node.children.forEach((child: any) => visit(child, false));
        }
    };
    visit(root, true);
}

function broadcastMonolang() {
    try {
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                win.webContents.send('monolangChanged', monolang);
            }
        });
    } catch { /* noop */ }
}

let mainWindow: BrowserWindow;
let pickerWindow: BrowserWindow | null = null;
let aboutWindow: BrowserWindow | null = null;
let webR: WebR | null = null;
const getWebR = (): WebR => {
    if (!webR) webR = new WebR({ interactive: false });
    return webR;
};
let pendingPickerOptions: any = null;

let booting = true; // Block UI until R is ready and initial data loaded
let nativeRscriptPath: string | null = null;
const nativeRWorker = new NativeRWorker();
let nativeRInitialized = false;
let webRInitPromise: Promise<void> | null = null;
let webRInitialized = false;
let uiReady = false;
let pendingBootComplete = false;
let mainWindowShown = false;
let backendInitStarted = false;

// temp dir for (copying) dropped files
const DROP_TEMP_DIR = path.join(os.tmpdir(), 'metadata-publisher-drops');

const windowid: { [key: string]: number } = {
    mainWindow: 1,
    pickerWindow: 2,
};

async function ensureDropDir() {
    try {
        await fs.promises.mkdir(DROP_TEMP_DIR, { recursive: true });
    } catch { /* noop */ }
}

function findChildWithIndex(parent: any, childName: string): { child: any | null; index: number } {
    if (!parent || typeof parent !== 'object' || !Array.isArray(parent.children)) {
        return { child: null, index: -1 };
    }
    const idx = parent.children.findIndex((c: any) => c && c.name === childName);
    return idx >= 0 ? { child: parent.children[idx], index: idx } : { child: null, index: -1 };
}

function ensureChild(parent: any, childName: string, init?: Record<string, unknown>): { child: any; index: number } | null {
    if (!parent || typeof parent !== 'object') return null;
    if (!Array.isArray(parent.children)) parent.children = [];
    let child = parent.children.find((c: any) => c && c.name === childName);
    if (child) return { child, index: parent.children.indexOf(child) };

    const order = ddiChildOrder.get(parent.name || '');
    const newChild: any = { name: childName, ...(init ?? {}) };
    let indexInserted = parent.children.length;

    if (order && order.length) {
        const targetIdx = order.indexOf(childName);
        if (targetIdx >= 0) {
            let insertAt = parent.children.length;
            for (let i = 0; i < parent.children.length; i++) {
                const existing = parent.children[i];
                const idx = existing && existing.name ? order.indexOf(existing.name) : -1;
                if (idx >= 0 && idx > targetIdx) {
                    insertAt = i;
                    break;
                }
            }
            parent.children.splice(insertAt, 0, newChild);
            indexInserted = insertAt;
        } else {
            parent.children.push(newChild);
            indexInserted = parent.children.length - 1;
        }
    } else {
        parent.children.push(newChild);
        indexInserted = parent.children.length - 1;
    }

    return { child: newChild, index: indexInserted };
}

function findChild(parent: any, childName: string) {
    if (!parent || typeof parent !== 'object') return null;
    if (!Array.isArray(parent.children)) return null;
    return parent.children.find((c: any) => c && c.name === childName) ?? null;
}

function getNodeByIdxPath(root: any, idxPath: number[]): { parent: any | null; node: any | null; index: number } {
    if (!root) return { parent: null, node: null, index: -1 };
    if (!Array.isArray(idxPath) || idxPath.length === 0) return { parent: null, node: root, index: -1 };
    let parent: any = null;
    let cursor: any = root;
    for (let i = 0; i < idxPath.length; i++) {
        parent = cursor;
        const idx = idxPath[i];
        if (!parent || !Array.isArray(parent.children) || idx < 0 || idx >= parent.children.length) {
            return { parent: null, node: null, index: -1 };
        }
        cursor = parent.children[idx];
    }
    return { parent, node: cursor, index: idxPath[idxPath.length - 1] };
}

function buildChildOrder(tree: any): Map<string, string[]> {
    const map = new Map<string, string[]>();
    const visit = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node.children)) {
            const names = node.children
                .map((c: any) => (c && typeof c === 'object' ? c.name : null))
                .filter((n: any) => typeof n === 'string') as string[];
            if (typeof node.name === 'string') {
                map.set(node.name, names);
            }
            node.children.forEach((c: any) => visit(c));
        }
    };
    visit(tree);
    return map;
}

const sanitizeFilename = (name: string): string => name.replace(/[<>:"/\\|?*\u0000]/g, '_');

const writeDroppedFile = async (name: string, data: Buffer): Promise<string> => {
    await ensureDropDir();
    const cleanName = sanitizeFilename(name) || 'dropped-file';
    const dropPath = path.join(DROP_TEMP_DIR, cleanName);
    // Overwrite any previous temp file with the same name
    await fs.promises.writeFile(dropPath, data);
    return dropPath;
};

type FallbackChoice = 'once' | 'default';

async function notifyNoNativeR(): Promise<void> {
    const message = i18n.t('messages.native.notfound');
    await dialog.showMessageBox(mainWindow ?? undefined, {
        type: 'warning',
        buttons: ['OK'],
        defaultId: 0,
        cancelId: 0,
        message,
        normalizeAccessKeys: true,
    });
}

async function promptNativePackageFallback(
    missing: string[], errorMessage?: string
): Promise<FallbackChoice> {
    const packages = missing.length ? missing.join(', ') : i18n.t('messages.native.unknownPackages');
    const message = i18n.t('messages.native.missing', { packages });
    const detailParts = [i18n.t('messages.native.useWebR')];
    // Only show a raw error message if we don't have a specific missing list
    if ((!missing || missing.length === 0) && errorMessage) detailParts.push(errorMessage);
    const res = await dialog.showMessageBox(mainWindow ?? undefined, {
        type: 'warning',
        buttons: [i18n.t('messages.native.webr_once'), i18n.t('messages.native.webr_default')],
        defaultId: 0,
        cancelId: 0,
        message,
        detail: detailParts.join('\n\n'),
        normalizeAccessKeys: true,
    });
    return res.response === 1 ? 'default' : 'once';
}

async function ensureNativeRInitialized(showCover = false): Promise<NativeInitResult> {
    if (nativeRInitialized) {
        return 'ready';
    }

    if (!nativeRscriptPath) {
        if (showCover) {
            try { mainWindow?.webContents.send('addCover', i18n.t('messages.app.locatingR')); } catch { /* noop */ }
        }
        try {
            nativeRscriptPath = await findNativeRscript();
        } catch { /* noop */ }
    }

    if (!nativeRscriptPath) {
        await notifyNoNativeR();
        return 'fallback';
    }

    try {
        if (showCover) {
            try { mainWindow?.webContents.send('addCover', i18n.t('messages.app.initializing')); } catch { /* noop */ }
        }
        const nativeRLibraryDir = app.isPackaged
            ? resolveBundledRDir({ fromDir: __dirname, allowAsar: false })
            : path.join(__dirname, '../src/library/R');
        await nativeRWorker.start(nativeRscriptPath, '', nativeRLibraryDir);
        nativeRInitialized = true;
        return 'ready';
    } catch (error) {
        nativeRInitialized = false;
        nativeRWorker.stop();
        const missing = error instanceof NativeWorkerInitError ? error.missingPackages : [];
        // Show a localized generic message when there is no concrete missing list
        const localized = (!missing || missing.length === 0) ? i18n.t('messages.native.initfailed') : undefined;
        const choice = await promptNativePackageFallback(missing, localized);
        if (choice === 'default') {
            try { settings.set('backendMode', 'webr'); } catch { /* noop */ }
        }
        return 'fallback';
    }
}

// function to write the json to an external file for diagnostics
const writeDiagnosticFile = async (label: string, text: string): Promise<string> => {
    await ensureDropDir();
    const timestamp = Date.now();
    const cleanLabel = sanitizeFilename(label) || `native-output-${timestamp}`;
    const dumpPath = path.join(DROP_TEMP_DIR, `${timestamp}-${cleanLabel}.json`);
    await fs.promises.writeFile(dumpPath, text, 'utf8');
    // console.log('[Main] saved native R output to', dumpPath);
    return dumpPath;
};

// Persist the currently loaded codebook for inspection
async function dumpLoadedCodebook(label = 'loaded-codebook'): Promise<string | null> {
    if (!loadedCodebook) return null;
    try {
        const json = JSON.stringify(loadedCodebook, null, 2);
        const p = await writeDiagnosticFile(label, json);
        mainWindow.webContents.send('consolog', '[Main] dumped loaded codebook to: ' + p);
        return p;
    } catch (err) {
        try { console.error('[Main] failed to dump loaded codebook', err); } catch { /* noop */ }
        return null;
    }
}

async function loadCodebookFile(hostFilePath: string) {
    if (!isSupportedCodebookFile(hostFilePath)) {
        dialog.showErrorBox(
            i18n.t('messages.load.failed'),
            i18n.t('messages.load.unsupported')
        );
        return;
    }

    // Send message to renderer to start loader (include filename)
    if (mainWindow && !mainWindow.isDestroyed()) {
        try {
            const fname = path.basename(hostFilePath || '');
            const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
            mainWindow.webContents.send('addCover', msg);
        } catch {
            mainWindow.webContents.send('addCover', i18n.t('page.main.loader'));
        }
    }

    try {
        const backendMode = settings.get('backendMode');
        let nativeInitResult = '';
        if (backendMode === 'native') {
            nativeInitResult = await ensureNativeRInitialized();
        }

        // No refusal branch anymore; fallback happens automatically after notice

        if (nativeInitResult === 'ready' && Boolean(nativeRscriptPath)) { // using system R
            try {
                console.log('[Main] loading codebook via native R', hostFilePath);

                await nativeRWorker.evalRVoid(
                    `codeBook <- getCodebook("${utils.escapeForR(hostFilePath)}", ignore = "dataDscr", dataset = TRUE)`
                );

                const response = await nativeRWorker.evalRString('normalize_codebook(codeBook)');

                // Optional diagnostics: dump returned JSON for debugging in development mode
                // try {
                //     if (development) await writeDiagnosticFile('native-codebook', response);
                // } catch { /* noop */ }

                loadedCodebook = JSON.parse(response) as JsonValue;
                monolang = detectMonolangFromCodebook(loadedCodebook);
                broadcastMonolang();

                // console.log('[Main] native codebook loaded, tree root', (loadedCodebook as any)?.name);

            } catch (error: any) {
                console.error('[Main] native codebook load failed', error);
                nativeRscriptPath = null;
                nativeRInitialized = false;
                nativeRWorker.stop();

                // Fall back to WebR without surfacing low-level error details
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('addCover', i18n.t('messages.app.initializing.webr'));
                }

                await ensureWebRInitialized();
                const webR = getWebR();
                console.log('[Main] loading codebook via WebR fallback', hostFilePath);

                const dirname = path.dirname(hostFilePath);
                const filename = path.basename(hostFilePath);

                await mount({ what: dirname, where: '/hostfile' });
                const rPath = `/hostfile/${filename}`;

                await webR.evalRVoid(
                    `codeBook <- getCodebook("${utils.escapeForR(rPath)}", ignore = "dataDscr", dataset = TRUE)`
                );

                const response = await webR.evalRString('normalize_codebook(codeBook)');

                // try {
                //     if (development) await writeDiagnosticFile('webr-codebook', response);
                // } catch { /* noop */ }

                loadedCodebook = JSON.parse(response) as JsonValue;
                monolang = detectMonolangFromCodebook(loadedCodebook);
                broadcastMonolang();
            }
        } else { // using WebR
            if (backendMode === 'native') {
                console.log('[Main] native backend requested but unavailable, using WebR instead', hostFilePath);
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('addCover', i18n.t('messages.app.initializing.webr'));
                }
            }

            await ensureWebRInitialized();
            const webR = getWebR();
            console.log('[Main] loading codebook via WebR', hostFilePath);

            const dirname = path.dirname(hostFilePath);
            const filename = path.basename(hostFilePath);

            console.log('[Main] mounting host directory', dirname);

            // Mount the host directory so WebR can access the file
            await mount({ what: dirname, where: '/hostfile' });

            const rPath = `/hostfile/${filename}`;
            await webR.evalRVoid(
                `codeBook <- getCodebook("${utils.escapeForR(rPath)}", ignore = "dataDscr", dataset = TRUE)`
            );

            const response = await webR.evalRString('normalize_codebook(codeBook)');

            // try {
            //     if (development) await writeDiagnosticFile('webr-codebook', response);
            // } catch { /* noop */ }

            loadedCodebook = JSON.parse(response) as JsonValue;
            monolang = detectMonolangFromCodebook(loadedCodebook);
            broadcastMonolang();
        }

        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('xmlcodebook', loadedCodebook);
        }

    } finally {
        // Send message to renderer to clear loader
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('removeCover');
        }
    }
}


async function mount(obj: MountArgs) {
    const webR = getWebR();
    try {
        await webR.FS.unmount(obj.where);
    } catch (error) {
        // mainWindow.webContents.send('consolog', obj.where + " directory is not mounted yet.");
        try {
            await webR.FS.mkdir(obj.where);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            dialog.showErrorBox("Failed to make " + obj.where, errorMessage);
            throw error;
        }
    }

    try {
        await webR.FS.mount(
            "NODEFS",
            { root: obj.what },
            obj.where
        );
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        dialog.showErrorBox("Failed to mount " + obj.what + " to " + obj.where, errorMessage);
        throw error;
    }
}

async function initWebR() {
    try {
        const webR = getWebR();
        if (development) console.log('[Main] WebR init start');
        await webR.init();
        if (development) console.log('[Main] WebR core initialized');

        const appRDir = app.isPackaged
            ? resolveBundledRDir({ fromDir: __dirname, allowAsar: false })
            : path.join(__dirname, '../src/library/R');

        // mount a virtual filesystem containing contributed R packages
        const buffer = Buffer.from(ungzip(fs.readFileSync(
            path.join(appRDir, 'library.data.gz')
        )));
        const data = new Blob([buffer]);

        const metadata = JSON.parse(
            fs.readFileSync(
                path.join(appRDir, 'library.js.metadata'),
                'utf-8'
            )
        );

        const options = {
            packages: [{
                blob: data,
                metadata: metadata,
            }]
        };

        await webR.FS.mkdir('/my-library');
        await webR.FS.mount(
            "WORKERFS",
            options,
            '/my-library'
        );

        await mount({ what: appRDir, where: '/app' });
        await webR.evalRVoid('source("/app/utils.R")');

        await webR.evalRVoid(`.libPaths(c(.libPaths(), "/my-library"))`);
        await webR.evalRVoid(`library(DDIwR)`);
        if (development) console.log('[Main] WebR library ready');

        // Source local R helper(s) after R initializes
        try {
            const bundle = await (getOrBuildDDITree(async () => {
                const combined = await webR.evalRString('ddi_tree_elements()');
                return JSON.parse(combined) as DDIBundle;
            })) as DDIBundle;

            dditree = bundle.tree;
            ddielements = bundle.elements;
            ddiglobalAttributes = (bundle as any).global_attributes ?? null;
            rebuildElementIndex();
            broadcastDDIElements();
            broadcastDDIGlobalAttributes();
        } catch (e) {
            // Non-fatal in case the source file is missing in some environments
        }

        finalizeBoot();
    } catch (error) {
        throw error;
    }
}

function broadcastDDIElements() {
    if (!ddielements) return;
    try {
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) win.webContents.send('ddi-elements', ddielements);
        });
    } catch { /* noop */ }
}

function broadcastDDIGlobalAttributes() {
    if (!ddiglobalAttributes) return;
    try {
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) win.webContents.send('ddi-global-attributes', ddiglobalAttributes);
        });
    } catch { /* noop */ }
}

function rebuildElementIndex() {
    if (!ddielements) return;
    try {
        ddielementIndex = buildElementIndex(dditree, ddielements);
        ddiChildOrder = buildChildOrder(dditree);
    } catch (error) {
        ddielementIndex = null;
        ddiChildOrder = new Map();
        try { console.error('[Main] failed to build DDI element index', error); } catch { /* noop */ }
    }
}

function searchDDIElements(query: string, opts?: SearchOptions) {
    if (!ddielementIndex) rebuildElementIndex();
    if (!ddielementIndex) return [];
    try {
        return ddielementIndex.search(query, opts);
    } catch {
        return [];
    }
}

function getDDIElement(name: string): ElementIndexEntry | null {
    if (!ddielementIndex) rebuildElementIndex();
    if (!ddielementIndex) return null;
    return ddielementIndex.byName.get(name) ?? null;
}

function finalizeBoot() {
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

async function ensureWebRInitialized() {
    if (webRInitialized) return;
    if (!webRInitPromise) {
        // console.log('[Main] initializing WebR (fallback)');
        webRInitPromise = initWebR().then(() => {
            webRInitialized = true;
        }).catch((error) => {
            webRInitPromise = null;
            throw error;
        });
    }
    return webRInitPromise;
}

async function initializeRBackend() {
    const backendMode = settings.get('backendMode');
    const nativeInitResult = backendMode === 'native' ? await ensureNativeRInitialized(true) : 'fallback';
    if (nativeInitResult === 'refused') return;

    if (nativeInitResult === 'ready' && nativeRscriptPath) {
        try {
            const combined = await nativeRWorker.evalRString('ddi_tree_elements()');
            const bundle = JSON.parse(combined) as DDIBundle;
            // // Use the shared DDI cache for native R as well
            // const bundle = await (getOrBuildDDITree(async () => {
            //     const combined = await nativeRWorker.evalRString('ddi_tree_elements()');
            //     return JSON.parse(combined) as DDIBundle;
            // })) as DDIBundle;
            dditree = bundle.tree;
            ddielements = bundle.elements;
            ddiglobalAttributes = (bundle as any).global_attributes ?? null;
            rebuildElementIndex();
            broadcastDDIElements();
            broadcastDDIGlobalAttributes();
            finalizeBoot();
            return;
        } catch (error) {
            nativeRscriptPath = null;
            nativeRInitialized = false;
            nativeRWorker.stop();
        }
    }

    if (backendMode === 'native' && nativeInitResult === 'fallback') {
        console.log('[Main] native R backend unavailable, falling back to WebR');
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('addCover', i18n.t('messages.app.initializing.webr'));
        }
    }

    await ensureWebRInitialized();
}

function startBackendInit() {
    if (backendInitStarted) return;
    backendInitStarted = true;
    initializeRBackend().catch((error) => {
        const errorMessage = error instanceof Error ? error.message : String(error);
        dialog.showErrorBox("Failed to initialize system R", errorMessage);
    });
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
    mainWindowShown = true;
    if (development) setTimeout(() => { try { mainWindow.focus(); } catch { /* noop */ } }, 0);

    mainWindow.loadFile(path.join(__dirname, '../src/pages/main.html'));

    const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
    Menu.setApplicationMenu(mainMenu);

    // Ensure renderer picks up current language on first load
    try {
        mainWindow.webContents.on('dom-ready', () => {
            try {
                uiReady = true;
                mainWindow.webContents.send('i18nLanguageChanged', i18n.getLocale());
                // Always show the startup cover once the DOM is ready to avoid a white flash.
                try {
                    const bm = settings.get('backendMode');
                    const useWebR = (bm === 'webr');
                    let key = useWebR ? 'messages.app.initializing.webr' : 'messages.app.initializing';
                    if (!useWebR && !nativeRscriptPath) key = 'messages.app.locatingR';
                    mainWindow.webContents.send('addCover', i18n.t(key));
                    startBackendInit();
                    if (pendingBootComplete || !booting) {
                        pendingBootComplete = false;
                        setTimeout(() => {
                            try { mainWindow.webContents.send('removeCover'); } catch { /* noop */ }
                        }, 200);
                    }
                } catch { /* noop */ }
            } catch { /* noop */ }
        });
    } catch { /* noop */ }

    if (development) {
        mainWindow.webContents.openDevTools();
    }

    windowid.mainWindow = mainWindow.id;
}

function createPickerWindow() {
        if (pickerWindow && !pickerWindow.isDestroyed()) {
            try {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('addCover');
                }
            } catch { /* noop */ }
            if (pendingPickerOptions) {
                try { pickerWindow.webContents.send('pickerOptions', pendingPickerOptions); } catch { /* noop */ }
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
        try {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('removeCover');
            }
        } catch { /* noop */ }
        pickerWindow = null;
    });

    try {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('addCover');
        }
    } catch { /* noop */ }

    pickerWindow.loadFile(path.join(__dirname, '../src/pages/picker.html'));
    pickerWindow.webContents.once('did-finish-load', () => {
        try {
            // Ensure picker starts in the same language as the main window
            pickerWindow?.webContents.send('i18nLanguageChanged', i18n.getLocale());
        } catch { /* noop */ }
        if (pendingPickerOptions) {
            try { pickerWindow?.webContents.send('pickerOptions', pendingPickerOptions); } catch { /* noop */ }
            pendingPickerOptions = null;
        }

        // After content is ready, focus the picker window
        try {
            setTimeout(() => {
                try {
                    if (pickerWindow && !pickerWindow.isDestroyed()) {
                        pickerWindow.focus();
                    }
                } catch { /* noop */ }
            }, 200);
        } catch { /* noop */ }
    });

    if (development) {
        pickerWindow.webContents.openDevTools({ mode: 'detach' });
        // Ensure focus returns to the picker after DevTools opens
        try {
            setTimeout(() => {
                try {
                    if (pickerWindow && !pickerWindow.isDestroyed()) {
                        pickerWindow.focus();
                    }
                } catch { /* noop */ }
            }, 400);
        } catch { /* noop */ }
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
        try {
            aboutWindow?.webContents.send('i18nLanguageChanged', i18n.getLocale());
        } catch { /* noop */ }
    });
}

function setupIPC() {
    ipcMain.on('send-to', (_event, window, channel, ...args) => {
        if (window === 'main') {
            if (channel === 'setLanguage') {
                const lang = (args[0] || 'en') as string;
                i18n.setLocale(lang);

                try { settings.set('language', lang); } catch { /* noop */ }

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
                    loadCodebookFile(filePath).catch((e: unknown) => {
                        dialog.showErrorBox(
                            i18n.t('messages.load.failed'),
                            String((e && (e as Error).message) ? (e as Error).message : e)
                        );
                    });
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
                void promptLoadCodebook();
                return;
            }
            if (channel === 'updateCodebook') {
                const payload = args[0];
                if (payload && typeof payload === 'object') {
                    const nextCodebook = payload as JsonValue;
                    const prevMonolang = monolang;
                    const nextMonolang = detectMonolangFromCodebook(nextCodebook);

                    // If we are switching from multi-language to monolingual and there are
                    // xml:lang attributes on children, warn the user before stripping them.
                    if (!prevMonolang && nextMonolang && hasChildXmlLang(nextCodebook)) {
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
                                    mainWindow.webContents.send('xmlcodebook', { book: loadedCodebook });
                                }
                            } catch { /* noop */ }
                            return;
                        }
                        // User accepted – strip child xml:lang attributes
                        stripChildXmlLang(nextCodebook);
                    }

                    loadedCodebook = nextCodebook;
                    monolang = detectMonolangFromCodebook(loadedCodebook);
                    broadcastMonolang();
                    // Push the normalized codebook back to the renderer so local state matches.
                    // Wrap in { book } so the renderer can treat this as an incremental update.
                    try {
                        if (mainWindow && !mainWindow.isDestroyed()) {
                            mainWindow.webContents.send('xmlcodebook', { book: loadedCodebook });
                        }
                    } catch { /* noop */ }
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

        const win = BrowserWindow.fromId(windowid[window]);
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send(`message-from-main-${channel}`, ...args);
        }
    });

    // Provide fetch endpoint for late windows to retrieve current loaded codebook
    try {
        ipcMain.handle('get-xmlcodebook', () => loadedCodebook);
        ipcMain.handle('get-monolang', () => monolang);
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
            try { settings.set('fontScale', clamped); } catch { /* noop */ }
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    try { win.webContents.send('fontScaleChanged', clamped); } catch { /* noop */ }
                }
            });
            return clamped;
        });
        ipcMain.handle('get-ddi-elements', () => ddielements);
        ipcMain.handle('get-ddi-tree', () => dditree);
        ipcMain.handle('get-ddi-global-attributes', () => ddiglobalAttributes);
        ipcMain.handle('ddi-search-elements', (_event, query: unknown, opts: unknown) => {
            const q = typeof query === 'string' ? query : '';
            const options = (opts && typeof opts === 'object') ? opts as SearchOptions : undefined;
            return searchDDIElements(q, options);
        });
        ipcMain.handle('ddi-get-element', (_event, name: unknown) => {
            const key = typeof name === 'string' ? name : '';
            if (!key) return null;
            return getDDIElement(key);
        });
        ipcMain.handle('ddi-insert-element', (_event, name: unknown, attrs: unknown, includeValue: unknown, allowExisting: unknown, explicitPath: unknown) => {
            const targetName = typeof name === 'string' ? name : '';
            if (!targetName) return { ok: false, reason: 'invalid-name' };
            if (!loadedCodebook) return { ok: false, reason: 'no-codebook' };
            const entry = getDDIElement(targetName);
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
            let cursor: any = loadedCodebook;
            let existed = false;
            const idxPath: number[] = [];
            // Skip the root if it matches the loaded codebook name
            const startIndex = (path[0] === (loadedCodebook as any)?.name) ? 1 : 0;
            for (let i = startIndex; i < path.length; i++) {
                const nodeName = path[i];
                const nextIsLeaf = i === path.length - 1;
                const { child, index } = findChildWithIndex(cursor, nodeName);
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
                const createdRes = ensureChild(cursor, nodeName, init);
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
                    mainWindow.webContents.send('xmlcodebook', { book: loadedCodebook, expandIdx: idxPath });
                }
                return { ok: true, updated: true, path: idxPath };
            }

            try {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('xmlcodebook', { book: loadedCodebook, expandPath: path, expandIdx: idxPath });
                }
            } catch { /* noop */ }

            return { ok: true, name: targetName, path };
        });
        ipcMain.handle('add-sibling-node', (_event, idxPath: unknown) => {
            if (!loadedCodebook) return { ok: false, reason: 'no-codebook' };
            const pathIdx = Array.isArray(idxPath) ? (idxPath as unknown[]).map((n) => Number(n)).filter((n) => Number.isInteger(n)) : [];
            if (!pathIdx.length) return { ok: false, reason: 'invalid-path' };
            // Find target and parent
            const target = getNodeByIdxPath(loadedCodebook, pathIdx);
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
                    mainWindow.webContents.send('xmlcodebook', { book: loadedCodebook, expandIdx: newIdxPath });
                }
            } catch { /* noop */ }
            return { ok: true, path: newIdxPath };
        });
        ipcMain.handle('get-variable-names', async () => {
            try {
                const backendMode = settings.get('backendMode');
                if (backendMode === 'native') {
                    const init = await ensureNativeRInitialized();
                    if (init === 'ready') {
                        const payload = await nativeRWorker.evalRString('variable_names()');
                        const arr = JSON.parse(payload) as unknown;
                        return Array.isArray(arr) ? (arr as string[]) : [];
                    }
                }
                await ensureWebRInitialized();
                const webR = getWebR();
                const payloadWB = await webR.evalRString('variable_names()');
                const arrWB = JSON.parse(payloadWB) as unknown;
                return Array.isArray(arrWB) ? (arrWB as string[]) : [];
            } catch {
                return [] as string[];
            }
        });
        ipcMain.handle('get-variable-metadata', async () => {
            try {
                const backendMode = settings.get('backendMode');
                const command = 'list_variables()';
                if (backendMode === 'native') {
                    const init = await ensureNativeRInitialized();
                    if (init === 'ready') {
                        const payload = await nativeRWorker.evalRString(command);
                        const parsed = utils.parseJSON(payload);
                        // mainWindow.webContents.send('consolog', parsed);
                        if (Array.isArray(parsed)) return parsed;
                    }
                }
                await ensureWebRInitialized();
                const webR = getWebR();
                const payloadWB = await webR.evalRString(command);
                const parsedWB = utils.parseJSON(payloadWB);
                if (Array.isArray(parsedWB)) return parsedWB;
                return [] as unknown[];
            } catch {
                return [] as unknown[];
            }
        });
        ipcMain.handle('describe-variable', async (_event, variableName: string, weightVariableName?: string) => {
            const name = typeof variableName === 'string' ? variableName : '';
            if (!name) return null;

            const wt = weightVariableName ? ('"' + utils.escapeForR(weightVariableName) + '"') : 'NULL';
            const command = `describe_variable("${utils.escapeForR(name)}", wt = ${wt})`;
            // console.log(command);

            try {
                const backendMode = settings.get('backendMode');
                if (backendMode === 'native') {
                    const init = await ensureNativeRInitialized();
                    if (init === 'ready') {
                        const payload = await nativeRWorker.evalRString(command);
                        const parsed = utils.parseJSON(payload);
                        if (parsed) return parsed;
                    }
                }
                await ensureWebRInitialized();
                const webR = getWebR();
                const payloadWB = await webR.evalRString(command);
                return utils.parseJSON(payloadWB);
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
            } catch { /* noop */ }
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
                try { settings.set('dsSplit', { topLeft, top }); } catch { /* noop */ }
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
            } catch { /* noop */ }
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
                try { settings.set('metaSplit', { top, left }); } catch { /* noop */ }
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
            } catch { /* noop */ }
            return { left };
        });
        ipcMain.on('set-doc-split', (_event, leftFrac: unknown) => {
            let left = Number(leftFrac);
            if (Number.isFinite(left) && left > 0 && left < 1) {
                const round3 = (v: number) => Math.round(v * 1000) / 1000;
                left = round3(left);
                try { settings.set('docSplit', { left }); } catch { /* noop */ }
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
                const cleanName = sanitizeFilename(name) || 'dropped-file';
                console.log("[Main] handling dropped file", cleanName);
                const msg = `${i18n.t('page.main.loader')} ${cleanName}`;
                mainWindow?.webContents.send('addCover', msg);
            } catch { /* noop */ }
            const filePath = await writeDroppedFile(name, payload);
            try {
                await loadCodebookFile(filePath);
                // await dumpLoadedCodebook();
            } finally {
                // Cleanup temp file immediately after reading
                try { await fs.promises.unlink(filePath); } catch { /* noop */ }
                try { mainWindow?.webContents.send('removeCover'); } catch { /* noop */ }
            }
            return filePath;
        });
    } catch { /* noop: handler may already be registered in some hot-reload flows */ }
}

async function promptLoadCodebook(): Promise<void> {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: i18n.t('menu.file.loadtitle'),
        filters: [
            {
                name: i18n.t('menu.file.loadfilter'),
                extensions: SUPPORTED_CODEBOOK_EXTENSIONS,
            },
        ],
        properties: ['openFile']
    });
    if (canceled || !filePaths || filePaths.length === 0) return;
    try {
        const filePath = filePaths[0];
        await loadCodebookFile(filePath);
    } catch (e: any) {
        dialog.showErrorBox(
            i18n.t('messages.load.failed'),
            String((e && e.message) ? e.message : e)
        );
    }
}

function buildMainMenuTemplate(): MenuItemConstructorOptions[] {
    const fileSubmenu: MenuItemConstructorOptions[] = [
        { // New document (reset)
            label: i18n.t('menu.file.new'),
            accelerator: 'CommandOrControl+N',
            click: async () => {
                try {
                    // Clear current loaded codebook and notify renderers to reset UI
                    loadedCodebook = null;
                    BrowserWindow.getAllWindows().forEach((win) => {
                        if (!win.isDestroyed()) win.webContents.send('newDocument');
                    });
                } catch { /* noop */ }
            }
        },
        { // Load
            label: i18n.t('menu.file.load'),
            accelerator: 'CommandOrControl+L',
            click: async () => { await promptLoadCodebook(); }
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
            try { settings.set('language', lang); } catch { /* noop */ }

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
        try { settings.set('treeLabelMode', mode); } catch { /* noop */ }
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

    const currentBackendMode = settings.get('backendMode');
    const setBackend = (mode: BackendMode) => {
        try { settings.set('backendMode', mode); } catch { /* noop */ }
        const mainMenu = Menu.buildFromTemplate(buildMainMenuTemplate());
        Menu.setApplicationMenu(mainMenu);
        if (mode === 'webr') {
            try { mainWindow?.webContents.send('addCover', i18n.t('messages.app.initializing.webr')); } catch { /* noop */ }
            ensureWebRInitialized()
                .catch(() => { /* ignore; UI will surface on next action if needed */ })
                .finally(() => { try { mainWindow?.webContents.send('removeCover'); } catch { /* noop */ } });
        } else if (mode === 'native') {
            ensureNativeRInitialized(true)
                .catch(() => { /* ignore; UI will surface on next action if needed */ })
                .finally(() => { try { mainWindow?.webContents.send('removeCover'); } catch { /* noop */ } });
        }
    };

    const backendSubmenu: MenuItemConstructorOptions[] = [
        {
            label: i18n.t('settings.backend.native'),
            type: 'radio',
            checked: currentBackendMode === 'native',
            click: () => setBackend('native')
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

async function findNativeRscript(): Promise<string | null> {
    const exe = Windows_OS ? 'Rscript.exe' : 'Rscript';

    const envCandidates: string[] = [];
    const envRscript = (process.env.RSCRIPT_PATH || process.env.RSCRIPT || '').trim();
    if (envRscript) envCandidates.push(envRscript);
    const envRHome = (process.env.R_HOME || '').trim();
    if (envRHome) envCandidates.push(path.join(envRHome, 'bin', exe));

    for (const candidate of envCandidates) {
        if (candidate && fs.existsSync(candidate)) return candidate;
    }

    const finder = Windows_OS ? 'where' : 'which';
    const fromPath = await new Promise<string | null>((resolve) => {
        execFile(finder, ['Rscript'], (error, stdout) => {
            if (error || !stdout) {
                resolve(null);
                return;
            }
            const lines = stdout.toString().split(/\r?\n/);
            const candidate = (lines[0] || '').trim();
            resolve(candidate || null);
        });
    });
    if (fromPath) return fromPath;

    if (Windows_OS) {
        const windowsDirs = [
            process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'R') : '',
            process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'] as string, 'R') : '',
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'R') : '',
        ].filter(Boolean) as string[];
        for (const baseDir of windowsDirs) {
            try {
                const entries = fs.readdirSync(baseDir, { withFileTypes: true });
                const versions = entries
                    .filter((entry) => entry.isDirectory() && /^R-/i.test(entry.name))
                    .map((entry) => entry.name)
                    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                for (const name of versions) {
                    const candidate = path.join(baseDir, name, 'bin', exe);
                    if (fs.existsSync(candidate)) return candidate;
                }
            } catch {
                // ignore missing or inaccessible base dirs
            }
        }
        return null;
    }

    const unixCandidates = process.platform === 'darwin'
        ? [
            '/opt/homebrew/bin/Rscript',
            '/usr/local/bin/Rscript',
            '/Library/Frameworks/R.framework/Resources/bin/Rscript',
            '/Applications/R.app/Contents/Resources/bin/Rscript',
        ]
        : [
            '/usr/bin/Rscript',
            '/usr/local/bin/Rscript',
            '/opt/local/bin/Rscript',
            '/snap/bin/Rscript',
        ];

    for (const candidate of unixCandidates) {
        if (fs.existsSync(candidate)) return candidate;
    }

    return null;
}

// Persist and restore window size
function readWindowBounds(): { width: number; height: number } | null {
    try {
        const v = settings.get('windowBounds') as any;
        const w = Number(v?.width) || 0;
        const h = Number(v?.height) || 0;
        if (w > 400 && h > 300) return { width: w, height: h };
    } catch { /* noop */ }
    return null;
}

function saveWindowBounds(win: BrowserWindow) {
    try {
        const { width, height } = win.getBounds();
        settings.set('windowBounds', { width, height });
    } catch { /* noop */ }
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
        } catch { /* noop */ }

        i18n.init(lang, __dirname);

    } catch {
        i18n.init('en', __dirname);
    }

    const saved = readWindowBounds();
    createMainWindow();
    if (saved) {
        try { mainWindow.setSize(saved.width, saved.height); } catch { /* noop */ }
    }
    try {
        mainWindow.on('resize', () => saveWindowBounds(mainWindow));
    } catch { /* noop */ }
    setupIPC();

    // Ensure a default label mode exists
    try {
        const v = settings.get('treeLabelMode');
        if (v !== 'name' && v !== 'title' && v !== 'both') settings.set('treeLabelMode', 'both');
    } catch { /* noop */ }
    try {
        const backend = settings.get('backendMode');
        if (backend !== 'native' && backend !== 'webr') settings.set('backendMode', 'native');
    } catch { /* noop */ }
});

app.on('window-all-closed', () => {
    app.quit();
});
