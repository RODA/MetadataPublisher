/** Verifies Save and Save As action behavior and dirty-state handling. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createCodebookSaveActions,
} = require('../dist/modules/metadata/actions/codebookSaveActions');
const { cloneCodebookForRenderer, flushActiveRendererEdit } = require('../dist/host/electron/codebookHostView');

test('renderer codebook payloads do not share mutable host references', () => {
    const host = { name: 'codeBook', children: [{ name: 'labl', value: 'Before' }] };
    const renderer = cloneCodebookForRenderer(host);
    renderer.children[0].value = 'After';
    assert.equal(host.children[0].value, 'Before');
});

test('renderer edit flush rejects execution failures and false renderer results', async () => {
    await assert.rejects(
        flushActiveRendererEdit({
            webContents: { executeJavaScript: async () => false },
        }),
        /renderer-edit-flush-failed/
    );
    await assert.rejects(
        flushActiveRendererEdit({
            webContents: { executeJavaScript: async () => { throw new Error('renderer gone'); } },
        }),
        /renderer gone/
    );
});

test('DDI save aborts when the renderer edit flush fails', async () => {
    const shown = [];
    let exported = false;
    const actions = createCodebookSaveActions({
        getWindow: () => ({ isDestroyed: () => false }),
        exportDdiXmlToPath: async () => {
            exported = true;
            return { ok: true };
        },
        flushActiveRendererEdit: async () => {
            throw new Error('synthetic renderer flush failure');
        },
        showErrorBox: (title, message) => shown.push([title, message]),
    });

    assert.equal(await actions.saveDdiXmlToPath('/tmp/study.xml'), false);
    assert.equal(exported, false);
    assert.equal(shown.length, 1);
    assert.equal(shown[0][1], 'synthetic renderer flush failure');
});
