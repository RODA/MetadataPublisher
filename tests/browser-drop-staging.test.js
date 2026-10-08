/** Verifies that browser drag-and-drop bytes use the WebR virtual filesystem. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { writeDroppedFile } = require('../dist/renderer/main/browserUtils');
const fsMock = require('../dist/modules/storage/fsMock');

test('browser dropped files are staged under the WebR-synchronized virtual path', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const filePath = await writeDroppedFile('/virtual/drops', 'study.sav', bytes);

    assert.match(filePath, /^\/virtual\/drops\/dropped-\d+-\d+-study\.sav$/);
    assert.deepEqual(await fsMock.promises.readFile(filePath), bytes);

    await fsMock.promises.unlink(filePath);
});
