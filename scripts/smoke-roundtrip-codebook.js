#!/usr/bin/env electron
/** Loads, edits, saves, and reloads a codebook to verify renderer round-trip behavior. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { registerSmokeRendererIpc } = require('./smoke-renderer-ipc');

const rootDir = path.resolve(__dirname, '..');
const testFile = process.argv[2] || '/Users/dusadrian/_ESS9RO_v2.xml';
const cleanupDirectories = new Set();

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
    const cdb = require('../dist/modules/metadata/codebook');
    const { getBackend } = require('../dist/modules/backend');
    const fragments = require('../dist/host/electron/variableFragmentAccess');
    const { registerVariableUpdateIpc } = require('../dist/host/electron/variableUpdateIpc');
    const { registerVariableMetadataIpc } = require('../dist/host/electron/variableMetadataIpc');
    const { registerDatasetEditorIpc } = require('../dist/host/electron/datasetEditorIpc');

    i18n.init('en', path.join(rootDir, 'dist'));
    registerSmokeRendererIpc(ipcMain, { omitRoutes: ['get-variable-names'] });
    registerVariableMetadataIpc({ getBackend, ipcMain,
        readVarMetaFromFragment: fragments.readVarMetaFromFragment,
        readVarXmlFragmentFast: fragments.readVarXmlFragmentFast });
    registerVariableUpdateIpc({ getBackend, ipcMain,
        ensureVarFragmentFromBackend: fragments.ensureVarFragmentFromBackend,
        readVarXmlFragmentFast: fragments.readVarXmlFragmentFast });
    registerDatasetEditorIpc({ getBackend, ipcMain,
        ensureVarFragmentFromBackend: fragments.ensureVarFragmentFromBackend,
        readVarXmlFragmentFast: fragments.readVarXmlFragmentFast });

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
    for (let attempt = 0; ; attempt++) {
        if (await win.webContents.executeJavaScript('window.metadataPublisherRendererReady === "main"')) break;
        if (attempt >= 200) throw new Error('Renderer did not become ready.');
        await wait(100);
    }

    let allowDiscard = true;
    let confirmations = 0;
    const actions = cdbact.createCodebookActions({
        getMainWindow: () => win,
        confirmDiscardUnsavedChanges: async () => {
            if (!cdb.isCodebookDirty()) return true;
            confirmations++;
            return allowDiscard;
        },
        dropTempDir: path.join(app.getPath('temp'), 'metadata-publisher-smoke-drops')
    });

    const backend = getBackend();
    console.log('[smoke-roundtrip-codebook] Loading source...');
    const loaded = await actions.loadCodebookFile(testFile);
    if (!loaded?.ok) throw new Error(`Source load failed: ${loaded?.error || loaded?.reason}`);

    console.log('[smoke-roundtrip-codebook] Listing variables...');
    const names = await cdbact.listVariableNames(backend);
    if (!Array.isArray(names) || names.length === 0) {
        throw new Error('No variables were returned from the backend.');
    }

    const firstName = names.includes('B8_trstplc') ? 'B8_trstplc' : String(names[0]);
    const editedLanguage = cdb.getSelectedDocumentLanguage();
    let beforeData = await cdbact.getDatasetContent(backend, 1, 5, 1, 3);
    if (!beforeData?.totalRowCount) throw new Error('Source observations are missing.');
    // Keep the observation edit in the verified three-column sample. Some
    // labelled columns in this XML currently fail dataset-content formatting.
    const cellName = String(names[Math.min(2, names.length - 1)]);
    const cellColumn = names.indexOf(cellName) + 1;
    const oldCell = await cdbact.getDatasetContent(backend, 1, 1, cellColumn, 1);
    const editedCell = String(oldCell.columnsData?.[0]?.raw?.[0]) === '7' ? '8' : '7';
    const cellUpdate = await win.webContents.executeJavaScript(
        `window.metadataPublisherAppClient.invokeTypedMain('update-dataset-cell', 1, ${JSON.stringify(cellName)}, ${JSON.stringify(editedCell)})`);
    if (!cellUpdate?.ok) throw new Error(`Dataset cell edit failed: ${cellUpdate?.error}`);
    beforeData = await cdbact.getDatasetContent(backend, 1, 5, 1, 3);
    const smokeLabel = `Smoke roundtrip România & <label> "quoted" ${Date.now()}`;
    console.log(`[smoke-roundtrip-codebook] Editing ${firstName}...`);
    // Use the same route as the editor: backend edits alone bypass XML shadow updates.
    const edited = await win.webContents.executeJavaScript(
        `window.metadataPublisherAppClient.invokeTypedMain('update-variable-meta', ${JSON.stringify(firstName)}, { label: ${JSON.stringify(smokeLabel)} })`
    );
    if (!edited?.ok) throw new Error(`Label update failed: ${edited?.error}`);

    const outDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'metadata-publisher-roundtrip-'));
    cleanupDirectories.add(outDir);
    const retained = cdb.getLoadedCodebook();
    const retainedLanguage = JSON.stringify(cdb.getDocumentLanguageState());
    const savedPath = cdb.getLoadedCodebookSavePath();
    for (const [name, xml, reason] of [
        ['invalid-root.xml', 'This is not XML', 'invalid-codebook'],
        ['corrupt-data.xml', '<codeBook><fileDscr><notes ID="rawdata" subject="R serialized gzip">AAAA</notes></fileDscr></codeBook>', 'xml-load-failed'],
    ]) {
        const bad = path.join(outDir, name); await fs.promises.writeFile(bad, xml);
        const failed = await actions.loadCodebookFile(bad);
        if (failed.ok || failed.reason !== reason) throw new Error(`Invalid load was not rejected: ${JSON.stringify(failed)}`);
        if (cdb.getLoadedCodebook() !== retained || !cdb.isCodebookDirty() || cdb.getLoadedCodebookSavePath() !== savedPath
            || JSON.stringify(cdb.getDocumentLanguageState()) !== retainedLanguage) throw new Error('Failed load changed the previous session.');
        const recoveredData = await cdbact.getDatasetContent(backend, 1, 5, 1, 3);
        if (JSON.stringify(recoveredData) !== JSON.stringify(beforeData)) throw new Error('Failed load lost unsaved observation edits.');
        const recoveredCell = await cdbact.getDatasetContent(backend, 1, 1, cellColumn, 1);
        if (String(recoveredCell.columnsData?.[0]?.raw?.[0]) !== editedCell) throw new Error('Failed load lost the edited dataset cell.');
        const meta = await win.webContents.executeJavaScript(
            `window.metadataPublisherAppClient.invokeTypedMain('get-variable-meta-batch', [${JSON.stringify(firstName)}])`);
        if (meta?.[0]?.label !== smokeLabel) throw new Error('Failed load lost the edited label.');
    }
    confirmations = 0;
    console.log('[smoke-roundtrip-codebook] Rejected XML and corrupt embedded data retained unsaved label/cell edits, languages, dirty state and Save target.');
    const outPath = path.join(outDir, 'roundtrip.xml');
    console.log(`[smoke-roundtrip-codebook] Writing ${outPath}...`);
    cdb.setLoadedCodebookSavePath(outPath);
    const exported = await actions.promptSaveDDIXml();

    if (!exported) throw new Error('Application Save failed.');
    if (cdb.isCodebookDirty()) throw new Error('Successful Save left the document dirty.');

    console.log('[smoke-roundtrip-codebook] Reloading written XML...');
    const reloaded = await actions.loadCodebookFile(outPath);
    if (!reloaded?.ok) throw new Error(`Reload failed: ${reloaded?.error || reloaded?.reason}`);

    console.log('[smoke-roundtrip-codebook] Listing reloaded variables...');
    const reloadedNames = await cdbact.listVariableNames(backend);
    if (!Array.isArray(reloadedNames) || reloadedNames.length !== names.length) {
        throw new Error(`Reloaded variable count mismatch: ${reloadedNames && reloadedNames.length}`);
    }

    console.log('[smoke-roundtrip-codebook] Reading reloaded metadata...');
    console.log(`[smoke-roundtrip-codebook] Document language before edit/reopen: ${editedLanguage}/${cdb.getSelectedDocumentLanguage()}.`);
    if (editedLanguage && cdb.getSelectedDocumentLanguage() !== editedLanguage) {
        cdb.setSelectedDocumentLanguage(editedLanguage);
    }
    for (let attempt = 0; ; attempt++) {
        const index = cdb.getVarXmlIndex();
        if (index?.filePath === outPath && index.vars.has(firstName)) break;
        if (attempt >= 200) throw new Error('Reloaded XML metadata index did not become ready.');
        await wait(100);
    }
    // The editor projects the selected XML language, which can differ from the
    // embedded dataset's default label. Verify that actual application surface.
    const reloadedBatch = await win.webContents.executeJavaScript(
        `window.metadataPublisherAppClient.invokeTypedMain('get-variable-meta-batch', [${JSON.stringify(firstName)}])`
    );
    if (!Array.isArray(reloadedBatch) || reloadedBatch.length === 0) {
        throw new Error('Reloaded XML did not return metadata for the edited variable.');
    }
    const row = reloadedBatch.find(candidate => candidate.name === firstName);
    if (row?.label !== smokeLabel) {
        throw new Error(`Edited label did not survive: ${JSON.stringify(row?.label)}; expected ${JSON.stringify(smokeLabel)}`);
    }
    const afterData = await cdbact.getDatasetContent(backend, 1, 5, 1, 3);
    if (JSON.stringify(afterData) !== JSON.stringify(beforeData)) {
        throw new Error('Dataset dimensions or sample observations changed on reopen.');
    }

    const reopenedCell = await cdbact.getDatasetContent(backend, 1, 1, cellColumn, 1);
    if (String(reopenedCell.columnsData?.[0]?.raw?.[0]) !== editedCell) throw new Error('Saved XML lost the edited dataset cell.');

    // Exercise the real native File menu while a label input still owns focus.
    const { buildMainMenuTemplate } = require('../dist/host/electron/mainProcessMenu');
    const menuErrors = [];
    const template = buildMainMenuTemplate({
        auxiliaryWindows: { createAboutWindow() {} }, backendBoot: { isBooting: () => false },
        codebookActions: actions, dialog: { showErrorBox: (...args) => menuErrors.push(args) },
        getLocale: () => 'en', getMainWindow: () => win, getLocales: () => ['en'],
        rebuildApplicationMenu() {}, setLocale() {}, settings: { get() {}, set() {} }, t: key => key,
    });
    const invokeFile = key => template[0].submenu.find(item => item.label === key).click();
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.tree-indicator .tree__disclosure')?.click();
        Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'))
            .find(row => row.textContent.includes('Variables'))?.click();
    })()`);
    const inputSelector = '.vars-table__row[data-var-name="B8_trstplc"] [data-column="label"] input';
    for (let attempt = 0; ; attempt++) {
        if (await win.webContents.executeJavaScript(`!!document.querySelector(${JSON.stringify(inputSelector)})`)) break;
        if (attempt >= 200) throw new Error('Variable editor did not become ready for reset checks.');
        await wait(100);
    }
    cdb.setCodebookDirty(false);
    const retainedBook = cdb.getLoadedCodebook();
    const draft = `Cancelled close România ${Date.now()}`;
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector(${JSON.stringify(inputSelector)});
        input.focus(); input.value = ${JSON.stringify(draft)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    allowDiscard = false;
    await invokeFile('menu.file.close');
    if (confirmations !== 1 || !cdb.isCodebookDirty() || cdb.getLoadedCodebook() !== retainedBook) {
        throw new Error('Cancelled native Close lost the document or missed the active edit.');
    }
    await invokeFile('menu.file.new');
    if (confirmations !== 2 || cdb.getLoadedCodebook() !== retainedBook) throw new Error('Cancelled native New replaced the document.');
    const retainedMeta = await win.webContents.executeJavaScript(
        `window.metadataPublisherAppClient.invokeTypedMain('get-variable-meta-batch', ["B8_trstplc"])`);
    if (retainedMeta?.[0]?.label !== draft) throw new Error('Cancelled replacement lost the flushed draft.');
    if (JSON.stringify(await cdbact.getDatasetContent(backend, 1, 5, 1, 3)) !== JSON.stringify(beforeData)) {
        throw new Error('Cancelled replacement changed observations.');
    }
    allowDiscard = true;
    await invokeFile('menu.file.close');
    await wait(500);
    if (cdb.getLoadedCodebook() !== null || cdb.getVarXmlIndex() !== null || cdb.getDocumentLanguageProfile() !== null
        || cdb.getDocumentLanguageState().languages.length || cdb.getVarFragmentOrder().length) {
        throw new Error('Native Close retained old session state.');
    }
    const cleared = await backend.run('exists("dataset", envir=.GlobalEnv, inherits=FALSE)');
    if (!cleared.ok || cleared.result !== false) throw new Error('Native Close retained the R dataset.');
    await invokeFile('menu.file.new');
    if (!cdb.getLoadedCodebook() || cdb.isCodebookDirty()) throw new Error('Native New did not create a clean document.');
    if ((await cdbact.getDatasetContent(backend, 1, 5, 1, 3))?.totalRowCount !== 0) throw new Error('Native New exposed old observations.');
    if (menuErrors.length) throw new Error(`Native menu errors: ${JSON.stringify(menuErrors)}`);
    console.log('[smoke-roundtrip-codebook] Native Close/New cancel preserved active draft and observations; accepted reset cleared session and R data.');


    console.log(`[smoke-roundtrip-codebook] Loaded ${path.basename(testFile)}.`);
    console.log(`[smoke-roundtrip-codebook] Edited variable: ${firstName}.`);
    console.log(`[smoke-roundtrip-codebook] Wrote: ${outPath}.`);
    console.log(`[smoke-roundtrip-codebook] Reloaded variables: ${reloadedNames.length}.`);
    console.log('[smoke-roundtrip-codebook] Exact edited label survived application Save and reopen.');
    console.log('[smoke-roundtrip-codebook] Dataset dimensions and sample observations survived reopen.');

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
            for (const directory of cleanupDirectories) {
                try { fs.rmSync(directory, { recursive: true, force: true }); } catch {}
            }
            app.exit(process.exitCode || 0);
        }, 100);
    });
