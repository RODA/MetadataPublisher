/** Verifies atomic settings persistence and recovery from invalid files. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { writeSettingsFileAtomic } = require('../dist/modules/settings');

test('settings files are replaced atomically', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-settings-'));
    const filePath = path.join(dir, 'settings.json');
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
    await fs.promises.writeFile(filePath, '{"old":true}', 'utf8');

    writeSettingsFileAtomic(filePath, { next: true });

    assert.deepEqual(JSON.parse(await fs.promises.readFile(filePath, 'utf8')), { next: true });
    assert.deepEqual((await fs.promises.readdir(dir)).sort(), ['settings.json']);
});

test('failed atomic settings replacement removes temporary output', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-settings-failure-'));
    const targetDirectory = path.join(dir, 'settings.json');
    await fs.promises.mkdir(targetDirectory);
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));

    assert.throws(() => writeSettingsFileAtomic(targetDirectory, { next: true }));
    assert.deepEqual(await fs.promises.readdir(dir), ['settings.json']);
    assert.equal((await fs.promises.stat(targetDirectory)).isDirectory(), true);
});
