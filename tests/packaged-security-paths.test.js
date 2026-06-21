/** Verifies packaged-security audits compare ASAR entries independently of host separators. */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
    normalizeAsarEntry,
    toAsarLookupPath,
} = require('../scripts/smoke-packaged-security');

test('normalizes POSIX and Windows ASAR listing paths', () => {
    assert.equal(normalizeAsarEntry('/dist/main.js'), 'dist/main.js');
    assert.equal(normalizeAsarEntry('\\dist\\main.js'), 'dist/main.js');
    assert.equal(
        normalizeAsarEntry('\\dist\\host/electron\\mainProcessMainWindow.js'),
        'dist/host/electron/mainProcessMainWindow.js'
    );
});

test('converts canonical audit paths to native ASAR lookup paths', () => {
    const relativePath = 'dist/host/electron/mainProcessMainWindow.js';
    assert.equal(toAsarLookupPath(relativePath, '/'), relativePath);
    assert.equal(
        toAsarLookupPath(relativePath, '\\'),
        'dist\\host\\electron\\mainProcessMainWindow.js'
    );
});
