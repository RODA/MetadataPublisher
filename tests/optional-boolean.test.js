/** Verifies permissive external values normalize to tri-state booleans. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    normalizeOptionalBoolean,
} = require('../dist/modules/metadata/core/optionalBoolean');

test('optional boolean normalization preserves absence and parses explicit values', () => {
    assert.equal(normalizeOptionalBoolean(undefined), undefined);
    assert.equal(normalizeOptionalBoolean(null), undefined);
    assert.equal(normalizeOptionalBoolean('unknown'), undefined);
    assert.equal(normalizeOptionalBoolean(false), false);
    assert.equal(normalizeOptionalBoolean('false'), false);
    assert.equal(normalizeOptionalBoolean(0), false);
    assert.equal(normalizeOptionalBoolean(true), true);
    assert.equal(normalizeOptionalBoolean('yes'), true);
    assert.equal(normalizeOptionalBoolean(1), true);
});

test('optional boolean arrays remain unknown without explicit flags', () => {
    assert.equal(normalizeOptionalBoolean([]), undefined);
    assert.equal(normalizeOptionalBoolean([null, 'unknown']), undefined);
    assert.equal(normalizeOptionalBoolean([false, false]), false);
    assert.equal(normalizeOptionalBoolean([false, true]), true);
});
