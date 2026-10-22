#!/usr/bin/env node
/** Checks the applications actually delivered by Windows and Linux containers. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { verifyPackagedImport } = require('./smoke-packaged-import');
const { resolveAsarPath, packageCandidates } = require('./smoke-packaged-security');
const { installDebianArtifact } = require('./verify-linux-installation');
const output = path.resolve(__dirname, '../build/output');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run = (command, args, cwd) => {
    const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 120000 });
    if (result.error || result.status !== 0) throw new Error(`${command}: ${result.error?.message || result.stderr || result.stdout}`);
};
const find = (root, name) => {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const full = path.join(root, entry.name);
        if (entry.name === name && entry.isFile()) return full;
        if (entry.isDirectory()) { const match = find(full, name); if (match) return match; }
    }
};

async function verifyNativeArtifacts() {
    assert.ok(['win32', 'linux'].includes(process.platform));
    const reference = packageCandidates().find(file => fs.existsSync(file));
    assert.ok(reference, 'Reference unpacked application missing');
    const asarHash = digest(resolveAsarPath(reference));
    const files = fs.readdirSync(output).filter(name => process.platform === 'win32' ? name.endsWith('.exe') : /\.(AppImage|deb)$/.test(name));
    assert.equal(files.length, 2, 'Expected both delivery formats');
    const reports = [];
    for (const name of files) {
        const artifact = path.join(output, name);
        const hash = digest(artifact);
        const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-delivery-'));
        let installed;
        let debian;
        try {
            let executable;
            let selfExtracting = false;
            if (name.endsWith('.AppImage')) {
                fs.chmodSync(artifact, 0o755);
                run(artifact, ['--appimage-extract'], scratch);
                executable = find(path.join(scratch, 'squashfs-root'), 'metadata-publisher');
            } else if (name.endsWith('.deb')) {
                debian = installDebianArtifact(artifact, path.resolve(__dirname, '../build/release-verification'));
                executable = debian.executable;
            } else if (name.includes('_setup_')) {
                installed = path.join(scratch, 'installed');
                run(artifact, ['/S', `/D=${installed}`]);
                executable = find(installed, 'MetadataPublisher.exe');
            } else {
                executable = artifact;
                selfExtracting = true;
            }
            assert.ok(executable, `No app in ${name}`);
            // Extracted Linux containers must retain the Chromium setuid helper.
            if (process.platform === 'linux' && !debian) {
                const sandbox = path.join(path.dirname(executable), 'chrome-sandbox');
                run('sudo', ['chown', 'root:root', sandbox]);
                run('sudo', ['chmod', '4755', sandbox]);
            }
            const report = await verifyPackagedImport(executable, undefined, undefined, { selfExtracting, asarHash });
            assert.equal(report.asarHash, asarHash);
            assert.equal(digest(artifact), hash, 'Delivery file changed during checks');
            reports.push({ artifact, sha256: hash, report, ...(debian ? { installation: debian.receipt } : {}) });
        } finally {
            if (debian) debian.remove();
            if (installed && fs.existsSync(installed)) {
                const uninstall = fs.readdirSync(installed).find(name => /^Uninstall.*\.exe$/i.test(name));
                if (uninstall) run(path.join(installed, uninstall), ['/S']);
            }
            fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
        }
    }
    fs.writeFileSync(path.resolve(__dirname, '../build/release-verification/native-artifacts.json'), JSON.stringify({ ok: true, platform: process.platform, reports }, null, 2));
    console.log(`[verify-native-artifacts] PASS ${files.join(', ')}`);
}
if (require.main === module) verifyNativeArtifacts().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { verifyNativeArtifacts };
