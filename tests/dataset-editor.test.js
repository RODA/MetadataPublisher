/** Verifies dataset editor IPC interactions, R backend execution mapping, and metadata cache eviction. */

const assert = require('node:assert/strict');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const {
    registerDatasetEditorIpc,
} = require('../dist/host/electron/datasetEditorIpc');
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
    cdb.clearVarFragmentStore();
    cdb.setCodebookDirty(false);
    cdb.setDataDscrTouched(false);
};

// Mock successful R Backend
const successfulBackend = {
    mode: 'nativer',
    capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
    ensureReady: async () => 'ready',
    runMetadataCommand: async (request) => {
        if (request.kind === 'get-dataset-content') {
            return {
                ok: true,
                result: {
                    rowStart: request.rowStart,
                    rowCount: request.rowCount,
                    totalRowCount: 100,
                    colStart: request.colStart,
                    colCount: request.colCount,
                    totalColumnCount: 10,
                    columns: [{ name: 'age', type: 'numeric', decimals: 0 }],
                    rowNames: ['1'],
                    rows: [[{ display: '25', raw: '25', declaredMissing: false }]]
                }
            };
        }
        if (request.kind === 'update-dataset-cell') {
            return { ok: true, result: { ok: true } };
        }
        if (request.kind === 'list-variable-names') return { ok: true, result: ['age', 'gender'] };
        if (request.kind === 'add-dataset-column') {
            return { ok: true, result: { ok: true, name: 'V_new' } };
        }
        if (request.kind === 'remove-dataset-column') {
            return { ok: true, result: { ok: true } };
        }
        if (request.kind === 'insert-row') {
            return { ok: true, result: { ok: true } };
        }
        if (request.kind === 'remove-row') {
            return { ok: true, result: { ok: true } };
        }
        if (request.kind === 'update-row-name') {
            return { ok: true, result: { ok: true } };
        }
        if (request.kind === 'sort-rows') {
            return { ok: true, result: { ok: true } };
        }
        return { ok: true, result: { ok: true } };
    },
};

test('datasetViewer:getContent returns expected paged content structure', async () => {
    resetState();
    const ipcMain = makeIpcMain();
    registerDatasetEditorIpc({
        ensureVarFragmentFromBackend: async () => null,
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => null,
    });

    const handler = ipcMain.handlers.get(IpcInvoke.getDatasetContent);
    assert.ok(handler);

    const res = await handler({}, 1, 50, 1, 20);
    assert.deepEqual(res.ok, true);
    assert.deepEqual(res.data.rowStart, 1);
    assert.deepEqual(res.data.totalRowCount, 100);
    assert.deepEqual(res.data.columns[0].name, 'age');
});

test('datasetViewer:updateCell clears variable caches and rebuilds fragment', async () => {
    resetState();
    const ipcMain = makeIpcMain();
    let fragmentEnsured = false;
    let rebuildScheduled = false;

    // Pre-populate caches
    cdb.setVarXmlOverride('age', '<var name="age"><labl>Age</labl></var>', '');
    cdb.setVarXmlFragment('age', '<var name="age"><labl>Age</labl></var>', '');

    registerDatasetEditorIpc({
        ensureVarFragmentFromBackend: async (backend, name) => {
            if (name === 'age') {
                fragmentEnsured = true;
                return '<var name="age" recalculated="true"></var>';
            }
            return null;
        },
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => null,
    });

    // Mock cdbact.scheduleShadowRebuild to check if called
    const originalSchedule = require('../dist/modules/metadata/codebookActions').scheduleShadowRebuild;
    require('../dist/modules/metadata/codebookActions').scheduleShadowRebuild = () => {
        rebuildScheduled = true;
    };

    const handler = ipcMain.handlers.get(IpcInvoke.updateDatasetCell);
    assert.ok(handler);

    const res = await handler({}, 1, 'age', '30');
    assert.deepEqual(res.ok, true);

    // Verify cache eviction and new override set
    assert.deepEqual(cdb.getVarXmlOverride('age'), {
        xml: '<var name="age" recalculated="true"></var>',
        prefix: ''
    });
    assert.deepEqual(fragmentEnsured, true);
    assert.deepEqual(rebuildScheduled, true);
    assert.deepEqual(cdb.isCodebookDirty(), true);

    // Restore original function
    require('../dist/modules/metadata/codebookActions').scheduleShadowRebuild = originalSchedule;
});

test('datasetViewer:addColumn inserts new column into variable order and creates fragment', async () => {
    resetState();
    const ipcMain = makeIpcMain();

    cdb.codebookStore.update({
        varFragmentOrder: ['age', 'gender']
    });

    registerDatasetEditorIpc({
        ensureVarFragmentFromBackend: async () => '<var name="V_new"></var>',
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => null,
    });

    const handler = ipcMain.handlers.get(IpcInvoke.addDatasetColumn);
    assert.ok(handler);

    const res = await handler({}, 'V_new', 'after', 'age');
    assert.deepEqual(res.ok, true);
    assert.deepEqual(res.name, 'V_new');

    // Verify V_new was inserted after age in cdb.getVarFragmentOrder()
    assert.deepEqual(cdb.getVarFragmentOrder(), ['age', 'V_new', 'gender']);
    assert.deepEqual(cdb.getVarXmlOverride('V_new'), {
        xml: '<var name="V_new"></var>',
        prefix: ''
    });
});

test('datasetViewer:removeColumn deletes column from variable order and deletes cache overrides', async () => {
    resetState();
    const ipcMain = makeIpcMain();

    cdb.codebookStore.update({
        variableOrderEdited: true, varFragmentOrder: ['age', 'V_new', 'gender']
    });
    cdb.setVarXmlOverride('V_new', '<var name="V_new"></var>', '');

    registerDatasetEditorIpc({
        ensureVarFragmentFromBackend: async () => null,
        getBackend: () => successfulBackend,
        ipcMain,
        readVarXmlFragmentFast: async () => null,
    });

    const handler = ipcMain.handlers.get(IpcInvoke.removeDatasetColumn);
    assert.ok(handler);

    const res = await handler({}, 'V_new');
    assert.deepEqual(res.ok, true);

    // Verify variable is removed from order and cache overrides
    assert.deepEqual(cdb.getVarFragmentOrder(), ['age', 'gender']);
    assert.deepEqual(cdb.getVarXmlOverride('V_new'), null);
});
