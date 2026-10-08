/** Rollback storage remains bounded and keeps failed recoveries available for retry. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCheckpointStorage, createBrowserCheckpointStorage } = require('../dist/modules/storage/checkpointStorage');
const { preserveDataset, recoverPendingDataset } = require('../dist/modules/metadata/runtime/datasetCheckpoint');

const stream = values => new ReadableStream({ start(c) { for (const value of values) c.enqueue(value); c.close(); } });
const read = async input => [...new Uint8Array(await new Response(input).arrayBuffer())];

test('bounded fallback refuses oversized data, cancels its producer and releases the reader', async () => {
    let cancelled = false;
    const input = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(3)); }, cancel() { cancelled = true; } });
    await assert.rejects(createMemoryCheckpointStorage(4).capture(input), /temporary file storage/);
    assert.equal(cancelled, true);
    assert.equal(input.locked, false);
});

test('fallback reopens owned data on demand and rejects use after release', async () => {
    const bytes = Uint8Array.from([1, 2, 3]);
    const snapshot = await createMemoryCheckpointStorage().capture(stream([bytes]));
    bytes.fill(9);
    assert.deepEqual(await read(await snapshot.open()), [1, 2, 3]);
    assert.deepEqual(await read(await snapshot.open()), [1, 2, 3]);
    await snapshot.dispose();
    await assert.rejects(snapshot.open(), /released/);
});

test('browser storage reopens committed file bytes and removes failed quota writes', async () => {
    let contents = [], fail = false, aborts = 0, removes = 0;
    const handle = {
        createWritable: async () => ({
            write: async bytes => { if (fail) throw new Error('quota exceeded'); contents.push(...bytes); },
            close: async () => {}, abort: async () => { aborts++; },
        }),
        getFile: async () => new Blob([Uint8Array.from(contents)]),
    };
    const dir = { getDirectoryHandle: async () => dir, getFileHandle: async () => handle, removeEntry: async () => { removes++; } };
    const storage = createBrowserCheckpointStorage(async () => dir);
    const snapshot = await storage.capture(stream([Uint8Array.from([5, 6])]));
    assert.deepEqual(await read(await snapshot.open()), [5, 6]);
    await snapshot.dispose(); await snapshot.dispose();
    assert.equal(removes, 1);
    fail = true;
    await assert.rejects(storage.capture(stream([Uint8Array.from([7])])), /quota/);
    assert.equal(aborts, 1); assert.equal(removes, 2);
});

test('browser permission failure cancels data without falling back to memory', async () => {
    let cancelled = false;
    const input = new ReadableStream({ cancel() { cancelled = true; } });
    await assert.rejects(createBrowserCheckpointStorage(async () => { throw new Error('permission denied'); }).capture(input), /permission denied/);
    assert.equal(cancelled, true);
});

test('successful replacement releases storage; failed restoration retains it until retry succeeds', async () => {
    let disposed = 0, failed = false;
    const backend = {
        runMetadataCommand: async request => ({ ok: true, result: request.kind === 'get-dataset-origin' ? 'foreign' : undefined }),
        getEmbeddedDataset: async () => ({ ok: true, stream: stream([]) }),
        loadEmbeddedDataset: async input => { await read(input); return { ok: !failed, error: 'offline' }; },
        checkpointStorage: { capture: async () => ({ open: async () => stream([]), dispose: async () => { disposed++; } }) },
    };
    await preserveDataset(backend, async () => true);
    assert.equal(disposed, 1);
    failed = true;
    await assert.rejects(preserveDataset(backend, async () => { throw new Error('replacement failed'); }), /could not be restored/);
    assert.equal(disposed, 1);
    failed = false;
    await recoverPendingDataset(backend);
    assert.equal(disposed, 2);
});
