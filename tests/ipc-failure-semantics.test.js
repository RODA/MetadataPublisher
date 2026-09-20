/** Verifies stable error results across expected IPC failure paths. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const {
    listVariableNames,
} = require('../dist/modules/metadata/runtime/rBackend');
const {
    registerVariableMetadataIpc,
} = require('../dist/host/electron/variableMetadataIpc');
const {
    registerVariableFragmentReadIpc,
} = require('../dist/host/electron/variableFragmentReadIpc');

const makeIpcMain = () => {
    const handlers = new Map();
    return {
        handlers,
        handle: (route, handler) => handlers.set(route, handler),
    };
};

const stoppedBackend = {
    mode: 'nativer',
    ensureReady: async () => 'stopped',
    run: async () => assert.fail('run should not execute while the backend is stopped'),
};

test('metadata runtime distinguishes an unavailable backend from a legitimate empty variable list', async () => {
    await assert.rejects(
        listVariableNames(stoppedBackend, async () => false),
        /backend-not-ready/
    );

    const emptyBackend = {
        mode: 'nativer',
        ensureReady: async () => 'ready',
        run: async () => ({ ok: true, result: [] }),
    };
    assert.deepEqual(
        await listVariableNames(emptyBackend, async () => assert.fail('reload should not run')),
        []
    );
});

test('variable metadata IPC rejects backend failures instead of returning empty arrays', async () => {
    const ipcMain = makeIpcMain();
    registerVariableMetadataIpc({
        getBackend: () => stoppedBackend,
        ipcMain,
        readVarMetaFromFragment: () => null,
        readVarXmlFragmentFast: async () => null,
    });

    await assert.rejects(
        ipcMain.handlers.get('get-variable-names')({}),
        /backend-not-ready/
    );
    await assert.rejects(
        ipcMain.handlers.get('get-variable-metadata')({}),
        /backend-not-ready/
    );
    await assert.rejects(
        ipcMain.handlers.get('get-variable-meta-batch')({}, ['age']),
        /variable-metadata-incomplete: age/
    );
    assert.deepEqual(
        await ipcMain.handlers.get('get-variable-meta-batch')({}, []),
        []
    );
});

test('variable metadata IPC preserves backend labels until a language fragment can replace them', async (t) => {
    t.after(() => cdb.setDocumentLanguages([]));
    const backend = {
        mode: 'nativer',
        ensureReady: async () => 'ready',
        run: async () => ({
            ok: true,
            result: {
                vars: [{ name: 'age', label: 'Backend age label' }],
            },
        }),
    };

    cdb.setDocumentLanguages([]);
    const withoutLanguage = makeIpcMain();
    registerVariableMetadataIpc({
        getBackend: () => backend,
        ipcMain: withoutLanguage,
        readVarMetaFromFragment: () => null,
        readVarXmlFragmentFast: async () => null,
    });
    assert.equal(
        (await withoutLanguage.handlers.get('get-variable-metadata')({}))[0].label,
        'Backend age label'
    );

    cdb.setDocumentLanguages(['ro']);
    const withoutFragment = makeIpcMain();
    registerVariableMetadataIpc({
        getBackend: () => backend,
        ipcMain: withoutFragment,
        readVarMetaFromFragment: () => null,
        readVarXmlFragmentFast: async () => null,
    });
    assert.equal(
        (await withoutFragment.handlers.get('get-variable-metadata')({}))[0].label,
        'Backend age label'
    );
});

test('variable metadata IPC applies a selected-language label when its fragment exists', async (t) => {
    t.after(() => cdb.setDocumentLanguages([]));
    cdb.setDocumentLanguages(['ro']);
    const backend = {
        mode: 'nativer',
        ensureReady: async () => 'ready',
        run: async () => ({
            ok: true,
            result: {
                vars: [{ name: 'age', label: 'Backend age label' }],
            },
        }),
    };
    const ipcMain = makeIpcMain();
    registerVariableMetadataIpc({
        getBackend: () => backend,
        ipcMain,
        readVarMetaFromFragment: () => null,
        readVarXmlFragmentFast: async () => ({
            xml: '<var name="age"><labl xml:lang="ro">Vârstă</labl></var>',
            prefix: '',
            xmlns: '',
        }),
    });

    assert.equal(
        (await ipcMain.handlers.get('get-variable-metadata')({}))[0].label,
        'Vârstă'
    );
});

test('variable order IPC reports persistence failures without changing in-memory order', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-order-ipc-'));
    const blockingFile = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(async () => {
        cdb.setVarFragmentStoreDir(null);
        await fs.promises.rm(dir, { recursive: true, force: true });
    });

    cdb.setVarFragmentStoreDir(blockingFile);
    cdb.setVarFragmentOrder(['v1', 'v2']);
    const ipcMain = makeIpcMain();
    registerVariableMetadataIpc({
        getBackend: () => stoppedBackend,
        ipcMain,
        readVarMetaFromFragment: () => null,
        readVarXmlFragmentFast: async () => null,
    });

    const result = await ipcMain.handlers.get('set-variable-order')({}, ['v2', 'v1']);

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'persist-failed');
    assert.match(result.error, /EEXIST|ENOTDIR/);
    assert.deepEqual(cdb.getVarFragmentOrder(), ['v1', 'v2']);
});

test('variable fragment IPC preserves legitimate absence but rejects read and statistics failures', async () => {
    const ipcMain = makeIpcMain();
    registerVariableFragmentReadIpc({
        fetchVarFragmentsFromBackendBatch: async () => new Map(),
        getBackend: () => stoppedBackend,
        ipcMain,
        readVarXmlFragmentFast: async (name) => {
            if (name === 'broken') throw new Error('disk read failed');
            return null;
        },
    });

    assert.equal(
        await ipcMain.handlers.get('get-variable-categories-from-fragment')({}, 'missing'),
        null
    );
    await assert.rejects(
        ipcMain.handlers.get('get-variable-categories-from-fragment')({}, 'broken'),
        /variable-categories-read-failed: disk read failed/
    );
    await assert.rejects(
        ipcMain.handlers.get('describe-variable-stats')({}, 'age'),
        /backend-not-ready/
    );
    await assert.rejects(
        ipcMain.handlers.get('describe-variable')({}, ''),
        /invalid-variable-name/
    );
});
