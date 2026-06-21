/** Verifies backend binary transfer through the shared storage adapter. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    openCodebookXmlFromStorage,
} = require('../dist/modules/metadata/io/codebookStorage');

test('storage codebook open passes the selected stream into the XML loader', async () => {
    const handle = { kind: 'workspace-blob', id: 'blob-1', name: 'study.xml' };
    const stream = new Blob(['<codeBook/>']).stream();
    const backend = { mode: 'web' };
    const storage = {
        kind: 'workspace-blob',
        openReadableFile: async (opts) => {
            assert.deepEqual(opts, { description: 'DDI XML' });
            return { ok: true, name: 'study.xml', handle, stream };
        },
    };
    const codebook = { codeBook: { stdyDscr: {} } };

    const result = await openCodebookXmlFromStorage({
        backend,
        storage,
        openOptions: { description: 'DDI XML' },
        loadCodebookXmlStream: async (receivedBackend, receivedStream) => {
            assert.equal(receivedBackend, backend);
            assert.equal(receivedStream, stream);
            return codebook;
        },
        invalidCodebookMessage: 'Invalid codebook.',
    });

    assert.deepEqual(result, {
        ok: true,
        codebook,
        name: 'study.xml',
        handle,
    });
});

test('storage codebook open preserves storage failures and rejects invalid XML', async () => {
    const canceled = await openCodebookXmlFromStorage({
        backend: { mode: 'web' },
        storage: {
            kind: 'portal',
            openReadableFile: async () => ({ ok: false, canceled: true, error: 'canceled' }),
        },
        loadCodebookXmlStream: async () => assert.fail('loader should not run after cancellation'),
        invalidCodebookMessage: 'Invalid codebook.',
    });
    assert.deepEqual(canceled, { ok: false, canceled: true, error: 'canceled' });

    const invalid = await openCodebookXmlFromStorage({
        backend: { mode: 'web' },
        storage: {
            kind: 'portal',
            openReadableFile: async () => ({
                ok: true,
                name: 'bad.xml',
                stream: new ReadableStream(),
            }),
        },
        loadCodebookXmlStream: async () => null,
        invalidCodebookMessage: 'Invalid codebook.',
    });
    assert.deepEqual(invalid, { ok: false, error: 'Invalid codebook.' });
});

test('storage codebook open preserves typed loader failures', async () => {
    const result = await openCodebookXmlFromStorage({
        backend: { mode: 'web' },
        storage: {
            kind: 'portal',
            openReadableFile: async () => ({
                ok: true,
                name: 'bad.xml',
                stream: new ReadableStream(),
            }),
        },
        loadCodebookXmlStream: async () => ({
            ok: false,
            reason: 'xml-load-failed',
            error: 'Synthetic XML parse failure.',
        }),
        invalidCodebookMessage: 'Invalid codebook.',
    });

    assert.deepEqual(result, {
        ok: false,
        error: 'Synthetic XML parse failure.',
    });
});
