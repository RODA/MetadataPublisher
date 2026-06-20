const assert = require('node:assert/strict');
const test = require('node:test');

const {
    shouldSelectDocTreeOnClick,
} = require('../dist/library/renderer/docTreeView');

test('documentation tree click fallback does not repeat primary pointer selection', () => {
    assert.equal(shouldSelectDocTreeOnClick(1), false);
    assert.equal(shouldSelectDocTreeOnClick(2), false);
    assert.equal(shouldSelectDocTreeOnClick(0), true);
});
