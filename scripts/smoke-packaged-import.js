#!/usr/bin/env node
/** Run real drops and an edit/save/fresh-process reopen against a packaged app. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const asar = require('@electron/asar');
const { resolveExecutable, resolveAsarPath, packageCandidates } = require('./smoke-packaged-security');
const { validateRuntimeMetadata, verifyRuntime } = require('./verify-r-portable');

const root = path.resolve(__dirname, '..');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function launch(target, config, directory) {
    fs.mkdirSync(directory, { recursive: true });
    const configPath = path.join(directory, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ ...config, screenshot: path.join(directory, 'renderer.png') }));
    const result = await new Promise((resolve, reject) => {
        const env = { ...process.env, NODE_ENV: 'production', MP_UNATTENDED: '1', MP_PACKAGED_IMPORT_CONFIG: configPath };
        delete env.ELECTRON_RUN_AS_NODE;
        delete env.MP_PACKAGED_SECURITY_SMOKE_OUTPUT;
        const child = spawn(resolveExecutable(target), [], { cwd: os.tmpdir(), env, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '';
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        const timer = setTimeout(() => child.kill('SIGKILL'), 195000);
        child.on('error', error => { clearTimeout(timer); reject(error); });
        child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, output }); });
    });
    fs.writeFileSync(path.join(directory, 'process.log'), result.output);
    const reportPath = path.join(directory, 'report.json');
    const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : {};
    assert.equal(result.code, 0, `Packaged import failed (${result.signal || result.code}): ${report.error || 'No error report'}\n${result.output.slice(-6000)}\nEvidence: ${directory}`);
    assert.equal(report.ok, true, `Missing/failed import report: ${reportPath}`);
    assert.equal(report.isPackaged, true);
    for (const step of ['bundled-runtime', `drop-${config.mode}`, 'rendered-labels-types-and-category-xml']) {
        assert.ok(report.steps.includes(step), `Missing assertion: ${step}`);
    }
    if (config.savePath) assert.ok(report.steps.includes('save-active-label-edit'));
    return report;
}

async function verifyPackagedImport(target, fixture = path.join(root, 'tests/fixtures/packaged-import.sav'), expectations = path.join(root, 'tests/fixtures/packaged-import.json'), options = {}) {
    target = path.resolve(target);
    fixture = path.resolve(fixture);
    const preparedVersions = validateRuntimeMetadata(path.join(root, 'R-runtime'));
    // R's packageVersion() reports dot-separated numeric components.
    const preparedDdiwrVersion = preparedVersions.DDIwR.split(/[.-]/u).map(Number).join('.');
    if (!options.selfExtracting) {
        const entries = asar.listPackage(resolveAsarPath(target)).map(entry => entry.replaceAll('\\', '/'));
        assert.ok(entries.includes('/dist/host/electron/packagedImportSmoke.js'), 'App predates the packaged import gate');
        assert.ok(!entries.some(entry => entry.startsWith('/build/')),
            'Packaged application contains local build/test evidence');
        verifyRuntime(path.join(path.dirname(resolveAsarPath(target)), 'R-runtime'));
    }
    const expected = JSON.parse(fs.readFileSync(expectations, 'utf8'));
    assert.ok(expected.rows > 0 && expected.columns > 0 && expected.variables?.length > 0, 'Nonempty fixture expectations required');
    const evidenceRoot = path.join(root, 'build/release-verification');
    fs.mkdirSync(evidenceRoot, { recursive: true });
    const directory = fs.mkdtempSync(path.join(evidenceRoot, 'packaged-import-'));
    const asarHash = options.selfExtracting ? options.asarHash : hash(resolveAsarPath(target));
    assert.ok(asarHash, 'Reference app hash required');
    const fixtureHash = hash(fixture);
    const savePath = path.join(directory, 'roundtrip.xml');
    const editedLabel = 'Packaged roundtrip România & <label> "quoted"';
    const config = { fixture, expected, editedLabel };
    const imported = await launch(target, { ...config, mode: 'bytes', savePath }, path.join(directory, 'import'));
    const reopenedExpected = structuredClone(expected);
    reopenedExpected.variables[0].label = editedLabel;
    const reopened = await launch(target, { ...config, fixture: savePath, expected: reopenedExpected, mode: 'uri' }, path.join(directory, 'reopen'));
    assert.deepEqual(reopened.names, imported.names, 'Save/reopen changed variable names/order');
    assert.deepEqual(reopened.sample, imported.sample, 'Save/reopen changed observations');
    const uriImported = await launch(target, { ...config, mode: 'uri' }, path.join(directory, 'uri-import'));
    for (const report of [imported, reopened, uriImported]) {
        assert.equal(report.asarHash, asarHash, 'Delivery artifact application differs from reference build');
        assert.equal(report.runtime.version, preparedDdiwrVersion, 'Packaged DDIwR version differs from the prepared runtime');
    }
    if (!options.selfExtracting) assert.equal(hash(resolveAsarPath(target)), asarHash, 'App changed during verification');
    assert.equal(hash(fixture), fixtureHash, 'Input fixture changed');
    const report = { ok: true, target, asarHash, fixture, fixtureHash, runtime: imported.runtime, arch: imported.arch, version: imported.version, directory };
    fs.writeFileSync(path.join(directory, 'verification.json'), JSON.stringify(report, null, 2));
    console.log(`[smoke-packaged-import] PASS ${target}\nEvidence: ${directory}`);
    return report;
}

if (require.main === module) {
    const target = process.argv[2] || packageCandidates().find(candidate => fs.existsSync(candidate));
    if (!target) throw new Error('Packaged application not found');
    verifyPackagedImport(target, process.argv[3], process.argv[4]).catch(error => {
        console.error(error.stack || error); process.exitCode = 1;
    });
}
module.exports = { verifyPackagedImport };
