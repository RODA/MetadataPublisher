const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function loadWithoutProcess(file, globals = {}) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist', file), 'utf8'), {
        module, exports: module.exports, require, ...globals,
    });
    return module.exports;
}

test('atomic staging names preserve their destination directory without a native process', () => {
    const { createAtomicFileTempPath } = loadWithoutProcess('modules/storage/atomicFilePath.js');
    const target = '/virtual/données România.xml';
    const names = new Set(Array.from({ length: 20 }, () => createAtomicFileTempPath(target)));
    assert.equal(names.size, 20);
    for (const name of names) {
        assert.equal(path.dirname(name), path.dirname(target));
        assert.equal(name.startsWith('/virtual/.données România.xml.'), true);
        assert.equal(name.endsWith('.tmp'), true);
    }
    assert.equal(createAtomicFileTempPath('C:\\data\\données.xml').startsWith('C:\\data\\.données.xml.'), true);
});

test('error reporting treats browser runs normally and retains native unattended flags', () => {
    assert.equal(loadWithoutProcess('library/runMode.js').isUnattendedRun(), false);
    for (const key of ['MP_UNATTENDED', 'MP_PACKAGED_SECURITY_SMOKE_OUTPUT']) {
        assert.equal(loadWithoutProcess('library/runMode.js', { process: { env: { [key]: '1' } } }).isUnattendedRun(), true);
    }
});
