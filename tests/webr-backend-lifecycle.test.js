const test = require('node:test');
const assert = require('node:assert/strict');
const { createWebRBackend } = require('../dist/modules/backend/webRBackend');

test('R commands and metadata commands share an ordered queue', async () => {
    const backend = createWebRBackend();
    const starts = [];
    let release;
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async command => {
        starts.push(command);
        if (starts.length === 1) await new Promise(resolve => { release = resolve; });
        return '{"ok":true,"result":1}';
    }, close() {} };
    const first = backend.run('first()');
    const second = backend.runMetadataCommand({ kind: 'list-variable-names' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(starts.length, 1);
    release();
    assert.equal((await first).ok, true);
    assert.equal((await second).ok, true);
    assert.equal(starts.length, 2);
    backend.shutdown();
});

test('shutdown rejects old replies and queued commands', async () => {
    const backend = createWebRBackend();
    let release;
    let starts = 0;
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async () => {
        starts++;
        await new Promise(resolve => { release = resolve; });
        return '{"ok":true,"result":1}';
    }, close() {} };
    const first = backend.run('first()');
    const second = backend.run('second()');
    await new Promise(resolve => setImmediate(resolve));
    backend.shutdown();
    release();
    assert.equal((await first).ok, false);
    assert.equal((await second).ok, false);
    assert.equal(starts, 1);
});

test('WebR exports an absent dataset as an empty stream without reading a nonexistent file', async t => {
    const backend = createWebRBackend();
    t.after(() => backend.shutdown());
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async () => '{"ok":true,"result":{"written":false,"bytes":0}}',
        FS: { readFile: () => assert.fail('absent dataset has no output file'), unlink: async () => {} }, close() {} };
    const result = await backend.getEmbeddedDataset();
    assert.equal(result.ok, true);
    assert.deepEqual(await result.stream.getReader().read(), { done: true, value: undefined });
});
