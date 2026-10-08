/** Checks the shared snapshot boundary through overlapping reads, edits and actions. */
const assert = require('node:assert/strict');
const test = require('node:test');
const { runDocumentAction, runRendererRequest, pauseRendererRequests } = require('../dist/modules/metadata/runtime/documentOperations');
const { CodebookStore } = require('../dist/modules/metadata/core/codebook.store');
const deferred = () => { let resolve; const promise = new Promise(r => {resolve=r;}); return {promise,resolve}; };

test('snapshot preparation drains accepted edits and blocks later requests until released', async () => {
    const edit = deferred(); let value = 'old';
    const accepted = runRendererRequest(async () => { await edit.promise; value = 'edited'; });
    let prepared = false;
    const preparing = pauseRendererRequests().then(resume=> {prepared=true;return resume;});
    await assert.rejects(runRendererRequest(()=> {value='late';}), /being prepared/);
    assert.equal(prepared,false);
    edit.resolve(); await accepted;
    const resume = await preparing;
    assert.equal(value,'edited');
    resume(); resume();
    assert.equal(await runRendererRequest(()=>value),'edited');
});

test('overlapping Load/Save/PDF actions reject and failures release the shared action lock', async () => {
    const save = deferred();
    const active = runDocumentAction(()=>save.promise);
    await assert.rejects(runDocumentAction(async()=>true),/current document action/);
    save.resolve(true); assert.equal(await active,true);
    await assert.rejects(runDocumentAction(async()=>{throw new Error('failed');}),/failed/);
    assert.equal(await runDocumentAction(async()=>true),true);
});

test('failed renderer requests drain and do not permanently block snapshots', async () => {
    await assert.rejects(runRendererRequest(async()=>{throw new Error('edit rejected');}),/edit rejected/);
    const resume = await pauseRendererRequests(); resume();
    assert.equal(await runRendererRequest(()=>42),42);
});

test('session state publishes once and rolls back every field on a late exception', () => {
    const store = new CodebookStore();
    const previous = store.getState(); const observations = [];
    store.subscribe(state=>observations.push(state));
    assert.throws(()=>store.batch(()=> {
        store.update({loadedCodebook:{name:'codeBook'},loadedCodebookSourcePath:'/new'});
        store.update({codebookDirty:true}); throw new Error('late failure');
    }),/late failure/);
    assert.equal(store.getState(),previous); assert.equal(observations.length,0);
    store.batch(()=> {
        store.update({loadedCodebook:{name:'codeBook'}});
        store.update({loadedCodebookSourcePath:'/new'});
    });
    assert.equal(observations.length,1);
    assert.equal(observations[0].loadedCodebookSourcePath,'/new');
});

test('an observer exception cannot interrupt publication or other observers', () => {
    const store = new CodebookStore(); let observed=false;
    store.subscribe(()=> {throw new Error('observer failure');});
    store.subscribe(()=> {observed=true;});
    store.batch(()=>store.update({codebookDirty:true}));
    assert.equal(observed,true); assert.equal(store.getState().codebookDirty,true);
});
