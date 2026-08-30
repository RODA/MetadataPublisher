/** Verifies Windows packaging publishes named executables without a ZIP wrapper. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const script = fs.readFileSync(
    path.resolve(__dirname, '../scripts/rename-binaries-windows.ps1'),
    'utf8'
);
const workflows = [
    '.github/workflows/build-binaries.yml',
    '.github/workflows/build-windows-intel.yml',
].map((file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'));

test('publishes both Windows executables without staging or archiving win-unpacked', () => {
    // electron-builder emits the published names directly now, so the script no longer
    // renames; what it must still avoid is staging or archiving the unpacked build.
    const packageJson = JSON.parse(fs.readFileSync(
        path.resolve(__dirname, '../package.json'),
        'utf8'
    ));
    assert.equal(packageJson.build.nsis.artifactName, '${productName}_setup_intel.exe');
    assert.equal(packageJson.build.portable.artifactName, '${productName}_intel.exe');

    assert.doesNotMatch(script, /win-unpacked/);
    assert.doesNotMatch(script, /\.zip/);
    assert.doesNotMatch(script, /Compress-Archive|CreateFromDirectory/);
});

test('the Windows cleanup keeps the update channel', () => {
    // Deleting these was why Windows had no update channel at all.
    assert.match(script, /latest\*\.yml/);
    assert.match(script, /setup\*\.exe\.blockmap/);
});

test('Windows release uploads carry the executables and the update channel', () => {
    for (const workflow of workflows) {
        assert.match(workflow, /build\/output\/\*\.exe$/m);
        assert.match(workflow, /build\/output\/latest\*\.yml/);
        // No ZIP wrapper on Windows: the installer is what the updater downloads.
        assert.doesNotMatch(workflow, /build\/output\/\*\.zip/);
    }
});
