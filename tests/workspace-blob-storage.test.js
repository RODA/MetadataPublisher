/** Verifies workspace blob handles and stream-based storage operations. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createWorkspaceBlobStorage,
    isWorkspaceBlobHandle,
} = require('../dist/modules/storage/workspaceBlobStorage');

const streamText = async (stream) => {
    const reader = stream.getReader();
    const chunks = [];
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            if (typeof next.value === 'string') {
                chunks.push(next.value);
            } else if (next.value instanceof Blob) {
                chunks.push(await next.value.text());
            } else {
                chunks.push(new TextDecoder().decode(next.value));
            }
        }
    } finally {
        reader.releaseLock();
    }
    return chunks.join('');
};

test('workspace blob storage opens server streams without buffering them', async () => {
    const handle = { kind: 'workspace-blob', id: 'blob-1', name: 'study.xml' };
    const source = new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode('<codeBook/>'));
            controller.close();
        },
    });
    const storage = createWorkspaceBlobStorage({
        openBlob: async (opts) => {
            assert.deepEqual(opts, { description: 'DDI XML' });
            return { ok: true, handle, stream: source };
        },
        saveBlob: async () => assert.fail('save should not run'),
    });

    const opened = await storage.openReadableFile({ description: 'DDI XML' });

    assert.equal(opened.ok, true);
    assert.equal(opened.name, 'study.xml');
    assert.equal(opened.handle, handle);
    assert.equal(opened.stream, source);
    assert.equal(await new Response(opened.stream).text(), '<codeBook/>');
});

test('workspace blob storage provides text compatibility and preserves cancellation', async () => {
    let canceled = false;
    const storage = createWorkspaceBlobStorage({
        openBlob: async () => {
            if (canceled) return { ok: false, canceled: true, error: 'canceled' };
            return {
                ok: true,
                handle: { kind: 'workspace-blob', id: 'blob-2', name: 'text.xml' },
                stream: new Blob(['<codeBook/>']).stream(),
            };
        },
        saveBlob: async () => assert.fail('save should not run'),
    });

    const opened = await storage.openTextFile();
    assert.deepEqual(opened, {
        ok: true,
        name: 'text.xml',
        text: '<codeBook/>',
        handle: { kind: 'workspace-blob', id: 'blob-2', name: 'text.xml' },
    });

    canceled = true;
    assert.deepEqual(await storage.openReadableFile(), {
        ok: false,
        canceled: true,
        error: 'canceled',
    });
});

test('workspace blob storage saves text and streams through opaque workspace handles', async () => {
    const writes = [];
    const existing = { kind: 'workspace-blob', id: 'blob-3', name: 'existing.xml' };
    const storage = createWorkspaceBlobStorage({
        openBlob: async () => assert.fail('open should not run'),
        saveBlob: async (opts) => {
            writes.push({ ...opts, text: await streamText(opts.stream) });
            return {
                ok: true,
                handle: opts.handle || { kind: 'workspace-blob', id: 'blob-new', name: opts.suggestedName },
            };
        },
    });

    const textSaved = await storage.saveTextFile({
        suggestedName: 'study.xml',
        text: '<codeBook/>',
        mimeType: 'text/xml',
        handle: existing,
    });
    assert.deepEqual(textSaved, { ok: true, handle: existing });
    assert.equal(writes[0].text, '<codeBook/>');
    assert.equal(writes[0].handle, existing);

    const streamSaved = await storage.saveStreamFile({
        suggestedName: 'stream.xml',
        stream: new Blob(['<stream/>']).stream(),
        handle: { kind: 'not-workspace', id: 'ignored' },
    });
    assert.deepEqual(streamSaved, {
        ok: true,
        handle: { kind: 'workspace-blob', id: 'blob-new', name: 'stream.xml' },
    });
    assert.equal(writes[1].text, '<stream/>');
    assert.equal(writes[1].handle, undefined);
    assert.equal(isWorkspaceBlobHandle(existing), true);
    assert.equal(isWorkspaceBlobHandle({ kind: 'workspace-blob', id: 3, name: 'bad' }), false);
});
