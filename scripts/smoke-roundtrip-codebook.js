#!/usr/bin/env electron
/** Loads, edits, saves, and reloads a codebook to verify renderer round-trip behavior. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { registerSmokeRendererIpc } = require('./smoke-renderer-ipc');

const rootDir = path.resolve(__dirname, '..');
const testFile = process.argv[2] || '/Users/dusadrian/_ESS9RO_v2.xml';

const fail = function(message, error) {
    console.error(`[smoke-roundtrip-codebook] ${message}`);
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
        dropTempDir: path.join(app.getPath('temp'), 'metadata-publisher-smoke-drops')
    });

    const backend = getBackend();
    console.log('[smoke-roundtrip-codebook] Loading source...');
    await actions.loadCodebookFile(testFile);

    console.log('[smoke-roundtrip-codebook] Listing variables...');
    const names = await cdbact.listVariableNames(backend);
    if (!Array.isArray(names) || names.length === 0) {
        throw new Error('No variables were returned from the backend.');
    }

    const firstName = String(names[0]);
    const smokeLabel = `Smoke roundtrip ${Date.now()}`;
    console.log(`[smoke-roundtrip-codebook] Editing ${firstName}...`);
    await cdbact.updateVariableMeta(backend, firstName, { label: smokeLabel });

    const outDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'metadata-publisher-roundtrip-'));
    const outPath = path.join(outDir, 'roundtrip.xml');
    console.log(`[smoke-roundtrip-codebook] Writing ${outPath}...`);
    const exported = await cdbact.exportDdiXmlToPath(backend, outPath);

    if (!exported || exported.ok !== true) {
        throw new Error(`Export failed: ${exported && exported.error ? exported.error : 'unknown error'}`);
    }

    console.log('[smoke-roundtrip-codebook] Reloading written XML...');
    await actions.loadCodebookFile(outPath);

    console.log('[smoke-roundtrip-codebook] Listing reloaded variables...');
    const reloadedNames = await cdbact.listVariableNames(backend);
    if (!Array.isArray(reloadedNames) || reloadedNames.length !== names.length) {
        throw new Error(`Reloaded variable count mismatch: ${reloadedNames && reloadedNames.length}`);
    }

    console.log('[smoke-roundtrip-codebook] Reading reloaded metadata...');
    const reloadedBatch = await cdbact.getVariableMetadataBatch(backend, [firstName]);
    if (!Array.isArray(reloadedBatch) || reloadedBatch.length === 0) {
        throw new Error('Reloaded XML did not return metadata for the edited variable.');
    }

    await wait(500);

    console.log(`[smoke-roundtrip-codebook] Loaded ${path.basename(testFile)}.`);
    console.log(`[smoke-roundtrip-codebook] Edited variable: ${firstName}.`);
    console.log(`[smoke-roundtrip-codebook] Wrote: ${outPath}.`);
    console.log(`[smoke-roundtrip-codebook] Reloaded variables: ${reloadedNames.length}.`);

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
