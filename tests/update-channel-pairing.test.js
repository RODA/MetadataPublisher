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

test('the macOS lanes publish the update channel, not only the disk image', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const workflows = [
        '.github/workflows/build-binaries.yml',
        '.github/workflows/build-macos-intel.yml',
    ];

    for (const workflow of workflows) {
        const source = fs.readFileSync(path.join(__dirname, '..', workflow), 'utf8');
        // Uploading the disk image alone leaves that architecture without an update
        // channel, which is silent: the build succeeds and updating simply never works.
        assert.match(source, /build\/output\/\*-mac\.zip$/m, `${workflow} should upload the ZIP`);
        assert.match(source, /build\/output\/\*-mac\.yml$/m, `${workflow} should upload the metadata`);
    }
});

test('every platform lane publishes its update channel', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(
        path.join(__dirname, '..', '.github/workflows/build-binaries.yml'),
        'utf8'
    );

    // The channel is configured rather than passed on the command line: the Windows
    // lane runs under PowerShell, which splits -c.publish.channel=... and leaves
    // electron-builder reading the remainder as a config file path.
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    assert.equal(pkg.build.publish.channel, 'latest-x64');
    assert.doesNotMatch(source, /-c\.publish\.channel/,
        'no lane should pass the channel as an argument');

    assert.match(source, /build\/output\/latest\*-linux\.yml/, 'linux should upload its metadata');
    assert.match(source, /build\/output\/latest\*\.yml/, 'windows should upload its metadata');

    // Signing rewrites the installer after its checksum was recorded.
    const signIndex = source.indexOf('Sign Windows artifacts');
    const refreshIndex = source.indexOf('Refresh Windows update metadata');
    const uploadIndex = source.indexOf('Upload Windows files to GitHub release');
    assert.ok(signIndex > 0 && refreshIndex > signIndex && uploadIndex > refreshIndex,
        'the metadata refresh must run after signing and before upload');

    // The refresh helper invokes app-builder directly. Keep it declared here instead
    // of relying on electron-builder to install an internal transitive dependency.
    assert.equal(pkg.devDependencies['app-builder-bin'], '5.0.0-alpha.12');
});

test('the RODA publisher builds and deploys the web portal only', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    const command = pkg.scripts['dist:publishRODA'];
    const publisher = fs.readFileSync(
        path.join(__dirname, '..', 'scripts/publish-web-roda.js'),
        'utf8'
    );

    assert.equal(command, 'npm run build:web && node scripts/publish-web-roda.js');
    assert.doesNotMatch(command, /electron-builder/,
        'publishing the web portal must not build desktop applications');
    assert.match(publisher, /metadata-publisher\/dist\//);
    assert.match(publisher, /'--delete'/);
});

test('Windows and Linux artifacts are named by electron-builder, not renamed after', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

    // The update metadata records the name of the file electron-builder produced, so
    // renaming afterwards would leave the updater pointing at a file that is not there.
    assert.equal(pkg.build.nsis.artifactName, '${productName}_setup_intel.exe');
    assert.equal(pkg.build.portable.artifactName, '${productName}_intel.exe');
    assert.equal(pkg.build.linux.artifactName, '${productName}_intel.${ext}');
});
