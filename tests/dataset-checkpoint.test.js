/** Checkpoints retain binary state across restarts and guard commands after failed recovery. */
const assert = require('node:assert/strict');
const test = require('node:test');
const { captureDatasetCheckpoint, retainDatasetRecovery, recoverPendingDataset, DatasetRecoveryError } = require('../dist/modules/metadata/runtime/datasetCheckpoint');
const { runOrThrowNoUi, runMetadataCommandOrRecoverLoadedDataset } = require('../dist/modules/metadata/runtime/rBackend');
const bytes = value => new ReadableStream({ start(controller) { controller.enqueue(value); controller.close(); } });
const collect = async stream => {
    const reader = stream.getReader(); const parts = [];
    while (true) { const next = await reader.read(); if (next.done) break; parts.push(...next.value); }
    return Uint8Array.from(parts);
};
const makeBackend = (value = Uint8Array.from([1, 2, 3])) => {
    const state = { value, origin: 'foreign', failed: false, reads: 0, loads: 0 };
    const backend = {
        ensureReady: async () => 'ready',
        run: async cmd => { if (cmd === 'get_dataset_origin()') return { ok: true, result: state.origin }; state.reads++; return { ok: true, result: [...state.value] }; },
        runMetadataCommand: async request => {if(request.kind==='get-dataset-origin')return {ok:true,result:state.origin};state.origin=request.origin;return {ok:true};},
        getEmbeddedDataset: async () => ({ ok: true, stream: bytes(state.value) }),
        loadEmbeddedDataset: async stream => {
            state.loads++;
            if (state.failed) return { ok: false, error: 'backend not ready' };
            state.value = await collect(stream); state.origin = 'xml'; return { ok: true, result: { ok: true } };
        },
    };
    return { backend, state };
};

test('checkpoint owns its bytes, survives a replaced runtime, and restores origin', async () => {
    const { backend, state } = makeBackend();
    const checkpoint = await captureDatasetCheckpoint(backend);
    state.value.fill(9); // Source/transfer buffer reused after capture.
    state.value = new Uint8Array(); state.origin = 'unknown'; // Restart.
    await checkpoint.restore();
    assert.deepEqual([...state.value], [1, 2, 3]);
    assert.equal(state.origin, 'foreign');
    state.value.fill(7);
    await checkpoint.restore(); // Restore must remain reusable after transfer.
    assert.deepEqual([...state.value], [1, 2, 3]);
});

test('checkpoint distinguishes absent data and never falls back to a source file', async () => {
    const { backend, state } = makeBackend(new Uint8Array()); state.origin = 'unknown';
    const checkpoint = await captureDatasetCheckpoint(backend);
    state.value = Uint8Array.from([99]);
    await checkpoint.restore();
    assert.equal(state.value.length, 0);
    assert.equal(state.origin, 'unknown');
});

test('failed recovery retains the bytes, blocks commands and source reload, then recovers on a later command', async () => {
    const { backend, state } = makeBackend();
    const checkpoint = await captureDatasetCheckpoint(backend);
    retainDatasetRecovery(backend, checkpoint.restore);
    state.value = Uint8Array.from([99]); state.failed = true;
    await assert.rejects(recoverPendingDataset(backend), DatasetRecoveryError);
    await assert.rejects(runOrThrowNoUi(backend, 'read'), DatasetRecoveryError);
    await assert.rejects(runMetadataCommandOrRecoverLoadedDataset(backend, {}, 'read', async () => assert.fail('source reload loses unsaved edits')), DatasetRecoveryError);
    assert.equal(state.reads, 0);
    state.failed = false;
    assert.deepEqual(await runOrThrowNoUi(backend, 'read'), [1, 2, 3]);
    assert.equal(state.origin, 'foreign');
});

test('concurrent recovery requests share one restore', async () => {
    const { backend, state } = makeBackend();
    const checkpoint = await captureDatasetCheckpoint(backend);
    retainDatasetRecovery(backend, checkpoint.restore);
    await Promise.all([recoverPendingDataset(backend), recoverPendingDataset(backend)]);
    assert.equal(state.loads, 1);
});

test('snapshot transport failure releases the stream reader and aborts capture', async () => {
    const { backend } = makeBackend();
    const stream = new ReadableStream({ pull(controller) { controller.error(new Error('broken snapshot')); } });
    backend.getEmbeddedDataset = async () => ({ ok: true, stream });
    await assert.rejects(captureDatasetCheckpoint(backend), /broken snapshot/);
    assert.equal(stream.locked, false);
});

test('inner R restoration failure is not mistaken for transport success', async () => {
    const { backend } = makeBackend();
    const checkpoint = await captureDatasetCheckpoint(backend);
    backend.loadEmbeddedDataset = async () => ({ ok: true, result: { ok: false } });
    await assert.rejects(checkpoint.restore(), /checkpoint command failed/);
});


test('checkpoints use typed commands when arbitrary R evaluation is unavailable',async()=>{
    const {backend,state}=makeBackend();backend.run=async()=>assert.fail('HTTP backends reject arbitrary R');
    const snapshot=await captureDatasetCheckpoint(backend);state.value=Uint8Array.from([99]);state.origin='xml';
    await snapshot.restore();assert.deepEqual([...state.value],[1,2,3]);assert.equal(state.origin,'foreign');
});
