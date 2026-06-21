/** Verifies browser file-picker capabilities, fallbacks, and cancellation semantics. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createBrowserFileStorage,
} = require('../dist/modules/storage/browserFileStorage');

test('browser file storage opens a text file through the picker', async () => {
    const handle = {
        name: 'study.xml',
        getFile: async () => new File(['<codeBook/>'], 'study.xml', { type: 'text/xml' }),
        createWritable: async () => {
            assert.fail('save writer should not be requested while opening');
        },
    };
    const storage = createBrowserFileStorage({
        showOpenFilePicker: async (options) => {
            assert.deepEqual(options, {
                multiple: false,
                types: [
                    {
                        description: 'DDI XML',
                        accept: { 'text/xml': ['.xml'] },
                    },
                ],
            });
            return [handle];
        },
    });

    assert.deepEqual(await storage.openTextFile({
        description: 'DDI XML',
        accept: { 'text/xml': ['.xml'] },
    }), {
        ok: true,
        name: 'study.xml',
        text: '<codeBook/>',
        handle,
    });
});

test('browser file storage opens a readable file stream through the picker', async () => {
    const handle = {
        name: 'study.xml',
        getFile: async () => new File(['<codeBook/>'], 'study.xml', { type: 'text/xml' }),
        createWritable: async () => {
            assert.fail('save writer should not be requested while opening');
        },
    };
    const storage = createBrowserFileStorage({
        showOpenFilePicker: async (options) => {
            assert.deepEqual(options, {
                multiple: false,
                types: [
                    {
                        description: 'DDI XML',
                        accept: { 'text/xml': ['.xml'] },
                    },
                ],
            });
            return [handle];
        },
    });

    const opened = await storage.openReadableFile({
        description: 'DDI XML',
        accept: { 'text/xml': ['.xml'] },
    });

    assert.equal(opened.ok, true);
    assert.equal(opened.name, 'study.xml');
    assert.equal(opened.handle, handle);
    assert.equal(await new Response(opened.stream).text(), '<codeBook/>');
});

test('browser file storage saves through an existing or picked file handle', async () => {
    const writes = [];
    const closes = [];
    const handle = {
        createWritable: async () => ({
            write: async (data) => {
                writes.push(await data.text());
            },
            close: async () => {
                closes.push(true);
            },
        }),
    };
    const storage = createBrowserFileStorage({
        showSaveFilePicker: async (options) => {
            assert.deepEqual(options, {
                suggestedName: 'codeBook.xml',
                types: [
                    {
                        description: 'DDI XML',
                        accept: { 'text/xml': ['.xml'] },
                    },
                ],
            });
            return handle;
        },
    });

    assert.deepEqual(await storage.saveTextFile({
        suggestedName: 'codeBook.xml',
        text: '<codeBook/>',
        mimeType: 'text/xml;charset=utf-8',
        description: 'DDI XML',
        accept: { 'text/xml': ['.xml'] },
    }), {
        ok: true,
        handle,
    });
    assert.deepEqual(writes, ['<codeBook/>']);
    assert.deepEqual(closes, [true]);

    assert.deepEqual(await storage.saveTextFile({
        suggestedName: 'ignored.xml',
        text: '<again/>',
        handle,
    }), {
        ok: true,
        handle,
    });
    assert.deepEqual(writes, ['<codeBook/>', '<again/>']);
    assert.deepEqual(closes, [true, true]);
});

test('browser file storage saves a readable stream through a file handle', async () => {
    const writes = [];
    const closes = [];
    const handle = {
        createWritable: async () => ({
            write: async (data) => {
                if (typeof data === 'string') {
                    writes.push(data);
                } else if (data instanceof Uint8Array) {
                    writes.push(new TextDecoder().decode(data));
                } else if (data instanceof Blob) {
                    writes.push(await data.text());
                } else {
                    assert.fail(`unexpected stream chunk: ${String(data)}`);
                }
            },
            close: async () => {
                closes.push(true);
            },
        }),
    };
    const storage = createBrowserFileStorage({
        showSaveFilePicker: async (options) => {
            assert.deepEqual(options, {
                suggestedName: 'codeBook.xml',
                types: [
                    {
                        description: 'DDI XML',
                        accept: { 'text/xml': ['.xml'] },
                    },
                ],
            });
            return handle;
        },
    });

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue('<code');
            controller.enqueue(encoder.encode('Book'));
            controller.enqueue('/>');
            controller.close();
        },
    });

    assert.deepEqual(await storage.saveStreamFile({
        suggestedName: 'codeBook.xml',
        stream,
        description: 'DDI XML',
        accept: { 'text/xml': ['.xml'] },
    }), {
        ok: true,
        handle,
    });
    assert.deepEqual(writes, ['<code', 'Book', '/>']);
    assert.deepEqual(closes, [true]);
});

test('browser file storage falls back to anchor download when picker is unavailable', async () => {
    const clicked = [];
    const appended = [];
    const removed = [];
    const revoked = [];
    const anchor = {
        href: '',
        download: '',
        style: {},
        click: () => clicked.push({ href: anchor.href, download: anchor.download }),
    };
    const syncStorage = createBrowserFileStorage({
        document: {
            createElement: (tagName) => {
                assert.equal(tagName, 'a');
                return anchor;
            },
            body: {
                appendChild: (node) => appended.push(node),
                removeChild: (node) => removed.push(node),
            },
        },
        url: {
            createObjectURL: (blob) => {
                assert.equal(blob.type, 'text/xml;charset=utf-8');
                return 'blob:test-url';
            },
            revokeObjectURL: (url) => revoked.push(url),
        },
    });

    assert.deepEqual(await syncStorage.saveTextFile({
        suggestedName: 'codeBook.xml',
        text: '<codeBook/>',
        mimeType: 'text/xml;charset=utf-8',
    }), {
        ok: true,
    });
    assert.deepEqual(clicked, [{ href: 'blob:test-url', download: 'codeBook.xml' }]);
    assert.equal(appended[0], anchor);
    assert.equal(removed[0], anchor);
    assert.deepEqual(revoked, ['blob:test-url']);
});

test('browser file storage reports unavailable open and download APIs', async () => {
    const storage = createBrowserFileStorage({});

    assert.deepEqual(await storage.openTextFile(), {
        ok: false,
        error: 'Browser file open picker is not available',
    });
    assert.deepEqual(await storage.openReadableFile(), {
        ok: false,
        error: 'Browser file open picker is not available',
    });
    assert.deepEqual(await storage.saveTextFile({
        suggestedName: 'codeBook.xml',
        text: '<codeBook/>',
    }), {
        ok: false,
        error: 'Browser download APIs are not available',
    });
    assert.deepEqual(await storage.saveStreamFile({
        suggestedName: 'codeBook.xml',
        stream: new ReadableStream(),
    }), {
        ok: false,
        error: 'Browser file save picker is not available',
    });
});
