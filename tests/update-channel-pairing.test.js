/** Verifies each update channel is rebuilt from the application of its own architecture. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { archForChannelMetadata } = require('../scripts/artifact-paths');

test('an update channel names the architecture it belongs to', () => {
    assert.equal(archForChannelMetadata('/out/latest-arm64-mac.yml'), 'arm64');
    assert.equal(archForChannelMetadata('/out/latest-x64-mac.yml'), 'x64');
    assert.equal(archForChannelMetadata('/out/latest-universal-mac.yml'), 'universal');
});

test('an unrecognized metadata name yields no architecture', () => {
    // Better to skip a channel than to rebuild it from whichever application is around:
    // that would put one architecture's binary in the other architecture's update.
    assert.equal(archForChannelMetadata('/out/latest-mac.yml'), null);
    assert.equal(archForChannelMetadata('/out/latest.yml'), null);
    assert.equal(archForChannelMetadata('/out/latest-linux.yml'), null);
});

test('the staple step pairs channels with applications rather than taking the first', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'scripts/macos-notarization.js'),
        'utf8'
    );

    assert.match(source, /productAppPathForArch\(arch\)/);
    assert.doesNotMatch(source, /const appPath = appPaths\[0\]/);
});
