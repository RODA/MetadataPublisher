#!/usr/bin/env electron
/** Verifies that the scroll position of the documentation tree is preserved when editing data. */

const os = require('os');
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain } = require('electron');
const { registerSmokeRendererIpc } = require('./smoke-renderer-ipc');

const rootDir = path.resolve(__dirname, '..');
const testFile = '/Users/dusadrian/_ESS9RO.sav';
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
        ensureVarFragmentFromBackend,
        fetchVarFragmentsFromBackendBatch,
        readVarMetaFromFragment,
        readVarXmlFragmentFast,
    } = require('../dist/host/electron/variableFragmentAccess');
    const { registerVariableMetadataIpc } = require('../dist/host/electron/variableMetadataIpc');
    const { registerVariableFragmentReadIpc } = require('../dist/host/electron/variableFragmentReadIpc');
    const { registerVariableXmlCommandIpc } = require('../dist/host/electron/variableXmlCommandIpc');
    const { registerVariableUpdateIpc } = require('../dist/host/electron/variableUpdateIpc');
    const { registerDdiLookupIpc } = require('../dist/host/electron/ddiLookupIpc');
    const datasetEditorIpc = require('../dist/host/electron/datasetEditorIpc');

    i18n.init('en', path.join(rootDir, 'dist'));
    registerSmokeRendererIpc(ipcMain, {
        forwardSendTo: true,
        omitRoutes: [
            'get-variable-names',
            'get-ddi-elements',
            'get-ddi-global-attributes',
            'get-ddi-tree',
            'ddi-get-element'
        ]
    });
    
    registerDdiLookupIpc({ ipcMain });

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

    registerVariableXmlCommandIpc({
        ensureVarFragmentFromBackend,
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
    
    // Register dataset editor IPC for cell updates
    datasetEditorIpc.registerDatasetEditorIpc({
        ensureVarFragmentFromBackend,
        getBackend,
        ipcMain,
        getMainWindow: () => win
    });

    // Make sure backend is ready
    await getBackend().ensureReady();

    // Load and set the DDI elements schema
    const bundleResult = await cdbact.loadDDIBundleResult(getBackend());
    if (bundleResult.ok) {
        cdb.setDDIBundle(bundleResult.bundle);
    } else {
        throw new Error(`Failed to load DDI Bundle: ${bundleResult.error}`);
    }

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

    win.webContents.on('console-message', (event, level, message) => {
        console.log('[RENDERER] ' + message);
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
    if (!loadResult?.ok) throw new Error(`Dropped SAV load failed: ${loadResult?.error || 'unknown error'}`);
    await fs.promises.unlink(droppedTestFile);
    cleanupPaths.delete(droppedTestFile);
    const stableSourcePath = cdb.getLoadedCodebookSourcePath();
    cleanupPaths.add(stableSourcePath);

    // 1. Expand dataset in tree and click "Variables"
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.tree-indicator .tree__disclosure')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Variables'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.querySelector(".vars-table__row[data-var-name=\\"A3_netustm\\"]") !== null', 'A2 row');

    // 2. Select variable A3_netustm
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        const row = document.querySelector('.vars-table__row[data-var-name="A3_netustm"]');
        row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.querySelector(".vars-table__row[data-var-name=\\"A3_netustm\\"].is-selected") !== null', 'A2 selection');

    // Wait for the labels table to render, which confirms R has finished stats computation
    await waitFor(win, 'document.querySelector(".ds-labels-table") !== null', 'variable stats loading completed');

    // 3. Select the Documentation bottom tab
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        document.getElementById('btnBottomDoc')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.getElementById("docTreeArea") !== null && document.getElementById("docTreeArea").offsetHeight > 0', 'docTreeArea container visibility');

    // 4. Wait for tree to render fully, then set scroll of docTreeArea to expose sumStat
    await wait(100);
    
    // Log scrollHeight, XML fragment, and innerHTML to see what is happening
    const frag = await readVarXmlFragmentFast('A3_netustm');
    console.log('[smoke-scroll-preservation] XML contains sumStat: ' + (frag?.xml ? frag.xml.includes('sumStat') : false));
    console.log('[smoke-scroll-preservation] XML content length: ' + (frag?.xml ? frag.xml.length : 0));
    const initialScrollHeight = await win.webContents.executeJavaScript(`document.getElementById("docTreeArea")?.scrollHeight`, true);
    const initialHTML = await win.webContents.executeJavaScript(`document.getElementById("docTreeArea")?.innerHTML`, true);
    const renderedPaths = await win.webContents.executeJavaScript(`
        Array.from(document.querySelectorAll("#docTreeArea li")).map(li => li.getAttribute("data-doc-path"))
    `, true);
    console.log('[smoke-scroll-preservation] Rendered paths: ' + (renderedPaths ? renderedPaths.join(', ') : 'none'));
    console.log('[smoke-scroll-preservation] XML: ' + (frag?.xml ? frag.xml.replace(/\s+/g, ' ').slice(0, 1200) : 'null'));
    console.log('[smoke-scroll-preservation] Initial scrollHeight: ' + initialScrollHeight);
    console.log('[smoke-scroll-preservation] Initial HTML length: ' + (initialHTML ? initialHTML.length : 0));
    console.log('[smoke-scroll-preservation] Initial HTML start: ' + (initialHTML ? initialHTML.slice(0, 100) : 'null'));
    
    await waitFor(win, 'document.getElementById("docTreeArea") && document.getElementById("docTreeArea").scrollHeight > 300', 'docTreeArea fully populated');
    await win.webContents.executeJavaScript(`(() => {
        const treeArea = document.getElementById('docTreeArea');
        if (treeArea) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            treeArea.scrollTop = 180; // Scroll down to sumStat
            treeArea.dispatchEvent(new Event('scroll', { bubbles: true }));
            return treeArea.scrollTop;
        }
        return -1;
    })()`, true);

    const checkScrollTopBefore = await win.webContents.executeJavaScript(`(() => {
        return document.getElementById('docTreeArea')?.scrollTop;
    })()`, true);
    console.log('[smoke-scroll-preservation] ScrollTop before: ' + checkScrollTopBefore);

    // 5. Click "Data editor" in the left sidebar tree
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Data editor'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.querySelector(".data-editor-grid") !== null', 'Data editor grid');

    // 6. Double click the second value of variable A3_netustm
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        const headers = Array.from(document.querySelectorAll('.data-editor-grid th.col-header-cell'));
        const cIdx = headers.findIndex(h => h.querySelector('.col-name-label')?.title === 'A3_netustm');
        if (cIdx === -1) return false;
        const tr = document.querySelectorAll('.data-editor-grid tbody tr')[1];
        if (!tr) return false;
        const td = tr.querySelectorAll('td.grid-cell')[cIdx];
        if (!td) return false;
        td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        return true;
    })()`, true);

    // Wait 100ms, change value to 18000 and press Enter
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('.cell-editor-input');
        if (input) {
            input.value = '18000';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, code: 'Enter', bubbles: true }));
            return true;
        }
        return false;
    })()`, true);

    // Wait 300ms for R execution and re-rendering to complete
    await wait(300);

    // 7. Click back to "Variables" in the left sidebar
    await wait(100);
    await win.webContents.executeJavaScript(`(() => {
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Variables'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);

    // Wait for the tab to switch and render
    await waitFor(win, 'document.getElementById("docTreeArea") !== null && document.getElementById("docTreeArea").offsetHeight > 0', 'docTreeArea visibility');
    await wait(100); // Give requestAnimationFrame a tick

    const checkScrollTopAfter = await win.webContents.executeJavaScript(`(() => {
        return document.getElementById('docTreeArea')?.scrollTop;
    })()`, true);
    console.log('[smoke-scroll-preservation] ScrollTop after: ' + checkScrollTopAfter);

    if (checkScrollTopAfter !== checkScrollTopBefore) {
        throw new Error(`Scroll position was NOT preserved! Expected ${checkScrollTopBefore}, got ${checkScrollTopAfter}`);
    }

    console.log('[smoke-scroll-preservation] Success! Scroll position was preserved successfully.');
    await wait(100); // Keep window open briefly
    win.close();
    await wait(100);
    getBackend().shutdown?.();
};

main()
    .catch((error) => {
        console.error('[smoke-scroll-preservation] Smoke test failed.');
        console.error(error instanceof Error ? error.stack || error.message : String(error));
        process.exitCode = 1;
    })
    .finally(async () => {
        for (const filePath of cleanupPaths) {
            try { await fs.promises.unlink(filePath); } catch {}
        }
        setTimeout(() => app.exit(process.exitCode || 0), 100);
    });
