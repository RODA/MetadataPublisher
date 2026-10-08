#!/usr/bin/env electron
/** Loads a SAV dataset and verifies renderer metadata and statistics integration. */

const os = require('os');
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain } = require('electron');
const { registerSmokeRendererIpc } = require('./smoke-renderer-ipc');

const rootDir = path.resolve(__dirname, '..');
const testFile = process.argv[2] || '/Users/dusadrian/_ESS9RO.sav';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanupPaths = new Set();

const waitFor = async (win, expression, description, timeoutMs = 20000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const value = await win.webContents.executeJavaScript(expression, true);
        if (value) return value;
        await wait(100);
    }
    throw new Error(`Timed out waiting for ${description}.`);
};

const main = async () => {
    process.env.NODE_ENV = process.env.NODE_ENV || 'development';
    await app.whenReady();

    const { i18n } = require('../dist/i18n');
    const cdbact = require('../dist/modules/metadata/codebookActions');
    const cdb = require('../dist/modules/metadata/codebook');
    const { getBackend } = require('../dist/modules/backend');
    const {
        fetchVarFragmentsFromBackendBatch,
        readVarMetaFromFragment,
        readVarXmlFragmentFast,
    } = require('../dist/host/electron/variableFragmentAccess');
    const { registerVariableMetadataIpc } = require('../dist/host/electron/variableMetadataIpc');
    const { registerVariableFragmentReadIpc } = require('../dist/host/electron/variableFragmentReadIpc');

    i18n.init('en', path.join(rootDir, 'dist'));
    registerSmokeRendererIpc(ipcMain, { omitRoutes: ['get-variable-names'] });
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

    const win = new BrowserWindow({
        width: 1400,
        height: 900,
        show: true,
        webPreferences: {
            preload: path.join(rootDir, 'dist/preload/preloadMain.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });

    await win.loadFile(path.join(rootDir, 'src/pages/main.html'));
    await waitFor(win, 'window.metadataPublisherRendererReady === "main"', 'renderer readiness');

    const dropTempDir = path.join(os.tmpdir(), 'metadata-publisher-sav-smoke-drops');
    await fs.promises.mkdir(dropTempDir, { recursive: true });
    const droppedTestFile = path.join(dropTempDir, `smoke-${Date.now()}-${path.basename(testFile)}`);
    await fs.promises.copyFile(testFile, droppedTestFile);
    cleanupPaths.add(droppedTestFile);
    const actions = cdbact.createCodebookActions({
        getMainWindow: () => win,
        confirmDiscardUnsavedChanges: async () => true,
        dropTempDir,
    });
    const loadResult = await actions.loadCodebookFile(droppedTestFile);
    if (!loadResult?.ok) throw new Error(`Dropped SAV load failed: ${loadResult?.error || loadResult?.reason || 'unknown error'}`);
    await fs.promises.unlink(droppedTestFile);
    cleanupPaths.delete(droppedTestFile);
    const stableSourcePath = cdb.getLoadedCodebookSourcePath();
    if (!stableSourcePath || path.extname(stableSourcePath).toLowerCase() !== '.sav') {
        throw new Error(`Stable SAV source did not preserve its extension: ${stableSourcePath || '<missing>'}`);
    }
    if (stableSourcePath.startsWith(dropTempDir)) {
        throw new Error(`Stable SAV source still points into the ephemeral drop directory: ${stableSourcePath}`);
    }
    await fs.promises.access(stableSourcePath, fs.constants.R_OK);
    cleanupPaths.add(stableSourcePath);

    const backend = getBackend();
    const { escapeForR } = require('../dist/modules/backend/rUtils');
    const literal = 'România "quote" \\path\n\t$& {label}';
    const reply = await backend.run(`"${escapeForR(literal)}"`, { returnValue: true });
    if (!reply.ok || reply.result !== literal) {
        throw new Error(`Native R command lost literal content: ${JSON.stringify(reply)}`);
    }
    const suppressed = await backend.run('1 + 1', { returnValue: false });
    if (!suppressed.ok || suppressed.result !== null) {
        throw new Error(`Native R return suppression failed: ${JSON.stringify(suppressed)}`);
    }
    const rejected = await backend.run('stop("smoke intentional R error")');
    if (rejected.ok || !rejected.error?.includes('smoke intentional R error')) {
        throw new Error(`Native R failure envelope was lost: ${JSON.stringify(rejected)}`);
    }
    console.log('[smoke-sav-renderer] Literal command content and R failure envelopes passed.');
    const rows = await cdbact.getVariableMetadataBatch(backend, ['B8_trstplc', 'B9_trstplt']);
    const byName = new Map((Array.isArray(rows) ? rows : []).map((row) => [String(row.name || ''), row]));
    for (const name of ['B8_trstplc', 'B9_trstplt']) {
        if (!byName.has(name)) throw new Error(`Backend metadata is missing ${name}.`);
        if (byName.get(name).possible_weight !== false) {
            throw new Error(`Backend incorrectly marked ${name} as a possible weight.`);
        }
    }

    await waitFor(win, 'document.querySelector(".tree-indicator .tree__disclosure") !== null', 'dataset tree');
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.tree-indicator .tree__disclosure')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Variables'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.querySelector(".vars-table__row[data-var-name=\\"B9_trstplt\\"]") !== null', 'B9 row');

    await win.webContents.executeJavaScript(`(() => {
        const body = document.querySelector('.vars-table__body');
        const row = document.querySelector('.vars-table__row[data-var-name="B9_trstplt"]');
        if (body && row) {
            body.scrollTop = Math.max(0, row.offsetTop - body.clientHeight / 2);
            body.dispatchEvent(new Event('scroll', { bubbles: true }));
        }
        return true;
    })()`, true);

    await waitFor(
        win,
        `(() => ['B8_trstplc', 'B9_trstplt'].every((name) => {
            const row = document.querySelector('.vars-table__row[data-var-name="' + name + '"]');
            const checkbox = row?.querySelector('.vars-table__cell--weight .custom-checkbox');
            return row?.dataset.possibleWeightHydrated === 'true' && checkbox?.getAttribute('aria-disabled') === 'true';
        }))()`,
        'B8/B9 renderer weight convergence'
    );

    console.log(`[smoke-sav-renderer] Loaded ${path.basename(testFile)}.`);
    console.log('[smoke-sav-renderer] Ephemeral drop promoted to a durable .sav source.');
    console.log('[smoke-sav-renderer] B8 and B9 both converged to non-weight variables.');
    win.close();
    await wait(1000);
    backend.shutdown?.();
};

main()
    .catch((error) => {
        console.error('[smoke-sav-renderer] Smoke test failed.');
        console.error(error instanceof Error ? error.stack || error.message : String(error));
        process.exitCode = 1;
    })
    .finally(async () => {
        for (const filePath of cleanupPaths) {
            try { await fs.promises.unlink(filePath); } catch {}
        }
        setTimeout(() => app.exit(process.exitCode || 0), 100);
    });
