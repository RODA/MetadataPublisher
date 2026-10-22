const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { planArtifacts } = require('../scripts/verify-macos-artifacts');

function fixture(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-release-gate-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const file = name => path.join(directory, name);
    const dmg = file('MetadataPublisher_silicon.dmg');
    const zip = file('MetadataPublisher-1.0.9-arm64-mac.zip');
    const channel = file('latest-arm64-mac.yml');
    fs.writeFileSync(dmg, 'dmg'); fs.writeFileSync(zip, 'zip'); fs.writeFileSync(`${zip}.blockmap`, 'map');
    const hash = createHash('sha512').update('zip').digest('base64');
    fs.writeFileSync(channel, `version: 1.0.9\nfiles:\n  - url: ${path.basename(zip)}\n    size: 3\n    sha512: ${hash}\n`);
    return { dmg, zip, channel, updates: [channel, zip, `${zip}.blockmap`] };
}

test('publication pairs architecture and checks updater bytes before launching', t => {
    const f = fixture(t);
    assert.equal(planArtifacts([f.dmg], f.updates)[0].arch, 'arm64');
    fs.writeFileSync(f.zip, 'changed after testing');
    assert.throws(() => planArtifacts([f.dmg], f.updates), /checksum mismatch/);
});

test('publication rejects missing channels, wrong architecture and stray upload files', t => {
    const f = fixture(t);
    assert.throws(() => planArtifacts([f.dmg], []), /Unpaired upload artifact/);
    assert.throws(() => planArtifacts([f.dmg.replace('_silicon', '_intel')], f.updates), /No matching DMG/);
    assert.throws(() => planArtifacts([f.dmg], [...f.updates, '/extra.zip']), /Unpaired upload artifact/);
    assert.throws(() => planArtifacts([f.dmg], f.updates.filter(x => !x.endsWith('.blockmap'))), /Missing ZIP blockmap/);
});
