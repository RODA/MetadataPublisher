/** Exercises the common utility contract through both public host surfaces. */
const assert = require('node:assert/strict');
const test = require('node:test');
const shared = require('../dist/library/sharedUtils');
const native = require('../dist/library/utils');
const browser = require('../dist/renderer/main/browserUtils');

test('native and browser utility surfaces use the same common implementation', () => {
    for (const [name, implementation] of Object.entries(shared)) {
        assert.equal(native[name], implementation, `native ${name}`);
        assert.equal(browser[name], implementation, `browser ${name}`);
    }
});

for (const [host, utils] of [['native', native], ['browser', browser]]) {
    test(`${host} converts finite decimal strings to integers without permissive coercion`, () => {
        for (const [input, expected] of [
            ['42', 42], ['  -3.9 ', -3], ['+1.0', 1], ['1e3', 1000],
            ['.5', 0], [5.9, 5], [new Number(3.9), 3], ['-0', -0],
        ]) {
            assert.equal(utils.asInteger(input), expected, String(input));
        }
        for (const input of ['', '5x', '0x10', 'Infinity', '1e999', null, undefined, true, Infinity]) {
            assert.ok(Number.isNaN(utils.asInteger(input)), String(input));
        }
    });

    test(`${host} checks file extensions without accepting extensionless names or parent dots`, () => {
        for (const [file, expected] of [
            ['study.SAV', 'sav'], ['study.codebook.xml', 'xml'],
            ['/folder.with.dots/study', ''], ['C:\\folder.with.dots\\study', ''],
            ['C:\\folder\\study.SAV', 'sav'], ['sav', ''], ['.sav', ''],
            ['.hidden.sav', 'sav'], ['study.', ''], ['..', ''], ['', ''],
        ]) {
            assert.equal(utils.getExtension(file), expected, file);
        }
        assert.equal(utils.isSupportedFile('sav', ['sav']), false);
        assert.equal(utils.isSupportedFile('study.SAV', ['sav']), true);
    });

    test(`${host} preserves membership and boolean rules for absent values`, () => {
        assert.equal(utils.isNotElementOf('a', ['b']), true);
        assert.equal(utils.isNotElementOf('a', ['a']), false);
        assert.equal(utils.isNotElementOf('a', []), false);
        assert.equal(utils.isNotElementOf(null, ['a']), false);
        assert.equal(utils.isTrue(' T '), true);
        assert.equal(utils.isFalse('0'), true);
        assert.equal(utils.isTrue('yes'), false);
        assert.equal(utils.isFalse(undefined), false);
        assert.equal(utils.notNull(undefined), true);
        assert.equal(utils.notNil(undefined), false);
    });
}

test('text measurement has a shared safe fallback without a DOM', () => {
    assert.equal(shared.textWidth('', 12), 0);
    assert.equal(shared.textWidth('abcd', 10), 24);
});
