#!/usr/bin/env node
/** Launches a packaged app and verifies ASAR contents, sandboxing, and preload isolation. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const asar = require('@electron/asar');

const rootDir = path.resolve(__dirname, '..');

const LAUNCH_TIMEOUT_MS = Number(process.env.MP_PACKAGED_SECURITY_SMOKE_TIMEOUT_MS) || 60000;

const normalizeAsarEntry = (entry) => {
    // @electron/asar uses the host path separator when listing an archive, even
    // though the package contents are logically platform-independent paths.
    return String(entry).replace(/^[/\\]+/, '').replace(/\\/g, '/');
};

const toAsarLookupPath = (relativePath, separator = path.sep) => {
    return String(relativePath).split('/').join(separator);
};

const packageCandidates = () => {
    if (process.platform === 'darwin') {
        const archDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
        return [
            path.join(rootDir, 'build/output', archDir, 'MetadataPublisher.app'),
            path.join(rootDir, 'build/output/mac', 'MetadataPublisher.app'),
            path.join(rootDir, 'build/output/mac-arm64', 'MetadataPublisher.app'),
        ];
    }
    if (process.platform === 'win32') {
        return [
            path.join(rootDir, 'build/output/win-unpacked/MetadataPublisher.exe'),
        ];
    }
    return [
        path.join(rootDir, 'build/output/linux-unpacked/metadata-publisher'),
        path.join(rootDir, 'build/output/linux-arm64-unpacked/metadata-publisher'),
    ];
};

const resolvePackageTarget = () => {
    const explicit = process.argv[2] ? path.resolve(process.argv[2]) : '';
    const candidates = explicit ? [explicit] : packageCandidates();
    const target = candidates.find((candidate) => fs.existsSync(candidate));
    if (!target) {
        throw new Error(`Packaged application was not found. Checked:\n${candidates.join('\n')}`);
    }
    return target;
};

const resolveExecutable = (target) => {
    if (process.platform === 'darwin' && target.endsWith('.app')) {
        return path.join(target, 'Contents/MacOS/MetadataPublisher');
    }
    return target;
};

const resolveAsarPath = (target) => {
    if (process.platform === 'darwin' && target.endsWith('.app')) {
        return path.join(target, 'Contents/Resources/app.asar');
    }
    return path.join(path.dirname(target), 'resources/app.asar');
};

const readAsarText = (asarPath, relativePath) => {
    // extractFile traverses archive metadata with the host separator, unlike the
    // canonical forward-slash paths used by the assertions below.
    return asar.extractFile(asarPath, toAsarLookupPath(relativePath)).toString('utf8');
};

const auditAsar = (asarPath) => {
    const files = new Set(asar.listPackage(asarPath).map(normalizeAsarEntry));
    const required = [
        'dist/main.js',
        'dist/host/electron/mainProcessMainWindow.js',
        'dist/host/electron/mainProcessAuxiliaryWindows.js',
        'dist/preload/preloadMain.js',
        'dist/preload/preloadPicker.js',
        'dist/preload/preloadAbout.js',
        'dist/renderer/mainApp.js',
        'dist/renderer/pickerApp.js',
        'dist/renderer/aboutApp.js',
        'src/pages/main.html',
        'src/pages/picker.html',
        'src/pages/about.html',
    ];

    for (const relativePath of required) {
        assert.ok(files.has(relativePath), `Packaged artifact is missing ${relativePath}`);
    }

    const mainWindowSource = readAsarText(
        asarPath,
        'dist/host/electron/mainProcessMainWindow.js'
    );
    assert.match(mainWindowSource, /contextIsolation:\s*true/);
    assert.match(mainWindowSource, /nodeIntegration:\s*false/);
    assert.match(mainWindowSource, /sandbox:\s*true/);

    const auxiliarySource = readAsarText(
        asarPath,
        'dist/host/electron/mainProcessAuxiliaryWindows.js'
    );
    assert.doesNotMatch(auxiliarySource, /sandbox:\s*false/);
    assert.doesNotMatch(auxiliarySource, /nodeIntegration:\s*true/);
    assert.doesNotMatch(auxiliarySource, /contextIsolation:\s*false/);

    for (const name of ['Main', 'Picker', 'About']) {
        const preload = readAsarText(asarPath, `dist/preload/preload${name}.js`);
        const imports = [...preload.matchAll(/require\(["']([^"']+)["']\)/g)]
            .map((match) => match[1]);
        assert.deepEqual(
            [...new Set(imports)],
            ['electron'],
            `preload${name}.js must only require Electron at runtime`
        );
        assert.doesNotMatch(preload, /\b__dirname\b/);
        const processAccesses = [...preload.matchAll(/\bprocess\.([A-Za-z]+)/g)]
            .map((match) => match[1]);
        assert.deepEqual(
            [...new Set(processAccesses)].sort(),
            ['contextIsolated', 'sandboxed'],
            `preload${name}.js may only read Electron sandbox state from process`
        );
    }

    const pageBundles = {
        'src/pages/main.html': '../../dist/renderer/mainApp.js',
        'src/pages/picker.html': '../../dist/renderer/pickerApp.js',
        'src/pages/about.html': '../../dist/renderer/aboutApp.js',
    };
    for (const [page, bundle] of Object.entries(pageBundles)) {
        assert.match(readAsarText(asarPath, page), new RegExp(bundle.replace(/\./g, '\\.')));
    }
};

const launchPackagedSmoke = async (target) => {
    const executable = resolveExecutable(target);
    const markerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-security-'));
    const markerPath = path.join(markerDir, 'report.json');

    const result = await new Promise((resolve, reject) => {
        const child = spawn(executable, [], {
            cwd: rootDir,
            env: {
                ...process.env,
                NODE_ENV: 'production',
                MP_PACKAGED_SECURITY_SMOKE_OUTPUT: markerPath,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        // The in-app half (packagedSecuritySmoke.ts) holds itself to a 45s overall
        // budget before it writes a diagnostic report and exits. This timeout must stay
        // above that ceiling, otherwise a merely slow run is killed here and the app's
        // own explanation of the failure is never written.
        const timer = setTimeout(() => {
            timedOut = true;
            // SIGTERM first so the app can flush a partial report; SIGKILL only if it
            // ignores that.
            child.kill('SIGTERM');
            setTimeout(() => child.kill('SIGKILL'), 2000).unref();
        }, LAUNCH_TIMEOUT_MS);

        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('exit', (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, stdout, stderr, timedOut });
        });
    });

    const describeChild = () => {
        // Without this the CI log shows only "timed out", discarding every clue the
        // packaged app printed about why it never finished.
        const partial = fs.existsSync(markerPath)
            ? fs.readFileSync(markerPath, 'utf8')
            : '(no report file written)';
        return (
            `exit=${result.code}; signal=${result.signal || ''}\n` +
            `--- stdout ---\n${result.stdout || '(empty)'}\n` +
            `--- stderr ---\n${result.stderr || '(empty)'}\n` +
            `--- report ---\n${partial}`
        );
    };

    if (result.timedOut) {
        throw new Error(
            `Packaged security smoke timed out after ${LAUNCH_TIMEOUT_MS}ms.\n${describeChild()}`
        );
    }

    if (!fs.existsSync(markerPath)) {
        throw new Error(
            `Packaged app did not produce a security report.\n${describeChild()}`
        );
    }

    const report = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    fs.rmSync(markerDir, { recursive: true, force: true });

    const reportDetails = JSON.stringify(report, null, 2);
    assert.equal(
        result.code,
        0,
        `${report.error || result.stderr || 'Packaged app exited with failure.'}\n${reportDetails}`
    );
    assert.equal(
        report.ok,
        true,
        `${report.error || 'Packaged security report failed.'}\n${reportDetails}`
    );
    assert.equal(report.isPackaged, true);
    assert.deepEqual(
        report.windows.map((entry) => entry.name),
        ['main', 'about', 'picker']
    );
    for (const entry of report.windows) {
        assert.equal(entry.contextIsolation, true, `${entry.name}: contextIsolation`);
        assert.equal(entry.nodeIntegration, false, `${entry.name}: nodeIntegration`);
        assert.equal(entry.sandbox, true, `${entry.name}: sandbox`);
        assert.equal(entry.bridgeAvailable, true, `${entry.name}: preload bridge`);
        assert.equal(entry.rendererReady, true, `${entry.name}: renderer readiness`);
    }

    return report;
};

const main = async () => {
    const target = resolvePackageTarget();
    const asarPath = resolveAsarPath(target);
    assert.ok(fs.existsSync(asarPath), `app.asar was not found at ${asarPath}`);

    auditAsar(asarPath);
    const report = await launchPackagedSmoke(target);

    console.log(`[smoke-packaged-security] Audited ${asarPath}.`);
    console.log(
        `[smoke-packaged-security] Verified packaged windows: ` +
        `${report.windows.map((entry) => entry.name).join(', ')}.`
    );
};

if (require.main === module) {
    main().catch((error) => {
        console.error('[smoke-packaged-security] Failed.');
        console.error(error instanceof Error ? error.stack || error.message : String(error));
        process.exit(1);
    });
}

module.exports = { normalizeAsarEntry, toAsarLookupPath, resolveExecutable, resolveAsarPath, packageCandidates };
