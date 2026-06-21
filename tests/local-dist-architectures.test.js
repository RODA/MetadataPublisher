/** Verifies local packaging remains ARM-only while CI retains explicit Intel lanes. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const dispatcher = fs.readFileSync(path.join(root, 'scripts/dist-dispatch.js'), 'utf8');
const combinedWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/build-binaries.yml'),
    'utf8'
);

test('local macOS packaging targets Apple Silicon only', () => {
    assert.deepEqual(packageJson.build.mac.target.arch, ['arm64']);
    assert.match(dispatcher, /builderArgs\.unshift\('--mac', '--arm64'\)/);
    assert.doesNotMatch(dispatcher, /process\.arch\s*===\s*['"]arm64['"]/);
});

test('GitHub Actions keeps its explicit macOS Intel build', () => {
    assert.match(combinedWorkflow, /electron-builder --mac dmg --x64 --publish never/);
});
