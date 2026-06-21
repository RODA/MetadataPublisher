/** Verifies adaptation of portal file APIs to shared storage operations. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { createPortalFileStorage } = require('../dist/modules/storage/portalFileStorage');

const storageDouble = (kind, capabilities, calls) => ({
    kind,
    capabilities,
    openReadableFile: async (opts) => {
        calls.push(`${kind}:open-stream`);
        return { ok: false, error: JSON.stringify(opts) };
    },
    openTextFile: async () => {
        calls.push(`${kind}:open-text`);
        return { ok: false, error: kind };
    },
    saveStreamFile: async (opts) => {
        calls.push(`${kind}:save-stream`);
        return { ok: true, handle: opts.handle };
    },
    saveTextFile: async (opts) => {
        calls.push(`${kind}:save-text`);
        return { ok: true, handle: opts.handle };
    },
});

test('portal storage uses workspace blobs when native browser pickers are unavailable', async () => {
    const calls = [];
    const browser = storageDouble('browser', {
        openPicker: false,
        savePicker: false,
        download: true,
    }, calls);
    const workspace = storageDouble('workspace-blob', {
        openPicker: true,
        savePicker: true,
        download: false,
    }, calls);
    const storage = createPortalFileStorage({ browser, workspace });

    await storage.openReadableFile({ description: 'DDI XML' });
    await storage.saveStreamFile({
        suggestedName: 'study.xml',
        stream: new ReadableStream(),
    });
    await storage.saveTextFile({ suggestedName: 'study.xml', text: '<codeBook/>' });

    assert.deepEqual(calls, [
        'workspace-blob:open-stream',
        'workspace-blob:save-stream',
        'workspace-blob:save-text',
    ]);
    assert.deepEqual(storage.capabilities, {
        openPicker: true,
        savePicker: true,
        download: true,
    });
});

test('portal storage uses browser pickers and routes workspace handles back to workspace', async () => {
    const calls = [];
    const browser = storageDouble('browser', {
        openPicker: true,
        savePicker: true,
        download: true,
    }, calls);
    const workspace = storageDouble('workspace-blob', {
        openPicker: true,
        savePicker: true,
        download: false,
    }, calls);
    const storage = createPortalFileStorage({ browser, workspace });
    const workspaceHandle = { kind: 'workspace-blob', id: 'blob-1', name: 'study.xml' };

    await storage.openTextFile();
    await storage.saveTextFile({ suggestedName: 'native.xml', text: '', handle: { native: true } });
    await storage.saveTextFile({ suggestedName: 'workspace.xml', text: '', handle: workspaceHandle });

    assert.deepEqual(calls, [
        'browser:open-text',
        'browser:save-text',
        'workspace-blob:save-text',
    ]);
});
