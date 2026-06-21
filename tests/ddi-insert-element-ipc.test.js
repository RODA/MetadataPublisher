/** Verifies DDI insertion IPC results and renderer expansion paths. */

const assert = require('node:assert/strict');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const {
    registerDdiInsertElementIpc,
} = require('../dist/host/electron/ddiInsertElementIpc');
const {
    createApplyCodebookMutations,
} = require('../dist/host/electron/codebookCoreIpc');
const { IpcInvoke } = require('../dist/transport/ipcRoutes');

const makeIpcMain = () => {
    const handlers = new Map();
    return {
        handlers,
        handle: (route, handler) => handlers.set(route, handler),
    };
};

const prepareDdiState = () => {
    cdb.setLoadedCodebook({
        name: 'codeBook',
        children: [{ name: 'stdyDscr' }],
    });
    cdb.setDDIBundle({
        tree: {
            name: 'codeBook',
            children: [{
                name: 'stdyDscr',
                children: [{ name: 'titl' }],
            }],
        },
        elements: {
            titl: { title: 'Title' },
        },
    });
};

const invokeInsert = async (applyCodebookMutations) => {
    prepareDdiState();
    const ipcMain = makeIpcMain();
    registerDdiInsertElementIpc({
        ipcMain,
        applyCodebookMutations,
        getMainWindow: () => null,
        safeSend: () => {},
    });
    return ipcMain.handlers.get(IpcInvoke.ddiInsertElement)(
        {},
        'titl',
        [],
        false,
        false,
        null
    );
};

test('DDI element insertion preserves thrown mutation errors', async () => {
    const result = await invokeInsert(() => {
        throw new Error('synthetic insertion failure');
    });

    assert.deepEqual(result, {
        ok: false,
        reason: 'apply-failed',
        error: 'synthetic insertion failure',
    });
});

test('DDI element insertion converts mutation failure reasons into an error string', async () => {
    const result = await invokeInsert(() => ({
        ok: false,
        reason: 'no-codebook',
    }));

    assert.deepEqual(result, {
        ok: false,
        reason: 'apply-failed',
        error: 'no-codebook',
    });
});

test('codebook mutation batches do not publish partial state when a later command fails', () => {
    cdb.setLoadedCodebook({
        name: 'codeBook',
        children: [],
    });
    cdb.setCodebookDirty(false);

    const result = createApplyCodebookMutations()([
        JSON.stringify({ op: 'makePath', xpath: 'codeBook/stdyDscr/citation' }),
        JSON.stringify({ op: 'addChildren', xpath: 'codeBook/missing', with: { name: 'titl' } }),
    ]);

    assert.deepEqual(result, {
        ok: false,
        reason: 'apply-failed',
        error: 'No such parent element in xpath.',
    });
    assert.deepEqual(cdb.getLoadedCodebook(), {
        name: 'codeBook',
        children: [],
    });
    assert.equal(cdb.isCodebookDirty(), false);
});
