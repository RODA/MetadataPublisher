/** Verifies the preload bridge exposes only the intended sandbox-safe surface. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

const readSource = (relativePath) => {
    return fs.readFileSync(path.join(root, relativePath), 'utf8');
};

test('electron windows use sandboxed isolated preloads', () => {
    const sources = [
        readSource('src/host/electron/mainProcessMainWindow.ts'),
        readSource('src/host/electron/mainProcessAuxiliaryWindows.ts'),
    ].join('\n');

    assert.doesNotMatch(sources, /contextIsolation:\s*false/);
    assert.doesNotMatch(sources, /nodeIntegration:\s*true/);
    assert.doesNotMatch(sources, /sandbox:\s*false/);
    assert.match(sources, /contextIsolation:\s*true/);
    assert.match(sources, /nodeIntegration:\s*false/);
    assert.match(sources, /sandbox:\s*true/);
});

test('preloads stay within sandbox-safe imports', () => {
    const source = [
        readSource('src/preload/preloadMain.ts'),
        readSource('src/preload/preloadPicker.ts'),
        readSource('src/preload/preloadAbout.ts'),
        readSource('src/preload/sandboxBridge.ts'),
    ].join('\n');

    assert.doesNotMatch(source, /from ['"](?:fs|path|os|child_process|events)['"]/);
    assert.doesNotMatch(source, /require\(['"](?:fs|path|os|child_process|events)['"]\)/);
    assert.doesNotMatch(source, /\b__dirname\b/);
    const processAccesses = [...source.matchAll(/\bprocess\.([A-Za-z]+)/g)]
        .map((match) => match[1]);
    assert.deepEqual(
        [...new Set(processAccesses)].sort(),
        ['contextIsolated', 'sandboxed']
    );
});

test('main renderer installs app client transport before loading the app graph', () => {
    const bootstrap = readSource('src/renderer/main/mainBootstrap.ts');
    const buildScript = readSource('scripts/build-renderer.js');

    const installIndex = bootstrap.indexOf('installRendererAppClientBridgeTransport()');
    const importIndex = bootstrap.indexOf("import('./mainApp')");

    assert.ok(installIndex >= 0);
    assert.ok(importIndex > installIndex);
    assert.match(buildScript, /entry:\s*'src\/renderer\/main\/mainBootstrap\.ts'/);
});
