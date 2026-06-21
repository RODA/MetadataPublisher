/** Verifies safe staging of sandboxed drag-and-drop file bytes. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { writeDroppedFile } = require('../dist/library/utils');

test('concurrent dropped files with the same name use independent staging paths', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-drop-write-'));
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));

    const [first, second] = await Promise.all([
        writeDroppedFile(dir, 'study.sav', new Uint8Array([1, 2, 3])),
        writeDroppedFile(dir, 'study.sav', new Uint8Array([4, 5, 6])),
    ]);

    assert.notEqual(first, second);
    assert.deepEqual(await fs.promises.readFile(first), Buffer.from([1, 2, 3]));
    assert.deepEqual(await fs.promises.readFile(second), Buffer.from([4, 5, 6]));
});

test('dropped-file directory creation failures reject explicitly', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-drop-write-failure-'));
    const blockingFile = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockingFile, 'block mkdir', 'utf8');
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));

    await assert.rejects(
        writeDroppedFile(path.join(blockingFile, 'child'), 'study.sav', new Uint8Array([1])),
        /ENOTDIR/
    );
});
