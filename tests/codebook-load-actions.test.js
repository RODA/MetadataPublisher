/** Verifies user-facing load orchestration and host notifications. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createCodebookLoadActions,
} = require('../dist/modules/metadata/actions/codebookLoadActions');

const makeTempDir = async () => {
    return await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-codebook-load-actions-'));
};

const makeActions = (overrides = {}) => {
    const calls = [];
    const actions = createCodebookLoadActions({
        getWindow: () => overrides.window ?? null,
        getBackend: () => overrides.backend ?? {},
        captureDatasetCheckpoint: overrides.captureDatasetCheckpoint ?? (async () => ({ restore: async () => {} })),
        pauseBackgroundIndex: overrides.pauseBackgroundIndex ?? (async () => () => {}),
        showErrorBox: overrides.showErrorBox ?? (() => {}),
        dropTempDir: overrides.dropTempDir,
        loadCodebook: async () => assert.fail('loadCodebook fallback should not run'),
        loadCodebookResult: overrides.loadCodebookResult ?? (async () => ({
            ok: true,
            codebook: { name: 'codeBook', children: [] },
        })),
        reconnectBackend: overrides.reconnectBackend ?? (async () => false),
        runOrRecoverLoadedDataset: async () => null,
        runMetadataCommandOrRecoverLoadedDataset: async () => null,
        abortBackgroundIndex: () => calls.push('abortBackgroundIndex'),
        scheduleXmlIndex: () => calls.push('scheduleXmlIndex'),
        broadcastMonolang: () => calls.push('broadcastMonolang'),
        broadcastLoadedCodebook: () => calls.push('broadcastLoadedCodebook'),
        timingLog: () => {},
        now: () => Date.now(),
        getUserDataDir: overrides.getUserDataDir,
        confirmDiscardUnsavedChanges: overrides.confirmDiscardUnsavedChanges,
    });
    return { actions, calls };
};

test('portal loading can hide an internal source name from the user-facing message', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'host-document-private-hash.xml');
    await fs.promises.writeFile(sourcePath, '<codeBook/>');
    const messages = [];
    const window = {
        isDestroyed: () => false,
        webContents: {
            send: (channel, message) => {
                if (channel === 'addCover') messages.push(message);
            },
        },
    };

    try {
        const { actions } = makeActions({
            window,
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => true,
        });

        assert.deepEqual(await actions.loadCodebookFile(sourcePath, 'unknown', {
            showSourceName: false,
        }), { ok: true });
        assert.ok(messages.length > 0);
        assert.equal(messages.some((message) => message.includes('host-document-private-hash.xml')), false);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('loading a non-XML codebook aborts a previous background XML index without scheduling a new one', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'study.sav');
    await fs.promises.writeFile(sourcePath, 'synthetic sav bytes');

    try {
        const { actions, calls } = makeActions({
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => true,
        });

        assert.deepEqual(await actions.loadCodebookFile(sourcePath, 'menu'), { ok: true });
        assert.deepEqual(calls, ['abortBackgroundIndex', 'broadcastMonolang', 'broadcastLoadedCodebook']);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('cancelled load leaves the current background index running', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'study.sav');
    await fs.promises.writeFile(sourcePath, 'synthetic sav bytes');

    try {
        const { actions, calls } = makeActions({
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => false,
        });

        assert.deepEqual(await actions.loadCodebookFile(sourcePath, 'menu'), {
            ok: false,
            reason: 'cancelled',
            error: '',
        });
        assert.deepEqual(calls, []);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('failed durable import copy preserves the current document and background index', async () => {
    const cdb = require('../dist/modules/metadata/codebook');
    const { codebookStore } = require('../dist/modules/metadata/core/codebook.store');
    const tmp = await makeTempDir();
    const book = { name: 'codeBook', children: [{ name: 'labl', value: 'Unsaved study' }] };
    cdb.setLoadedCodebook(book);
    cdb.setLoadedCodebookSavePath('/old/study.xml');
    cdb.setCodebookDirty(true);
    const before = codebookStore.getState();
    try {
        const { actions, calls } = makeActions({
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => true,
        });
        const result = await actions.loadCodebookFile(path.join(tmp, 'missing.sav'), 'menu');
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'stable-import-copy-failed');
        assert.deepEqual(calls, []);
        assert.equal(codebookStore.getState(), before);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

for (const failure of ['invalid-codebook', 'descriptor-build-failed', 'throw', 'session-commit']) {
    test(`failed replacement (${failure}) restores edited backend data without changing application state`, async () => {
        const { codebookStore } = require('../dist/modules/metadata/core/codebook.store');
        const tmp = await makeTempDir();
        const source = path.join(tmp, 'replacement.sav'); await fs.promises.writeFile(source, 'data');
        const book = { name: 'codeBook', children: [{ name: 'labl', value: 'Unsaved' }] };
        codebookStore.update({ loadedCodebook: book, loadedCodebookSourcePath: '/old.xml',
            loadedCodebookSavePath: '/old-save.xml', codebookDirty: true, dataDscrTouched: true,
            documentLanguages: ['ro'], selectedDocumentLanguage: 'ro', varFragmentOrder: ['age'],
            varXmlOverrides: new Map([['age', { xml: '<var>Edited</var>' }]]) });
        const before = codebookStore.getState();
        let dataset = 'edited data'; let paused = false; const errors = [];
        const badDir = path.join(tmp, 'blocks-shadow'); await fs.promises.writeFile(badDir, 'file');
        const { actions, calls } = makeActions({
            backend: {}, dropTempDir: '/outside', getUserDataDir: () => failure === 'session-commit' ? badDir : tmp,
            pauseBackgroundIndex: async () => { paused = true; return () => { paused = false; }; },
            captureDatasetCheckpoint: async () => {
                assert.equal(paused, true); const saved = dataset;
                return { restore: async () => { assert.equal(paused, true); dataset = saved; } };
            },
            loadCodebookResult: async () => {
                dataset = 'replacement';
                if (failure === 'throw') throw new Error('synthetic parse exception');
                if (failure === 'session-commit') return { ok: true, codebook: { name: 'codeBook', children: [] } };
                return { ok: false, reason: failure, error: 'synthetic failure' };
            },
            showErrorBox: (title, message) => { assert.equal(dataset, 'edited data'); errors.push(message); },
        });
        try {
            const result = await actions.loadCodebookFile(source);
            assert.equal(result.ok, false);
            assert.equal(result.reason, failure === 'throw' ? 'load-failed' : failure === 'session-commit' ? 'session-commit-failed' : failure);
            assert.equal(dataset, 'edited data'); assert.equal(paused, false);
            assert.equal(codebookStore.getState(), before);
            assert.deepEqual(calls, []); assert.equal(errors.length, 1);
        } finally { await fs.promises.rm(tmp, { recursive: true, force: true }); }
    });
}

test('a failed retry after runtime restart still restores the unsaved checkpoint', async () => {
    const tmp = await makeTempDir(); const source = path.join(tmp, 'new.xml'); await fs.promises.writeFile(source, '<invalid/>');
    let dataset = 'unsaved cells'; let attempts = 0;
    const { actions } = makeActions({
        backend: {}, dropTempDir: '/outside', getUserDataDir: () => tmp,
        captureDatasetCheckpoint: async () => { const saved = dataset; return { restore: async () => { dataset = saved; } }; },
        loadCodebookResult: async () => { attempts++; dataset = 'replacement'; return { ok: false, reason: 'xml-load-failed', error: 'session terminated' }; },
        reconnectBackend: async () => { dataset = ''; return true; },
    });
    try {
        assert.equal((await actions.loadCodebookFile(source)).ok, false);
        assert.equal(attempts, 2); assert.equal(dataset, 'unsaved cells');
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true }); }
});

test('deterministic corrupt-data failures do not restart or retry the runtime', async () => {
    const tmp=await makeTempDir();const source=path.join(tmp,'bad.xml');await fs.promises.writeFile(source,'<codeBook/>');
    let attempts=0;let restores=0;
    const {actions}=makeActions({backend:{},dropTempDir:'/outside',getUserDataDir:()=>tmp,
        captureDatasetCheckpoint:async()=>({restore:async()=>{restores++;}}),
        loadCodebookResult:async()=>{attempts++;return {ok:false,reason:'xml-load-failed',error:'invalid compressed data'};},
        reconnectBackend:async()=>assert.fail('invalid data is not a transport failure')});
    try {assert.equal((await actions.loadCodebookFile(source)).ok,false);assert.equal(attempts,1);assert.equal(restores,1);}
    finally{await fs.promises.rm(tmp,{recursive:true,force:true});}
});

test('failed checkpoint does not attempt loading, abort indexing, or publish a document', async () => {
    const tmp = await makeTempDir(); const source = path.join(tmp, 'new.sav'); await fs.promises.writeFile(source, 'data');
    let resumed = false;
    const { actions, calls } = makeActions({
        dropTempDir: '/outside', getUserDataDir: () => tmp,
        pauseBackgroundIndex: async () => () => { resumed = true; },
        captureDatasetCheckpoint: async () => { throw new Error('snapshot unavailable'); },
        loadCodebookResult: async () => assert.fail('must not touch replacement data'),
    });
    try {
        assert.equal((await actions.loadCodebookFile(source)).reason, 'dataset-checkpoint-failed');
        assert.equal(resumed, true); assert.deepEqual(calls, []);
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true }); }
});

test('a failed rollback keeps indexing paused until a later data command restores the retained snapshot', async () => {
    const { runOrThrowNoUi } = require('../dist/modules/metadata/runtime/rBackend');
    const tmp = await makeTempDir(); const source = path.join(tmp, 'new.sav'); await fs.promises.writeFile(source, 'data');
    let dataset = 'unsaved'; let unavailable = true; let paused = false;
    const backend = { run: async () => ({ ok: true, result: dataset }) };
    const { actions } = makeActions({
        backend, dropTempDir: '/outside', getUserDataDir: () => tmp,
        pauseBackgroundIndex: async () => { paused = true; return () => { paused = false; }; },
        captureDatasetCheckpoint: async () => { const saved = dataset; return { restore: async () => {
            if (unavailable) throw new Error('backend unavailable'); dataset = saved;
        } }; },
        loadCodebookResult: async () => { dataset = 'wrong dataset'; return { ok: false, reason: 'invalid-codebook', error: 'invalid' }; },
    });
    try {
        assert.equal((await actions.loadCodebookFile(source)).reason, 'dataset-rollback-failed');
        assert.equal(paused, true);
        await assert.rejects(runOrThrowNoUi(backend, 'read'), /could not be restored/);
        unavailable = false;
        assert.equal(await runOrThrowNoUi(backend, 'read'), 'unsaved');
        assert.equal(paused, false);
    } finally { unavailable = false; await runOrThrowNoUi(backend, 'read'); await fs.promises.rm(tmp, { recursive: true, force: true }); }
});

test('overlapping replacement loads cannot overwrite each other checkpoint', async () => {
    const tmp = await makeTempDir(); const source = path.join(tmp, 'new.sav'); await fs.promises.writeFile(source, 'data');
    let release; let entered;
    const started = new Promise(resolve => { entered = resolve; }); const held = new Promise(resolve => { release = resolve; });
    const { actions } = makeActions({ dropTempDir: '/outside', getUserDataDir: () => tmp,
        loadCodebookResult: async () => { entered(); await held; return { ok: false, reason: 'invalid-codebook', error: 'invalid' }; },
    });
    try {
        const first = actions.loadCodebookFile(source); await started;
        assert.equal((await actions.loadCodebookFile(source)).reason, 'load-in-progress');
        release(); assert.equal((await first).reason, 'invalid-codebook');
    } finally { release(); await fs.promises.rm(tmp, { recursive: true, force: true }); }
});
