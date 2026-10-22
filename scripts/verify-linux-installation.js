#!/usr/bin/env node
/** Exercise Debian maintainer scripts only on disposable GitHub-hosted runners. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function installDebianArtifact(artifact, evidence) {
    assert.equal(process.platform, 'linux');
    assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Package installation requires a disposable CI runner');
    assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Do not alter a persistent/self-hosted machine');
    fs.mkdirSync(evidence, { recursive: true });
    const log = path.join(evidence, 'debian-installation.log');
    const run = (command, args, allowFailure = false) => {
        const result = spawnSync(command, args, { encoding: 'utf8', timeout: 180000,
            env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } });
        fs.appendFileSync(log, `${command} ${args.join(' ')}\n${result.stdout || ''}${result.stderr || ''}\n`);
        if (result.error || (!allowFailure && result.status !== 0)) {
            throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
        }
        return result;
    };
    const field = name => run('dpkg-deb', ['--field', artifact, name]).stdout.trim();
    const name = field('Package');
    assert.equal(name, 'metadata-publisher');
    assert.equal(field('Architecture'), 'amd64');
    const version = field('Version');
    const status = () => run('dpkg-query', ['--show', '--showformat=${Status}', name], true).stdout.trim();
    assert.notEqual(status(), 'install ok installed', 'Refusing to replace an existing application');
    const receipt = { package: name, version, installed: false, removed: false };
    const receiptPath = path.join(evidence, 'debian-installation.json');
    const saveReceipt = () => fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const existsIncludingDanglingLink = file => {
        try { fs.lstatSync(file); return true; }
        catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    };
    const remove = () => {
        run('sudo', ['-n', 'apt-get', 'purge', '-y', name]);
        assert.notEqual(status(), 'install ok installed');
        for (const file of [receipt.executable, receipt.command, receipt.desktop, ...(receipt.icons || [])].filter(Boolean)) {
            assert.equal(existsIncludingDanglingLink(file), false, `Package removal left ${file}`);
        }
        receipt.removed = true;
        saveReceipt();
    };
    try {
        run('sudo', ['-n', 'apt-get', 'install', '-y', artifact]);
        assert.equal(status(), 'install ok installed');
        assert.equal(run('dpkg-query', ['--show', '--showformat=${Version}', name]).stdout.trim(), version);
        const files = run('dpkg-query', ['--listfiles', name]).stdout.trim().split('\n');
        const executables = files.filter(file => /^\/opt\/[^/]+\/metadata-publisher$/.test(file));
        const desktops = files.filter(file => /^\/usr\/share\/applications\/[^/]+\.desktop$/.test(file));
        assert.equal(executables.length, 1);
        assert.equal(desktops.length, 1);
        receipt.executable = executables[0];
        receipt.command = '/usr/bin/metadata-publisher';
        receipt.desktop = desktops[0];
        fs.accessSync(receipt.executable, fs.constants.X_OK);
        assert.equal(fs.realpathSync(receipt.command), fs.realpathSync(receipt.executable));
        run('desktop-file-validate', [receipt.desktop]);
        const desktop = fs.readFileSync(receipt.desktop, 'utf8');
        const entry = key => desktop.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1];
        assert.equal(entry('Type'), 'Application');
        assert.equal(entry('Name'), 'MetadataPublisher');
        assert.ok([`${receipt.executable} %U`, `"${receipt.executable}" %U`].includes(entry('Exec')),
            'Desktop entry must launch the installed application');
        assert.equal(entry('Icon'), 'metadata-publisher');
        receipt.icons = files.filter(file => /^\/usr\/share\/icons\/hicolor\/[^/]+\/apps\/metadata-publisher\.png$/.test(file));
        assert.ok(receipt.icons.length > 0, 'Installed desktop icons missing');
        for (const icon of receipt.icons) assert.ok(fs.statSync(icon).size > 0);
        assert.equal(run('dpkg', ['--verify', name]).stdout.trim(), '', 'Installed package file checksums differ');
        receipt.installed = true;
        saveReceipt();
        return { executable: receipt.executable, receipt, remove };
    } catch (error) {
        receipt.error = error.message;
        saveReceipt();
        try { remove(); } catch (cleanup) { receipt.cleanupError = cleanup.message; saveReceipt(); }
        throw error;
    }
}

module.exports = { installDebianArtifact };
