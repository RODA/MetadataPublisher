/** Verifies Windows packaging publishes renamed executables without a ZIP wrapper. */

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

test('renames both Windows executables without staging or archiving win-unpacked', () => {
    assert.match(script, /Rename-ArtifactFile -OriginalPath \$installerOriginalFile/);
    assert.match(script, /Rename-ArtifactFile -OriginalPath \$portableOriginalFile/);
    assert.doesNotMatch(script, /win-unpacked/);
    assert.doesNotMatch(script, /\.zip/);
    assert.doesNotMatch(script, /Compress-Archive|CreateFromDirectory/);
});

test('Windows release uploads contain executables only', () => {
    for (const workflow of workflows) {
        assert.match(workflow, /files=\(build\/output\/\*\.exe\)/);
        assert.doesNotMatch(workflow, /build\/output\/\*\.zip/);
    }
});
