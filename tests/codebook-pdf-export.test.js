/** Verifies PDF export orchestration, atomic writes, defaults, and native action wiring. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const { buildMainMenuTemplate } = require('../dist/host/electron/mainProcessMenu');
const {
    createCodebookPdfActions,
    readPdfVariableSemanticTypes,
} = require('../dist/modules/metadata/actions/codebookPdfActions');
const { exportCodebookPdfDocument } = require('../dist/modules/metadata/pdf/codebookPdfDocument');
const { writePdfBytesAtomic } = require('../dist/modules/metadata/pdf/codebookPdfExport');
const { resolveCodebookPdfDialogDefaults } = require('../dist/modules/metadata/pdf/codebookPdfTarget');

const minimalBook = {
    name: 'codeBook',
    children: [{
        name: 'stdyDscr',
        children: [{
            name: 'citation',
            children: [{
                name: 'titlStmt',
                children: [{ name: 'titl', value: 'Test study' }],
            }],
        }],
    }],
};

test('PDF document export runs hydration and language validation before projection', async () => {
    const calls = [];
    let written = null;
    const result = await exportCodebookPdfDocument({
        filePath: '/virtual/study.pdf',
        codebookLanguage: 'ro',
        pdfLanguage: 'en',
        frequencyTableStyle: 'r-like',
        translate: (key) => key,
        getLoadedCodebook: () => minimalBook,
        getSourcePath: () => '/virtual/study.xml',
        hasXmlIndex: () => true,
        ensureVarFragmentStoreComplete: async () => {
            calls.push('hydrate');
            return { ok: true };
        },
        validateLanguages: async () => {
            calls.push('validate');
            return { ok: true };
        },
        readVariableSources: async () => {
            calls.push('variables');
            return { ok: true, sources: [{ name: 'age', xml: '<var name="age"/>' }] };
        },
        readVariableSemanticTypes: async (names) => {
            calls.push('semantics');
            assert.deepEqual(names, ['age']);
            return { age: 'numcat' };
        },
        projectModel: (book, options) => {
            calls.push(`project:${options.codebookLanguage}:${options.pdfLanguage}:${options.frequencyTableStyle}`);
            assert.deepEqual(options.variableSemanticTypes, { age: 'numcat' });
            return { schemaVersion: 1, title: book.children[0].children[0].children[0].children[0].value };
        },
        resolveResources: () => {
            calls.push('resources');
            return { templatePath: '/virtual/codebook.typ', templateText: 'template', fontPaths: [] };
        },
        compilePdf: () => {
            calls.push('compile');
            return Uint8Array.from([1, 2, 3]);
        },
        writePdf: async (filePath, bytes) => {
            calls.push('write');
            written = { filePath, bytes: Array.from(bytes) };
        },
        generatedAt: '2026-08-15T12:00:00.000Z',
        noCodebookMessage: 'no-codebook',
    });

    assert.equal(result.ok, true);
    assert.deepEqual(calls, ['hydrate', 'validate', 'variables', 'semantics', 'project:ro:en:r-like', 'resources', 'compile', 'write']);
    assert.deepEqual(written, { filePath: '/virtual/study.pdf', bytes: [1, 2, 3] });
});

test('PDF semantic-type enrichment accepts only DDIwR classifications and fails open', async () => {
    const backend = {};
    const semantics = await readPdfVariableSemanticTypes({
        getBackend: () => backend,
        getVariableMetadataBatch: async (receivedBackend, names) => {
            assert.equal(receivedBackend, backend);
            assert.deepEqual(names, ['age', 'sex', 'comment']);
            return [
                { name: 'age', semantic_type: 'numcat' },
                { name: 'sex', semantic_type: 'CAT' },
                { name: 'comment', semantic_type: 'invalid' },
            ];
        },
    }, ['age', 'sex', 'comment']);
    assert.deepEqual(semantics, { age: 'numcat', sex: 'cat' });

    assert.deepEqual(await readPdfVariableSemanticTypes({
        getBackend: () => backend,
        getVariableMetadataBatch: async () => { throw new Error('dataset unavailable'); },
    }, ['age']), {});
});

test('PDF document export stops before projection when multilingual validation fails', async () => {
    let projected = false;
    const result = await exportCodebookPdfDocument({
        filePath: '/virtual/study.pdf',
        codebookLanguage: 'en',
        pdfLanguage: 'en',
        translate: (key) => key,
        getLoadedCodebook: () => minimalBook,
        getSourcePath: () => null,
        hasXmlIndex: () => false,
        ensureVarFragmentStoreComplete: async () => ({ ok: true }),
        validateLanguages: async () => ({ ok: false, error: 'pending-translations' }),
        projectModel: () => {
            projected = true;
            throw new Error('unexpected projection');
        },
        noCodebookMessage: 'no-codebook',
    });

    assert.deepEqual(result, { ok: false, error: 'pending-translations' });
    assert.equal(projected, false);
});

test('PDF bytes replace the chosen target atomically without leaving temporary files', async () => {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-pdf-export-'));
    const target = path.join(directory, 'study.pdf');
    try {
        await fs.promises.writeFile(target, 'old', 'utf8');
        await writePdfBytesAtomic(target, Uint8Array.from([37, 80, 68, 70, 45]));
        assert.deepEqual(Array.from(await fs.promises.readFile(target)), [37, 80, 68, 70, 45]);
        assert.deepEqual((await fs.promises.readdir(directory)).sort(), ['study.pdf']);
    } finally {
        await fs.promises.rm(directory, { recursive: true, force: true });
    }
});

test('PDF target defaults beside the current XML or dataset source', () => {
    assert.deepEqual(resolveCodebookPdfDialogDefaults({
        sourcePath: '/archive/study.xml',
        homeDir: '/home/example',
    }), {
        defaultName: 'study.pdf',
        defaultPath: path.join('/archive', 'study.pdf'),
    });
});

test('native PDF action keeps the PDF and DDI Codebook languages independent', async () => {
    cdb.codebookStore.reset();
    cdb.setLoadedCodebook(minimalBook);
    cdb.setLoadedCodebookSourcePath('/archive/study.xml');
    cdb.setDocumentLanguages(['ro', 'en']);
    cdb.setCodebookDirty(true);
    const coverEvents = [];
    const win = {
        isDestroyed: () => false,
        webContents: {
            send: (...args) => coverEvents.push(args),
        },
    };
    let exported = null;
    try {
        const actions = createCodebookPdfActions({
            getWindow: () => win,
            getPdfLanguage: () => 'en',
            flushActiveRendererEdit: async () => {},
            promptPdfFrequencyTableStyle: async (_window, options) => {
                assert.equal(options.enrichedLabel, 'Enriched');
                return 'r-like';
            },
            promptSavePdfFile: async (_window, options) => {
                assert.equal(options.defaultPath, path.join('/archive', 'study.pdf'));
                return '/archive/study.pdf';
            },
            exportPdfDocument: async (options) => {
                exported = {
                    filePath: options.filePath,
                    codebookLanguage: options.codebookLanguage,
                    pdfLanguage: options.pdfLanguage,
                    frequencyTableStyle: options.frequencyTableStyle,
                    contentsLabel: options.translate('pdf.contents'),
                };
                return { ok: true, model: {} };
            },
        });
        assert.equal(await actions.promptExportPdf(), true);
        assert.deepEqual(exported, {
            filePath: '/archive/study.pdf',
            codebookLanguage: 'ro',
            pdfLanguage: 'en',
            frequencyTableStyle: 'r-like',
            contentsLabel: 'Contents',
        });
        assert.equal(cdb.isCodebookDirty(), true);
        assert.equal(coverEvents.some(([event]) => event === 'addCover'), true);
        assert.equal(coverEvents.some(([event]) => event === 'removeCover'), true);
    } finally {
        cdb.codebookStore.reset();
    }
});

test('native PDF action stops before the save dialog when table-style selection is cancelled', async () => {
    cdb.codebookStore.reset();
    cdb.setLoadedCodebook(minimalBook);
    let savePrompted = false;
    try {
        const actions = createCodebookPdfActions({
            getWindow: () => ({ isDestroyed: () => false, webContents: { send: () => {} } }),
            promptPdfFrequencyTableStyle: async () => null,
            promptSavePdfFile: async () => {
                savePrompted = true;
                return '/archive/study.pdf';
            },
        });
        assert.equal(await actions.promptExportPdf(), false);
        assert.equal(savePrompted, false);
    } finally {
        cdb.codebookStore.reset();
    }
});

test('native File menu exposes the PDF codebook action', async () => {
    let exported = false;
    const template = buildMainMenuTemplate({
        auxiliaryWindows: { createAboutWindow: () => {} },
        backendBoot: { isBooting: () => false },
        codebookActions: {
            promptLoadCodebook: async () => {},
            promptExportPdf: async () => { exported = true; },
        },
        dialog: { showErrorBox: () => {} },
        getLocale: () => 'en',
        getMainWindow: () => null,
        getLocales: () => ['en'],
        rebuildApplicationMenu: () => {},
        setLocale: () => {},
        settings: { get: () => 'both', set: () => {} },
        t: (key) => key,
        confirmDiscardUnsavedChanges: async () => true,
    });
    const fileMenu = template.find((item) => item.label === 'menu.file');
    const exportItem = fileMenu.submenu.find((item) => item.label === 'menu.file.exportPdf');
    assert.ok(exportItem);
    await exportItem.click();
    assert.equal(exported, true);
});

test('PDF waits for indexing, rejects overlapping edits/actions, and releases boundaries after failure',async()=>{
    const {runDocumentAction,runRendererRequest}=require('../dist/modules/metadata/runtime/documentOperations');
    for(const fail of [false,true]){
        cdb.codebookStore.reset();cdb.setLoadedCodebook(minimalBook);
        let release,entered;let exported=0;const errors=[];
        const ready=new Promise(resolve=>entered=resolve);
        const actions=createCodebookPdfActions({
            getWindow:()=>({isDestroyed:()=>false,webContents:{send(){}}}),flushActiveRendererEdit:async()=>{},
            promptPdfFrequencyTableStyle:async()=> 'r-like',promptSavePdfFile:async()=> '/virtual/book.pdf',
            ensureXmlIndexReady:async()=>{entered();await new Promise(resolve=>release=resolve);if(fail)throw new Error('index failed');},
            exportPdfDocument:async()=>{exported++;return {ok:true,model:{}};},showErrorBox:(_title,message)=>errors.push(message),
        });
        try{
            const operation=runDocumentAction(actions.promptExportPdf);await ready;
            assert.equal(exported,0);
            await assert.rejects(runRendererRequest(()=>{}),/being prepared/);
            await assert.rejects(runDocumentAction(async()=>{}),/current document action/);
            release();assert.equal(await operation,!fail);assert.equal(exported,fail?0:1);
            assert.equal(errors.length,fail?1:0);
            await runRendererRequest(()=>{});await runDocumentAction(async()=>{});
        }finally{release?.();cdb.codebookStore.reset();}
    }
});
