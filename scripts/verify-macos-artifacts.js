#!/usr/bin/env node
/** Verify the exact disk images and updater archives that publication will upload. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');
const { productDmgPaths, updateChannelPaths } = require('./artifact-paths');
const { verifyPackagedImport } = require('./smoke-packaged-import');

const digest = (file, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(fs.readFileSync(file)).digest(encoding);
const run = (command, args) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120000 });
    if (result.error || result.status !== 0) throw new Error(`${command}: ${result.error?.message || result.stderr}`);
    return result.stdout;
};

async function detachReadOnlyImage(mount) {
    // Electron helpers can briefly hold the verifier's private read-only mount.
    for (const delay of [250, 500, 1000, 2000]) {
        try {
            run('hdiutil', ['detach', mount]);
            return;
        } catch (error) {
            if (!/resource busy/i.test(error.message)) throw error;
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    run('hdiutil', ['detach', mount, '-force']);
}

function planArtifacts(dmgs, updates) {
    assert.ok(dmgs.length, 'No disk images to verify');
    const plans = [];
    const covered = new Set();
    for (const channel of updates.filter(file => file.endsWith('-mac.yml'))) {
        const metadata = yaml.load(fs.readFileSync(channel, 'utf8'));
        const arch = /^latest-(arm64|x64)-mac\.yml$/.exec(path.basename(channel))?.[1];
        assert.ok(arch, `Unrecognized update channel: ${channel}`);
        const dmg = dmgs.find(file => path.basename(file).endsWith(arch === 'arm64' ? '_silicon.dmg' : '_intel.dmg'));
        assert.ok(dmg, `No matching DMG for ${arch}`);
        const entries = metadata.files?.filter(entry => entry.url?.endsWith('.zip')) || [];
        assert.equal(entries.length, 1, `Expected one updater ZIP in ${channel}`);
        const entry = entries[0];
        assert.equal(path.basename(entry.url), entry.url, 'Updater ZIP must be a local basename');
        const zip = path.join(path.dirname(channel), entry.url);
        assert.ok(updates.includes(zip), `Updater ZIP is not in upload set: ${zip}`);
        assert.equal(digest(zip, 'sha512', 'base64'), entry.sha512, 'Updater ZIP checksum mismatch');
        assert.equal(fs.statSync(zip).size, entry.size, 'Updater ZIP size mismatch');
        if (metadata.path) assert.equal(metadata.path, entry.url);
        if (metadata.sha512) assert.equal(metadata.sha512, entry.sha512);
        assert.ok(updates.includes(`${zip}.blockmap`), `Missing ZIP blockmap: ${zip}`);
        plans.push({ arch, dmg, zip, version: metadata.version });
        covered.add(dmg); covered.add(zip); covered.add(`${zip}.blockmap`); covered.add(channel);
    }
    for (const file of [...dmgs, ...updates]) assert.ok(covered.has(file), `Unpaired upload artifact: ${file}`);
    return plans;
}

async function verifyMacArtifacts(dmgs = productDmgPaths(), updates = updateChannelPaths()) {
    assert.equal(process.platform, 'darwin', 'macOS artifacts must be verified on macOS');
    const plans = planArtifacts(dmgs, updates);
    const hashes = Object.fromEntries([...dmgs, ...updates].map(file => [file, digest(file)]));
    const reports = [];
    for (const plan of plans) {
        const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-artifact-'));
        const mount = path.join(scratch, 'mounted');
        fs.mkdirSync(mount);
        let mounted = false;
        try {
            run('hdiutil', ['attach', plan.dmg, '-readonly', '-nobrowse', '-mountpoint', mount]);
            mounted = true;
            let dmgReport;
            try {
                dmgReport = await verifyPackagedImport(path.join(mount, 'MetadataPublisher.app'));
            } finally {
                await detachReadOnlyImage(mount);
                mounted = false;
            }
            assert.equal(dmgReport.arch, plan.arch);
            assert.equal(dmgReport.version, plan.version);
            const extracted = path.join(scratch, 'updater');
            run('ditto', ['-x', '-k', plan.zip, extracted]);
            const zipReport = await verifyPackagedImport(path.join(extracted, 'MetadataPublisher.app'));
            assert.equal(zipReport.arch, plan.arch);
            assert.equal(zipReport.version, plan.version);
            assert.equal(zipReport.asarHash, dmgReport.asarHash, 'DMG and updater application code differ');
            reports.push({ ...plan, dmgReport, zipReport });
        } finally {
            if (!mounted) fs.rmSync(scratch, { recursive: true, force: true });
        }
    }
    for (const [file, expected] of Object.entries(hashes)) assert.equal(digest(file), expected, `Artifact changed during verification: ${file}`);
    const reportPath = path.resolve(__dirname, '../build/release-verification/macos-artifacts.json');
    fs.writeFileSync(reportPath, JSON.stringify({ ok: true, hashes, reports }, null, 2));
    console.log(`[verify-macos-artifacts] PASS ${plans.length} architecture(s); ${reportPath}`);
    return hashes;
}

if (require.main === module) verifyMacArtifacts().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { planArtifacts, verifyMacArtifacts };
