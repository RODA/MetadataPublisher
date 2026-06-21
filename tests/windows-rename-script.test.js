/** Verifies Windows packaging stages the unpacked app without renaming a potentially locked directory. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const script = fs.readFileSync(
    path.resolve(__dirname, '../scripts/rename-binaries-windows.ps1'),
    'utf8'
);

test('copies win-unpacked into the public archive directory', () => {
    assert.match(script, /Copy-Item\s+-LiteralPath\s+\$sourceUnpackedDir\s+-Destination\s+\$finalDirPath/);
    assert.doesNotMatch(script, /Rename-Item\s+-LiteralPath\s+\$sourceUnpackedDir/);
});

test('sets hidden attributes without the PowerShell provider attribute setter', () => {
    assert.match(script, /\[System\.IO\.File\]::SetAttributes/);
    assert.doesNotMatch(script, /Set-ItemProperty[^\r\n]+-Name\s+Attributes/);
});

test('archives hidden runtime files through the .NET ZIP API', () => {
    assert.match(script, /\[System\.IO\.Compression\.ZipFile\]::CreateFromDirectory/);
    assert.doesNotMatch(script, /^\s*Compress-Archive\b/m);
});
