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
    // Both a disk image and the updater ZIP are built, so the targets are a list.
    const macTargets = packageJson.build.mac.target;
    assert.ok(Array.isArray(macTargets), 'mac targets should be a list');
    assert.deepEqual(macTargets.map((entry) => entry.target).sort(), ['dmg', 'zip']);
    for (const entry of macTargets) {
        assert.deepEqual(entry.arch, ['arm64'], `${entry.target} should be arm64 only`);
    }
    assert.match(dispatcher, /builderArgs\.unshift\('--mac', '--arm64'\)/);
    assert.doesNotMatch(dispatcher, /process\.arch\s*===\s*['"]arm64['"]/);
});

test('GitHub Actions keeps its explicit macOS Intel build', () => {
    assert.match(combinedWorkflow, /electron-builder --mac dmg zip --x64 --publish never/);
});

test('each macOS lane publishes its own update channel', () => {
    // electron-builder only puts an architecture in the update metadata name on Linux,
    // so without distinct channels the two macOS builds overwrite each other's metadata.
    // x64 is the configured default; only the local Apple Silicon build overrides it,
    // and it does so through a direct spawn rather than a shell.
    assert.match(dispatcher, /-c\.publish\.channel=latest-arm64/);
    assert.doesNotMatch(combinedWorkflow, /-c\.publish\.channel/);
});
