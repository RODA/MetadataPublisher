/** Verifies fragment persistence, ordering, replacement, and cleanup. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const {
    ensureVarFragmentStoreComplete,
    setVarFragmentOrderAndPersistVoid,
} = require('../dist/modules/metadata/fragments/varFragmentStore');

test('variable fragment order remains unchanged when persistence fails', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-var-order-'));
    const blockingFile = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(async () => {
        cdb.setVarFragmentStoreDir(null);
        await fs.promises.rm(dir, { recursive: true, force: true });
    });

    cdb.setVarFragmentStoreDir(blockingFile);
    cdb.setVarFragmentOrder(['v1', 'v2']);

    await assert.rejects(
        setVarFragmentOrderAndPersistVoid(['v2', 'v1']),
        /EEXIST|ENOTDIR/
    );
    assert.deepEqual(cdb.getVarFragmentOrder(), ['v1', 'v2']);
});

test('variable fragment write queue recovers after reporting a failed write', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-var-order-recovery-'));
    const blockingFile = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(async () => {
        cdb.setVarFragmentStoreDir(null);
        await fs.promises.rm(dir, { recursive: true, force: true });
    });

    cdb.setVarFragmentStoreDir(blockingFile);
    await assert.rejects(setVarFragmentOrderAndPersistVoid(['v1']));

    cdb.setVarFragmentStoreDir(dir);
    await setVarFragmentOrderAndPersistVoid(['v2']);

    assert.deepEqual(cdb.getVarFragmentOrder(), ['v2']);
    assert.equal(
        await fs.promises.readFile(path.join(dir, 'vars.index.json'), 'utf8'),
        '["v2"]'
    );
});

test('fragment-store completion reports write failures instead of returning success', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-fragment-complete-'));
    const sourcePath = path.join(dir, 'source.xml');
    const blockingFile = path.join(dir, 'not-a-directory');
    const xml = '<codeBook><dataDscr><var name="v1"/></dataDscr></codeBook>';
    await fs.promises.writeFile(sourcePath, xml, 'utf8');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(async () => {
        cdb.setLoadedCodebookSourcePath(null);
        cdb.setVarFragmentStoreDir(null);
        cdb.setVarXmlIndex(null);
        cdb.clearVarXmlFragments();
        await fs.promises.rm(dir, { recursive: true, force: true });
    });

    const start = xml.indexOf('<var name="v1"');
    cdb.setLoadedCodebookSourcePath(sourcePath);
    cdb.setVarFragmentStoreDir(blockingFile);
    cdb.setVarXmlIndex({
        filePath: sourcePath,
        xmlns: '',
        vars: new Map([['v1', {
            start,
            end: xml.indexOf('/>', start) + 2,
            prefix: '',
        }]]),
        ready: true,
        stop: () => {},
    });

    const result = await ensureVarFragmentStoreComplete();

    assert.equal(result.ok, false);
    assert.match(result.error, /^fragment-store-write-failed:/);
    assert.match(result.error, /EEXIST|ENOTDIR/);
});
