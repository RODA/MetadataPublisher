/** Verifies documentation commands applied through variable XML IPC. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const {
    registerVariableXmlCommandIpc,
} = require('../dist/host/electron/variableXmlCommandIpc');
const { IpcInvoke } = require('../dist/transport/ipcRoutes');

const makeIpcMain = () => {
    const handlers = new Map();
    return {
        handlers,
        handle: (route, handler) => handlers.set(route, handler),
    };
};

test('variable XML commands fail before publishing an override when persistence fails', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-variable-xml-'));
    const blockingFile = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(async () => {
        cdb.clearVarXmlOverrides();
        cdb.clearVarXmlFragments();
        cdb.setVarFragmentStoreDir(null);
        cdb.setShadowXmlPath(null);
        await fs.promises.rm(dir, { recursive: true, force: true });
    });

    cdb.clearVarXmlOverrides();
    cdb.clearVarXmlFragments();
    cdb.setVarXmlIndex(null);
    cdb.setVarFragmentStoreDir(blockingFile);
    cdb.setShadowXmlPath(path.join(dir, 'shadow.xml'));

    const ipcMain = makeIpcMain();
    registerVariableXmlCommandIpc({
        ensureVarFragmentFromBackend: async () => null,
        getBackend: () => ({}),
        ipcMain,
        readVarXmlFragmentFast: async () => ({
            xml: '<var name="age"><labl>Old</labl></var>',
            prefix: '',
            xmlns: '',
        }),
    });

    const result = await ipcMain.handlers.get(IpcInvoke.applyVariableDocCommand)(
        {},
        'age',
        JSON.stringify({ op: 'changeContent', xpath: 'var/labl', value: 'New' })
    );

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'fragment-sync-failed');
    assert.match(result.error, /EEXIST|ENOTDIR/);
    assert.equal(cdb.getVarXmlOverride('age'), null);
});
