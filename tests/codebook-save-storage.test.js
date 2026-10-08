/** Verifies codebook saves through host-neutral storage destinations. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    saveDdiXmlDocument,
    saveDdiXmlDocumentToStorage,
} = require('../dist/modules/metadata/io/codebookSave');

test('path and storage saves await XML indexing before checking and hydrating fragments', async () => {
    for (const destination of ['path', 'storage']) {
        const calls = [];
        let indexed = false;
        const common = {
            getLoadedCodebook: () => ({}), getSourcePath: () => '/study.xml',
            hasXmlIndex: () => { assert.equal(indexed, true); return true; },
            ensureXmlIndexReady: async () => { await Promise.resolve(); indexed = true; calls.push('index'); },
            ensureVarFragmentStoreComplete: async () => { calls.push('fragments'); return { ok: true }; },
            validateLanguages: async () => { calls.push('languages'); return { ok: true }; },
            setCodebookDirty: () => calls.push('clean'), noCodebookMessage: 'No document',
        };
        const result = destination === 'path'
            ? await saveDdiXmlDocument({ ...common, filePath: '/saved.xml',
                exportDdiXmlToPath: async () => { calls.push('export'); return { ok: true }; },
                setLoadedCodebookSavePath: () => calls.push('target') })
            : await saveDdiXmlDocumentToStorage({ ...common, suggestedName: 'saved.xml',
                storage: { saveTextFile: async () => { calls.push('write'); return { ok: true }; } },
                exportDdiXmlText: async () => { calls.push('export'); return { ok: true, xml: '<codeBook/>' }; } });
        assert.equal(result.ok, true);
        assert.deepEqual(calls, destination === 'path'
            ? ['index', 'fragments', 'languages', 'export', 'target', 'clean']
            : ['index', 'fragments', 'languages', 'export', 'write', 'clean']);
    }
});

test('an index failure aborts both save destinations before export or clean-state publication', async () => {
    const common = {
        getLoadedCodebook: () => ({}), getSourcePath: () => '/study.xml', hasXmlIndex: () => false,
        ensureXmlIndexReady: async () => { throw new Error('index failed'); },
        ensureVarFragmentStoreComplete: async () => assert.fail('unexpected hydration'),
        validateLanguages: async () => assert.fail('unexpected validation'),
        setCodebookDirty: () => assert.fail('unexpected clean state'), noCodebookMessage: 'No document',
    };
    for (const result of [
        await saveDdiXmlDocument({ ...common, filePath: '/saved.xml',
            exportDdiXmlToPath: async () => assert.fail('unexpected export'),
            setLoadedCodebookSavePath: () => assert.fail('unexpected target') }),
        await saveDdiXmlDocumentToStorage({ ...common, suggestedName: 'saved.xml', storage: {},
            exportDdiXmlText: async () => assert.fail('unexpected export') }),
    ]) assert.deepEqual(result, { ok: false, error: 'fragment-hydration-failed: index failed' });
});

const readBlobPartStreamText = async (stream) => {
    const reader = stream.getReader();
    const chunks = [];
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            const value = next.value;
            if (typeof value === 'string') {
                chunks.push(value);
            } else if (value instanceof Uint8Array) {
                chunks.push(new TextDecoder().decode(value));
            } else if (value instanceof Blob) {
                chunks.push(await value.text());
            } else {
                assert.fail(`unexpected stream chunk: ${String(value)}`);
            }
        }
    } finally {
        reader.releaseLock();
    }
    return chunks.join('');
};

test('saveDdiXmlDocumentToStorage writes exported XML through FileStorage', async () => {
    const saves = [];
    const dirty = [];
    const storage = {
        kind: 'browser',
        openTextFile: async () => assert.fail('open should not be used during save'),
        saveTextFile: async (opts) => {
            saves.push(opts);
            return { ok: true, handle: 'saved-handle' };
        },
    };

    const res = await saveDdiXmlDocumentToStorage({
        suggestedName: 'codeBook.xml',
        storage,
        getLoadedCodebook: () => ({}),
        getSourcePath: () => null,
        hasXmlIndex: () => false,
        ensureVarFragmentStoreComplete: async () => assert.fail('fragments should not be loaded'),
        exportDdiXmlText: async () => ({ ok: true, xml: '<codeBook/>' }),
        setCodebookDirty: (value) => dirty.push(value),
        noCodebookMessage: 'No codebook loaded.',
    });

    assert.deepEqual(res, { ok: true, handle: 'saved-handle' });
    assert.deepEqual(dirty, [false]);
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0], {
        suggestedName: 'codeBook.xml',
        text: '<codeBook/>',
        mimeType: 'text/xml;charset=utf-8',
        description: 'DDI XML',
        accept: {
            'text/xml': ['.xml'],
            'application/xml': ['.xml'],
        },
        handle: undefined,
    });
});

test('saveDdiXmlDocumentToStorage prefers stream export when available', async () => {
    const saves = [];
    const dirty = [];
    const storage = {
        kind: 'browser',
        openTextFile: async () => assert.fail('open should not be used during save'),
        saveTextFile: async () => assert.fail('text save should not be used when stream export is available'),
        saveStreamFile: async (opts) => {
            saves.push({
                ...opts,
                streamText: await readBlobPartStreamText(opts.stream),
            });
            return { ok: true, handle: 'stream-handle' };
        },
    };

    const res = await saveDdiXmlDocumentToStorage({
        suggestedName: 'codeBook.xml',
        storage,
        getLoadedCodebook: () => ({}),
        getSourcePath: () => null,
        hasXmlIndex: () => false,
        ensureVarFragmentStoreComplete: async () => assert.fail('fragments should not be loaded'),
        exportDdiXmlText: async () => assert.fail('text export should not be used when stream export is available'),
        exportDdiXmlStream: async () => ({
            ok: true,
            stream: new ReadableStream({
                start(controller) {
                    controller.enqueue('<code');
                    controller.enqueue('Book/>');
                    controller.close();
                },
            }),
        }),
        setCodebookDirty: (value) => dirty.push(value),
        noCodebookMessage: 'No codebook loaded.',
    });

    assert.deepEqual(res, { ok: true, handle: 'stream-handle' });
    assert.deepEqual(dirty, [false]);
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0], {
        suggestedName: 'codeBook.xml',
        stream: saves[0].stream,
        streamText: '<codeBook/>',
        mimeType: 'text/xml;charset=utf-8',
        description: 'DDI XML',
        accept: {
            'text/xml': ['.xml'],
            'application/xml': ['.xml'],
        },
        handle: undefined,
    });
});

test('saveDdiXmlDocumentToStorage hydrates XML fragments before export', async () => {
    const calls = [];
    const storage = {
        kind: 'browser',
        openTextFile: async () => assert.fail('open should not be used during save'),
        saveTextFile: async () => {
            calls.push('save');
            return { ok: true };
        },
    };

    const res = await saveDdiXmlDocumentToStorage({
        suggestedName: 'codeBook.xml',
        storage,
        getLoadedCodebook: () => ({}),
        getSourcePath: () => '/tmp/study.xml',
        hasXmlIndex: () => true,
        ensureVarFragmentStoreComplete: async ({ onProgress } = {}) => {
            calls.push('hydrate');
            onProgress(1, 2);
            return { ok: true };
        },
        onFragmentProgress: (done, total) => calls.push(`progress:${done}/${total}`),
        exportDdiXmlText: async () => {
            calls.push('export');
            return { ok: true, xml: '<codeBook/>' };
        },
        setCodebookDirty: () => calls.push('dirty'),
        noCodebookMessage: 'No codebook loaded.',
    });

    assert.deepEqual(res, { ok: true, handle: undefined });
    assert.deepEqual(calls, ['hydrate', 'progress:1/2', 'export', 'save', 'dirty']);
});

test('saveDdiXmlDocumentToStorage returns storage errors without clearing dirty state', async () => {
    const dirty = [];
    const storage = {
        kind: 'browser',
        openTextFile: async () => assert.fail('open should not be used during save'),
        saveTextFile: async () => ({
            ok: false,
            canceled: true,
            error: 'Browser download APIs are not available',
        }),
    };

    const res = await saveDdiXmlDocumentToStorage({
        suggestedName: 'codeBook.xml',
        storage,
        getLoadedCodebook: () => ({}),
        getSourcePath: () => null,
        hasXmlIndex: () => false,
        ensureVarFragmentStoreComplete: async () => assert.fail('fragments should not be loaded'),
        exportDdiXmlText: async () => ({ ok: true, xml: '<codeBook/>' }),
        setCodebookDirty: (value) => dirty.push(value),
        noCodebookMessage: 'No codebook loaded.',
    });

    assert.deepEqual(res, {
        ok: false,
        canceled: true,
        error: 'Browser download APIs are not available',
    });
    assert.deepEqual(dirty, []);
});

test('saveDdiXmlDocumentToStorage refuses to save without a loaded codebook', async () => {
    const storage = {
        kind: 'browser',
        openTextFile: async () => assert.fail('open should not be used during save'),
        saveTextFile: async () => assert.fail('save should not be used without a codebook'),
    };

    const res = await saveDdiXmlDocumentToStorage({
        suggestedName: 'codeBook.xml',
        storage,
        getLoadedCodebook: () => null,
        getSourcePath: () => null,
        hasXmlIndex: () => false,
        ensureVarFragmentStoreComplete: async () => assert.fail('fragments should not be loaded'),
        exportDdiXmlText: async () => assert.fail('export should not run without a codebook'),
        setCodebookDirty: () => assert.fail('dirty state should not change'),
        noCodebookMessage: 'No codebook loaded.',
    });

    assert.deepEqual(res, {
        ok: false,
        error: 'No codebook loaded.',
    });
});

test('saveDdiXmlDocumentToStorage blocks export when multilingual validation fails', async () => {
    let exported = false;
    let saved = false;
    const res = await saveDdiXmlDocumentToStorage({
        suggestedName: 'study.xml',
        storage: {
            saveStreamFile: async () => { saved = true; return { ok: true }; },
            saveTextFile: async () => { saved = true; return { ok: true }; },
        },
        getLoadedCodebook: () => ({}),
        getSourcePath: () => null,
        hasXmlIndex: () => false,
        ensureVarFragmentStoreComplete: async () => ({ ok: true }),
        exportDdiXmlText: async () => { exported = true; return { ok: true, xml: '<codeBook/>' }; },
        setCodebookDirty: () => {},
        noCodebookMessage: 'none',
        validateLanguages: async () => ({ ok: false, error: 'translations incomplete' }),
    });
    assert.deepEqual(res, { ok: false, error: 'translations incomplete' });
    assert.equal(exported, false);
    assert.equal(saved, false);
});
