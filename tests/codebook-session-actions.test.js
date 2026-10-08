/** Session replacement waits for edits; cancelled or failed resets retain state. */
const assert = require('node:assert/strict');
const test = require('node:test');
const cdb = require('../dist/modules/metadata/codebook');
const { codebookStore } = require('../dist/modules/metadata/core/codebook.store');
const { createCodebookSessionActions } = require('../dist/modules/metadata/actions/codebookSessionActions');

const seed = () => {
    codebookStore.reset();
    codebookStore.update({
        loadedCodebook: { name: 'codeBook', children: [{ name: 'labl', value: 'Keep me' }] },
        loadedCodebookSourcePath: '/old/source.xml',
        loadedCodebookRecoveryPath: '/old/saved-snapshot.xml',
        loadedCodebookExportHintPath: '/old/hint.xml',
        loadedCodebookSavePath: '/old/save.xml',
        loadedCodebookImportSource: 'dragdrop',
        codebookDirty: true,
        dataDscrTouched: true,
        shadowXmlPath: '/old/shadow.xml',
        varXmlIndex: { stop() {}, vars: new Map() },
        varXmlOverrides: new Map([['age', { xml: '<var/>', prefix: '' }]]),
        varXmlFragments: new Map([['age', { xml: '<var/>', prefix: '' }]]),
        varFragmentStoreDir: '/old/fragments',
        varFragmentOrder: ['age'],
        documentLanguages: ['ro', 'en'],
        selectedDocumentLanguage: 'ro',
        languageProfile: { selectableDocumentLanguages: ['ro', 'en'] },
        pendingLabelTranslationReviews: new Map([['age', new Set(['ro'])]]),
    });
    return codebookStore.getState();
};
const makeActions = (overrides = {}) => {
    const calls = [];
    return {
        calls,
        actions: createCodebookSessionActions({
            getWindow: () => ({ isDestroyed: () => false, webContents: { send() {} } }),
            dropTempDir: '/unused',
            flushActiveRendererEdit: async () => { calls.push('flush'); },
            confirmDiscardUnsavedChanges: async () => { calls.push('confirm'); return true; },
            clearBackendDataset: async () => { calls.push('clear'); },
            abortBackgroundIndex: async () => { calls.push('abort'); },
            ...overrides,
        }),
    };
};

for (const action of ['newCodebook', 'closeCodebook']) {
    test(`${action} clears all session fields and waits for background work to stop`, async () => {
        seed();
        let release;
        const stopped = new Promise(resolve => { release = resolve; });
        const { actions, calls } = makeActions({ abortBackgroundIndex: () => stopped });
        const reset = actions[action]();
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(cdb.getLoadedCodebook(), 'old document stays published until jobs stop');
        release();
        assert.equal(await reset, true);
        assert.deepEqual(calls, ['flush', 'confirm', 'clear']);
        const state = codebookStore.getState();
        assert.deepEqual(state.loadedCodebook, action === 'newCodebook' ? { name: 'codeBook', children: [] } : null);
        for (const key of ['loadedCodebookSourcePath', 'loadedCodebookRecoveryPath', 'loadedCodebookExportHintPath', 'loadedCodebookSavePath',
            'varXmlIndex', 'shadowXmlPath', 'varFragmentStoreDir', 'languageProfile', 'selectedDocumentLanguage']) {
            assert.equal(state[key], null, key);
        }
        assert.equal(state.loadedCodebookImportSource, 'unknown');
        assert.equal(state.codebookDirty, false);
        assert.equal(state.dataDscrTouched, false);
        assert.deepEqual(state.varFragmentOrder, []);
        assert.deepEqual(state.documentLanguages, []);
        for (const key of ['varXmlOverrides', 'varXmlFragments', 'pendingLabelTranslationReviews']) assert.equal(state[key].size, 0, key);
    });

    test(`cancelled ${action} preserves document, edits, language profile, fragments and index`, async () => {
        seed();
        cdb.setCodebookDirty(false);
        let confirmed = false;
        const { actions, calls } = makeActions({
            flushActiveRendererEdit: async () => { cdb.setCodebookDirty(true); },
            confirmDiscardUnsavedChanges: async () => { confirmed = cdb.isCodebookDirty(); return false; },
        });
        assert.equal(await actions[action](), false);
        assert.equal(confirmed, true, 'confirmation sees the flushed edit');
        assert.deepEqual(calls, []);
        assert.equal(cdb.isCodebookDirty(), true);
        assert.equal(cdb.getLoadedCodebook().children[0].value, 'Keep me');
        const state = codebookStore.getState();
        assert.equal(state.loadedCodebookSavePath, '/old/save.xml');
        assert.equal(state.selectedDocumentLanguage, 'ro');
        assert.equal(state.varXmlFragments.size, 1);
        assert.equal(state.varFragmentStoreDir, '/old/fragments');
        assert.ok(state.varXmlIndex);
    });

    for (const stage of ['flushActiveRendererEdit', 'clearBackendDataset']) {
        test(`${action} preserves state when ${stage} fails`, async () => {
            const before = seed();
            const { actions, calls } = makeActions({ [stage]: async () => { throw new Error('synthetic failure'); } });
            await assert.rejects(actions[action](), /synthetic failure/);
            assert.equal(codebookStore.getState(), before);
            assert.equal(calls.includes('abort'), false);
            if (stage === 'flushActiveRendererEdit') assert.deepEqual(calls, []);
        });
    }
}

test('a late reset failure restores backend bytes and leaves the old document published',async()=>{
    const {preserveDataset}=require('../dist/modules/metadata/runtime/datasetCheckpoint');
    const before=seed();let bytes=Uint8Array.of(42,7);let origin='foreign';
    const backend={runMetadataCommand:async request=>request.kind==='get-dataset-origin'?{ok:true,result:origin}:(origin=request.origin,{ok:true}),
        getEmbeddedDataset:async()=>({ok:true,stream:new Blob([bytes]).stream()}),
        loadEmbeddedDataset:async stream=>{bytes=new Uint8Array(await new Response(stream).arrayBuffer());return {ok:true};}};
    const {actions}=makeActions({
        withBackendRollback:operation=>preserveDataset(backend,operation),
        clearBackendDataset:async()=>{bytes=new Uint8Array();},
        abortBackgroundIndex:async()=>{throw new Error('late abort failure');},
    });
    await assert.rejects(actions.newCodebook(),/late abort failure/);
    assert.deepEqual(bytes,Uint8Array.of(42,7));assert.equal(origin,'foreign');assert.equal(codebookStore.getState(),before);
});
