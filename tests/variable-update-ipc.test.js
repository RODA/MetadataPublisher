/** Verifies variable metadata/category IPC updates and shadow synchronization. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const {
    registerVariableUpdateIpc,
} = require('../dist/host/electron/variableUpdateIpc');
const { IpcInvoke } = require('../dist/transport/ipcRoutes');

const makeIpcMain = () => {
    const handlers = new Map();
    return {
        handlers,
        handle: (route, handler) => handlers.set(route, handler),
    };
};

const resetState = () => {
    cdb.clearVarXmlOverrides();
    cdb.clearVarXmlFragments();
    cdb.setVarXmlIndex(null);
    cdb.setVarFragmentStoreDir(null);
    cdb.setCodebookDirty(false);
    cdb.setDataDscrTouched(false);
};

const successfulBackend = {
    mode: 'nativer',
    capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
    ensureReady: async () => 'ready',
    runMetadataCommand: async () => ({ ok: true, result: { ok: true } }),
    run: async () => assert.fail('typed backend command should be used'),
};

test('variable metadata update reports fragment sync failure after backend success', async () => {
    resetState();
    const ipcMain = makeIpcMain();
    registerVariableUpdateIpc({
        ensureVarFragmentFromBackend: async () => null,
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => null,
    });

    const result = await ipcMain.handlers.get(IpcInvoke.updateVariableMeta)(
        {},
        'age',
        { label: 'Age' }
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'fragment-sync-failed',
        error: 'variable XML fragment unavailable',
    });
});

test('variable category update reports source-index fragment sync errors', async () => {
    resetState();
    const ipcMain = makeIpcMain();
    registerVariableUpdateIpc({
        ensureVarFragmentFromBackend: async () => assert.fail('backend fragment fallback should not run after read failure'),
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => {
            throw new Error('source-index-error:synthetic index failure');
        },
    });

    const result = await ipcMain.handlers.get(IpcInvoke.updateVariableCategories)(
        {},
        'age',
        { categories: [] }
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'fragment-sync-failed',
        error: 'source-index-error:synthetic index failure',
    });
});

test('variable doc-state update preserves thrown apply errors', async () => {
    resetState();
    const ipcMain = makeIpcMain();
    registerVariableUpdateIpc({
        ensureVarFragmentFromBackend: async () => null,
        getBackend: () => {
            throw new Error('synthetic backend lookup failure');
        },
        ipcMain,
        readVarXmlFragmentFast: async () => null,
    });

    const result = await ipcMain.handlers.get(IpcInvoke.updateVariableDocState)(
        {},
        'age',
        { selectedPath: [0] }
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'apply-failed',
        error: 'synthetic backend lookup failure',
    });
});

test('variable metadata update reports durable fragment persistence failures', async (t) => {
    resetState();
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-variable-update-'));
    const blockingFile = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(async () => {
        cdb.setVarFragmentStoreDir(null);
        await fs.promises.rm(dir, { recursive: true, force: true });
    });
    cdb.setVarFragmentStoreDir(blockingFile);
    cdb.setVarXmlFragment('age', '<var name="age"><labl>Old</labl></var>', '');

    const ipcMain = makeIpcMain();
    registerVariableUpdateIpc({
        ensureVarFragmentFromBackend: async () => null,
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => ({
            xml: '<var name="age"><labl>Old</labl></var>',
            prefix: '',
            xmlns: '',
        }),
    });

    const result = await ipcMain.handlers.get(IpcInvoke.updateVariableMeta)(
        {},
        'age',
        { label: 'New' }
    );

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'fragment-sync-failed');
    assert.match(result.error, /EEXIST|ENOTDIR/);
    assert.equal(cdb.getVarXmlOverride('age'), null);
});
