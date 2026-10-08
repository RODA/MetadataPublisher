/** Interrupted replacements use the complete prior snapshot across storage instances. */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDocumentRecoveryStorage } = require('../dist/modules/storage/documentRecoveryStorage');
const { createNativeDocumentRecoveryStorage } = require('../dist/host/electron/documentRecoveryStorage');
const info = { savePath: '/chosen/study.xml', exportHint: '/chosen/study.xml', importSource: 'dragdrop', origin: 'foreign', dirty: true };
const text = value => new ReadableStream({ start(c) { c.enqueue(value); c.close(); } });
const readText = async stream => {
    const reader = stream.getReader(); let value = '';
    try { while (true) { const next = await reader.read(); if (next.done) break; value += typeof next.value === 'string' ? next.value : new TextDecoder().decode(next.value); } }
    finally { reader.releaseLock(); }
    return value;
};

test('a new native storage instance recovers UTF-8 XML and document state, then clears the marker', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mp-recovery-test-'));
    try {
        await createNativeDocumentRecoveryStorage(() => directory).capture(text('<codeBook>România</codeBook>'), info);
        const fresh = createNativeDocumentRecoveryStorage(() => directory);
        const recovered = await fresh.load();
        assert.deepEqual(recovered.info, info);
        assert.equal(await new Response(recovered.stream).text(), '<codeBook>România</codeBook>');
        if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(directory, 'document-recovery'))).mode & 0o777, 0o700);
        await fresh.clear(); assert.equal(await fresh.load(), null);
        assert.deepEqual(await fs.readdir(path.join(directory, 'document-recovery')), []);
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('failed marker publication retains the previous complete snapshot and cleans the new XML', async () => {
    const files = new Map(); let fail = false;
    const api = {
        write: async (name, stream) => { const value = await readText(stream); if (fail && name === 'pending.json') throw new Error('permission denied'); files.set(name, value); },
        read: async name => files.has(name) ? new Response(files.get(name)).body : null,
        remove: async name => { files.delete(name); },
    };
    const store = createDocumentRecoveryStorage(api);
    await store.capture(text('previous complete XML'), info);
    fail = true;
    await assert.rejects(store.capture(text('new XML'), { ...info, dirty: false }), /permission denied/);
    const saved = await createDocumentRecoveryStorage(api).load();
    assert.equal(await new Response(saved.stream).text(), 'previous complete XML');
    assert.equal(saved.info.dirty, true); assert.equal(files.size, 2);
});

test('invalid or missing recovery records are retained and never followed as arbitrary paths', async () => {
    const names = [];
    const store = createDocumentRecoveryStorage({
        read: async name => { names.push(name); return new Response(JSON.stringify({ version: 1, id: '../outside', info })).body; },
        write: async () => assert.fail('must not overwrite malformed recovery'),
        remove: async () => assert.fail('must preserve evidence'),
    });
    await assert.rejects(store.load(), /invalid/);
    await assert.rejects(store.capture(text('new XML'), info), /invalid/);
    assert.deepEqual(names, ['pending.json', 'pending.json']);
    const missing = createDocumentRecoveryStorage({ read: async name => name === 'pending.json'
        ? new Response(JSON.stringify({ version: 1, id: 'valid-id', info })).body : null,
        write: async () => {}, remove: async () => {} });
    await assert.rejects(missing.load(), /snapshot is missing/);
});

test('a completed transaction cannot resurrect a previous document when file cleanup fails', async () => {
    const files = new Map();
    const api = {
        write: async (name, input) => files.set(name, await readText(input)),
        read: async name => files.has(name) ? new Response(files.get(name)).body : null,
        remove: async () => { throw new Error('cleanup denied'); },
    };
    const store = createDocumentRecoveryStorage(api);
    await store.capture(text('prior XML'), info); await store.clear();
    assert.equal(await createDocumentRecoveryStorage(api).load(), null);
});
