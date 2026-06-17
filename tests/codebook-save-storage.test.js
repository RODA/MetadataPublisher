const assert = require('node:assert/strict');
const test = require('node:test');

const {
    saveDdiXmlDocumentToStorage,
} = require('../dist/modules/metadata/io/codebookSave');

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
