/** Verifies source and temporary path resolution for codebook sessions. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createStableImportSource,
    isPathInsideDirectory,
    makeStableImportCopyPath,
} = require('../dist/modules/metadata/io/codebookPaths');

test('stable import paths preserve the source file extension', () => {
    assert.match(makeStableImportCopyPath('/user-data', '/drop/study.sav'), /\.import\.sav$/);
    assert.match(makeStableImportCopyPath('/user-data', '/drop/study.xml'), /\.import\.xml$/);
});

test('temporary path detection rejects sibling directory prefixes', () => {
    assert.equal(isPathInsideDirectory('/tmp/drop/study.sav', '/tmp/drop'), true);
    assert.equal(isPathInsideDirectory('/tmp/drop-old/study.sav', '/tmp/drop'), false);
    assert.equal(isPathInsideDirectory('/tmp/drop', '/tmp/drop'), true);
});

test('stable import copies preserve bytes and extension for ephemeral files', async (t) => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-stable-import-'));
    const dropDir = path.join(tmp, 'drop');
    const userDataDir = path.join(tmp, 'user-data');
    const sourcePath = path.join(dropDir, 'study.sav');
    await fs.promises.mkdir(dropDir, { recursive: true });
    await fs.promises.writeFile(sourcePath, Buffer.from([0, 1, 2, 255]));
    t.after(() => fs.promises.rm(tmp, { recursive: true, force: true }));

    const result = await createStableImportSource({ hostFilePath: sourcePath, dropTempDir: dropDir, userDataDir });

    assert.equal(result.copied, true);
    assert.match(result.stableSourcePath, /\.import\.sav$/);
    assert.deepEqual(await fs.promises.readFile(result.stableSourcePath), Buffer.from([0, 1, 2, 255]));
});
