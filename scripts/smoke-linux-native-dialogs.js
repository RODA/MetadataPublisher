#!/usr/bin/env node
/** Real Xfce launcher/GTK dialogs; no Electron dialog mocks or renderer injection. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { installDebianArtifact } = require('./verify-linux-installation');

const root = path.resolve(__dirname, '..');
const evidence = path.join(root, 'build/release-verification/linux-gui');
const originalFixture = path.join(root, 'tests/fixtures/runtime-parity/study.xml');
const fixture = path.join(evidence, 'source.xml');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = (command, args, optional = false, env = process.env) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120000, env });
    fs.appendFileSync(path.join(evidence, 'commands.log'), `${command} ${JSON.stringify(args)}\n${result.stdout || ''}${result.stderr || ''}\n`);
    if (result.error || (!optional && result.status !== 0)) throw new Error(`${command}: ${result.error?.message || result.stderr || result.stdout}`);
    return result.stdout.trim();
};
const xdo = (...args) => run('xdotool', args);
const windows = name => run('xdotool', ['search', '--onlyvisible', '--name', `^${name}$`], true).split('\n').filter(Boolean);
const waitFor = async (read, description, timeout = 60000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { const result = read(); if (result) return result; await delay(200); }
    throw new Error(`Timed out: ${description}`);
};
const screenshot = name => run('import', ['-window', 'root', path.join(evidence, `${name}.png`)]);
const key = (...keys) => xdo('key', '--clearmodifiers', ...keys);
const type = value => xdo('type', '--clearmodifiers', '--delay', '15', value);
const activate = id => xdo('windowactivate', '--sync', id);

async function main() {
    assert.equal(process.platform, 'linux');
    assert.notEqual(process.getuid(), 0, 'Permission-denial checks must run as an ordinary user');
    fs.mkdirSync(evidence, { recursive: true });
    // The shared legacy fixture contains an XML declaration inside one variable
    // fragment. Use a well-formed copy without changing its data or metadata;
    // saved GUI output is parsed strictly by the independent R verifier.
    const originalFixtureHash = hash(originalFixture);
    fs.writeFileSync(fixture, '<?xml version="1.0" encoding="UTF-8"?>\n' +
        fs.readFileSync(originalFixture, 'utf8').replace(/<\?xml\b[^?]*\?>/g, ''));
    const artifact = path.resolve(process.argv[2]);
    const artifactHash = hash(artifact);
    const fixtureHash = hash(fixture);
    const installed = installDebianArtifact(artifact, evidence);
    const report = { ok: false, artifact, artifactHash, steps: [], installation: installed.receipt };
    const output = path.join(evidence, 'saved-documents');
    const protectedDirectory = path.join(output, 'permission-test');
    fs.mkdirSync(protectedDirectory, { recursive: true });
    const config = path.join(evidence, 'config');
    fs.mkdirSync(path.join(config, 'MetadataPublisher'), { recursive: true });
    fs.writeFileSync(path.join(config, 'MetadataPublisher/settings.json'), JSON.stringify({ language: 'en' }));
    const env = { ...process.env, XDG_CONFIG_HOME: config, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.MP_UNATTENDED;
    delete env.MP_PACKAGED_IMPORT_CONFIG;
    delete env.MP_PACKAGED_SECURITY_SMOKE_OUTPUT;
    const log = fs.openSync(path.join(evidence, 'desktop.log'), 'a');
    const manager = spawn('xfwm4', ['--compositor=off', '--sm-client-disable'], { env, stdio: ['ignore', log, log] });
    let finder;
    let mainWindow;
    const openTitle = 'Load a dataset or a metadata file';
    const saveTitle = 'Save codebook as DDI XML';
    const openDialog = async (accelerator, title) => {
        activate(mainWindow); key(accelerator);
        const dialog = await waitFor(() => windows(title)[0], title);
        activate(dialog); await delay(300);
        return dialog;
    };
    const dismiss = async title => { key('Escape'); await waitFor(() => windows(title).length === 0, `close ${title}`); };
    const enterPath = async (file, title, dialog, screenshotName) => {
        // Paste the path as one edit so GTK completion cannot alter it between keystrokes.
        const clipboard = spawnSync('xclip', ['-selection', 'clipboard', '-in'], {
            input: file, stdio: ['pipe', 'ignore', 'ignore'], timeout: 5000,
        });
        assert.equal(clipboard.status, 0, 'Copy the file path to the X11 clipboard');
        key('ctrl+a', 'ctrl+v');
        await delay(1000);
        screenshot(screenshotName);
        key('Return');
        await delay(1500);
        // GTK can consume the first Return to finish path completion.
        if (windows(title).includes(dialog) && xdo('getactivewindow') === dialog) key('Return');
        await waitFor(() => !windows(title).includes(dialog), `accept ${title}`);
    };
    const chooseFile = async file => {
        const dialog = await openDialog('ctrl+l', openTitle);
        key('ctrl+l');
        await delay(300);
        await enterPath(file, openTitle, dialog, 'open-path');
        await delay(1500);
    };
    const saveAs = async file => {
        const dialog = await openDialog('ctrl+shift+s', saveTitle);
        await enterPath(file, saveTitle, dialog, 'save-path');
        await waitFor(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('</codeBook>'), 'complete saved XML');
        await delay(500);
    };
    const verify = file => {
        const runtime = path.join(path.dirname(installed.executable), 'resources/R-runtime');
        run(path.join(runtime, 'bin/R'), ['--vanilla', '--slave', '-f', path.join(root, 'tests/gui-saved-document.R'), '--args', fixture, file], false,
            { ...env, R_HOME: runtime, R_LIBS_USER: path.join(runtime, 'library'), R_LIBS_SITE: path.join(runtime, 'library') });
    };
    try {
        await waitFor(() => {
            assert.equal(manager.exitCode, null, 'Window manager exited during startup');
            return /window id #/.test(run('xprop', ['-root', '_NET_SUPPORTING_WM_CHECK'], true));
        }, 'window manager readiness', 20000);
        finder = spawn('xfce4-appfinder', [], { env, stdio: ['ignore', log, log] });
        const finderWindow = await waitFor(() => windows('Application Finder')[0], 'Xfce application launcher');
        activate(finderWindow); type('MetadataPublisher'); await delay(700); screenshot('01-launcher'); key('Return');
        mainWindow = await waitFor(() => windows('MetadataPublisher')[0], 'application launched from registered desktop entry');
        await delay(5000);
        screenshot('02-application');
        report.steps.push('xfce-application-launcher');

        await openDialog('ctrl+l', openTitle); screenshot('03-native-open'); await dismiss(openTitle);
        report.steps.push('native-open-cancel-empty');
        await chooseFile(fixture);
        screenshot('04-loaded-document');
        await openDialog('ctrl+shift+s', saveTitle); screenshot('05-native-save'); await dismiss(saveTitle);
        assert.equal(hash(fixture), fixtureHash);
        report.steps.push('native-save-as-cancel-preserves-source');
        const first = path.join(output, 'first.xml');
        await saveAs(first); verify(first);
        report.steps.push('native-open-save-as-preserves-all-fixture-values-and-metadata');

        await openDialog('ctrl+l', openTitle); await dismiss(openTitle);
        const saved = path.join(protectedDirectory, 'saved.xml');
        await saveAs(saved); verify(saved);
        report.steps.push('native-open-cancel-preserves-loaded-document');
        const savedHash = hash(saved);
        fs.chmodSync(protectedDirectory, 0o555);
        activate(mainWindow); key('ctrl+s');
        // GTK showErrorBox uses Error as its window title; the content says Export failed.
        const error = await waitFor(() => windows('Error')[0], 'real filesystem permission error');
        screenshot('06-permission-denied');
        assert.equal(hash(saved), savedHash, 'Failed Save must not damage the previous file');
        assert.deepEqual(fs.readdirSync(protectedDirectory), ['saved.xml'], 'Failed Save must not leave partial files');
        activate(error); key('Return');
        await waitFor(() => windows('Error').length === 0, 'dismiss permission error');
        fs.chmodSync(protectedDirectory, 0o755);
        const previous = fs.statSync(saved).mtimeMs;
        activate(mainWindow); key('ctrl+s');
        await waitFor(() => fs.statSync(saved).mtimeMs > previous, 'successful Save retry'); verify(saved);
        report.steps.push('permission-denial-preserves-file-and-save-retry-succeeds');

        await delay(500); activate(mainWindow); key('ctrl+w'); await delay(500);
        await chooseFile(saved);
        const reopened = path.join(output, 'reopened.xml');
        await saveAs(reopened); verify(reopened); screenshot('07-reopened');
        report.steps.push('native-picker-reopen-preserves-values-labels-missingness');
        assert.equal(hash(fixture), fixtureHash);
        assert.equal(hash(artifact), artifactHash);
        assert.equal(hash(originalFixture), originalFixtureHash);
        activate(mainWindow); key('alt+F4');
        await waitFor(() => windows('MetadataPublisher').length === 0, 'application exit');
        report.ok = true;
    } catch (error) {
        report.error = error.stack || String(error);
        for (const [command, args] of [
            ['xdotool', ['getactivewindow', 'getwindowname']],
            ['df', ['-h', evidence]],
            ['du', ['-h', '--max-depth=1', evidence]],
            ['tail', ['-c', '2000', path.join(evidence, 'desktop.log')]],
        ]) {
            const diagnostic = spawnSync(command, args, { encoding: 'utf8', timeout: 5000 });
            console.error(diagnostic.stdout || diagnostic.stderr);
        }
        try {
            screenshot('failure');
            const ocr = spawnSync('tesseract', [path.join(evidence, 'failure.png'), 'stdout'], { encoding: 'utf8', timeout: 10000 });
            if (ocr.stdout) console.error(ocr.stdout);
        } catch {}
        throw error;
    } finally {
        fs.chmodSync(protectedDirectory, 0o755);
        // Every app in this disposable X session belongs to this test. Close it
        // before removing the package, even if a modal dialog is still open.
        run('pkill', ['-f', `^${installed.executable}`], true);
        finder?.kill(); manager.kill(); fs.closeSync(log);
        try { installed.remove(); }
        catch (error) { report.ok = false; report.cleanupError = error.message; throw error; }
        finally { fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2)); }
    }
    console.log('[linux-gui] PASS actual launcher, GTK dialogs, cancellation, permission failure, retry and reopen.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
