#!/usr/bin/env electron
/** Loads a real codebook through the renderer and verifies its initial visible state. */

const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { registerSmokeRendererIpc } = require('./smoke-renderer-ipc');

const rootDir = path.resolve(__dirname, '..');
const testFile = process.argv[2] || '/Users/dusadrian/_ESS9RO_v2.xml';

const fail = function(message, error) {
    console.error(`[smoke-load-codebook] ${message}`);
    if (error) {
        console.error(error instanceof Error ? error.stack || error.message : String(error));
    }
    process.exitCode = 1;
};

const wait = function(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
};

const main = async function() {
    process.env.NODE_ENV = process.env.NODE_ENV || 'development';

    await app.whenReady();

    const { i18n } = require('../dist/i18n');
    const cdb = require('../dist/modules/metadata/codebook');
    const cdbact = require('../dist/modules/metadata/codebookActions');
    const { getBackend } = require('../dist/modules/backend');

    i18n.init('en', path.join(rootDir, 'dist'));
    registerSmokeRendererIpc(ipcMain);

    const win = new BrowserWindow({
        width: 1200,
        height: 850,
        show: true,
        webPreferences: {
            preload: path.join(rootDir, 'dist/preload/preloadMain.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });

    await win.loadFile(path.join(rootDir, 'src/pages/main.html'));

    const actions = cdbact.createCodebookActions({
        getMainWindow: () => win,
        confirmDiscardUnsavedChanges: async () => true,
        dropTempDir: path.join(app.getPath('temp'), 'metadata-publisher-smoke-drops')
    });

    await actions.loadCodebookFile(testFile);

    const loaded = cdb.getLoadedCodebook();
    if (!loaded || typeof loaded !== 'object') {
        throw new Error('No codebook was loaded.');
    }

    const sourcePath = cdb.getLoadedCodebookSourcePath();
    if (sourcePath !== testFile) {
        throw new Error(`Unexpected source path: ${sourcePath || '(empty)'}`);
    }

    const backend = getBackend();
    const names = await cdbact.listVariableNames(backend);
    if (!Array.isArray(names) || names.length === 0) {
        throw new Error('No variables were returned from the backend.');
    }

    const firstBatch = await cdbact.getVariableMetadataBatch(backend, names.slice(0, 5));
    if (!Array.isArray(firstBatch) || firstBatch.length === 0) {
        throw new Error('No variable metadata was returned from the backend.');
    }

    await wait(500);

    console.log(`[smoke-load-codebook] Loaded ${path.basename(testFile)}.`);
    console.log(`[smoke-load-codebook] Variables: ${names.length}.`);
    console.log(`[smoke-load-codebook] First variable: ${names[0]}.`);

    try {
        win.close();
    }
    catch {}

    try {
        backend.shutdown?.();
    }
    catch {}
};

main()
    .catch((error) => {
        fail('Smoke test failed.', error);
    })
    .finally(() => {
        setTimeout(() => {
            app.exit(process.exitCode || 0);
        }, 100);
    });
