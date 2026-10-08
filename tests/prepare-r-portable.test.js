const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { stageRuntime } = require('../scripts/prepare-r-portable');
const { meetsMinimumVersion, validateRuntimeMetadata, verifyRuntime } = require('../scripts/verify-r-portable');

const fixture = (root, version) => {
  fs.mkdirSync(path.join(root, 'library/DDIwR'), { recursive: true });
  fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(root, 'library/DDIwR/DESCRIPTION'), `Package: DDIwR\nVersion: ${version}\n`);
  fs.writeFileSync(path.join(root, 'bin/R'), 'fixture');
};

test('compares R package versions numerically, including dash and missing components', () => {
  assert.equal(meetsMinimumVersion('0.21', '0.22'), false);
  assert.equal(meetsMinimumVersion('0.22', '0.22'), true);
  assert.equal(meetsMinimumVersion('0.22.0', '0.22'), true);
  assert.equal(meetsMinimumVersion('0.22-1', '0.22'), true);
  assert.equal(meetsMinimumVersion('0.100', '0.22'), true);
  assert.throws(() => meetsMinimumVersion('unknown', '0.22'), /Invalid R package version/);
});

test('rejects the old release before replacing the working local runtime', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-portable-'));
  const source = path.join(directory, 'download');
  const target = path.join(directory, 'R-runtime');
  try {
    fixture(source, '0.21');
    fixture(target, '0.22');
    fs.writeFileSync(path.join(target, 'keep'), 'working runtime');
    assert.throws(() => stageRuntime(source, target, validateRuntimeMetadata), /requires DDIwR >= 0.22/);
    assert.equal(validateRuntimeMetadata(target).DDIwR, '0.22');
    assert.equal(fs.readFileSync(path.join(target, 'keep'), 'utf8'), 'working runtime');
    assert.deepEqual(fs.readdirSync(directory).sort(), ['R-runtime', 'download']);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('keeps the existing runtime when the relocated staged copy fails validation', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-portable-'));
  const source = path.join(directory, 'download');
  const target = path.join(directory, 'R-runtime');
  try {
    fixture(source, '0.22');
    fixture(target, '0.22');
    fs.writeFileSync(path.join(target, 'keep'), 'working runtime');
    assert.throws(() => stageRuntime(source, target, (runtime) => {
      if (runtime !== source) throw new Error('relocation failure');
      return validateRuntimeMetadata(runtime);
    }), /relocation failure/);
    assert.equal(fs.readFileSync(path.join(target, 'keep'), 'utf8'), 'working runtime');
    assert.deepEqual(fs.readdirSync(directory).sort(), ['R-runtime', 'download']);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('stages a validated runtime and removes the previous generation', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-portable-'));
  try {
    const source = path.join(directory, 'download');
    const target = path.join(directory, 'R-runtime');
    fixture(source, '0.22');
    fixture(target, '0.21');
    fs.writeFileSync(path.join(target, 'old'), 'old runtime');
    assert.equal(stageRuntime(source, target, validateRuntimeMetadata).DDIwR, '0.22');
    assert.equal(validateRuntimeMetadata(target).DDIwR, '0.22');
    assert.equal(fs.existsSync(path.join(target, 'old')), false);
    assert.deepEqual(fs.readdirSync(directory).sort(), ['R-runtime', 'download']);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects a package whose DESCRIPTION passes but runtime API check fails', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-portable-'));
  try {
    fixture(directory, '0.22');
    assert.throws(() => verifyRuntime(directory, {
      platform: 'darwin', runR: () => ({ status: 1, stderr: 'missing metadataSweepRead' }),
    }), /missing metadataSweepRead/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
