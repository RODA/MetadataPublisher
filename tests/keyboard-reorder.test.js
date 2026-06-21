/** Verifies accessible keyboard reordering for variable and label tables. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { moveLabelsRow } = require('../dist/library/renderer/labelsView');
const { moveVariableRow } = require('../dist/library/renderer/tree/variableTableView');

test('labels keyboard reorder moves one keyed row and preserves boundaries', () => {
    const rows = [
        { id: 'a', value: '1', label: 'One', isMissing: false, isExplicitMissing: false },
        { id: 'b', value: '2', label: 'Two', isMissing: false, isExplicitMissing: false },
        { id: 'c', value: '3', label: 'Three', isMissing: false, isExplicitMissing: false },
    ];
    assert.deepEqual(moveLabelsRow(rows, 'b', -1).map((row) => row.id), ['b', 'a', 'c']);
    assert.deepEqual(moveLabelsRow(rows, 'b', 1).map((row) => row.id), ['a', 'c', 'b']);
    assert.equal(moveLabelsRow(rows, 'a', -1), rows);
    assert.equal(moveLabelsRow(rows, 'c', 1), rows);
});

test('variable keyboard reorder moves one named row and preserves boundaries', () => {
    const rows = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
    assert.deepEqual(moveVariableRow(rows, 'a', 1).map((row) => row.name), ['b', 'a', 'c']);
    assert.deepEqual(moveVariableRow(rows, 'c', -1).map((row) => row.name), ['a', 'c', 'b']);
    assert.equal(moveVariableRow(rows, 'missing', 1), rows);
    assert.equal(moveVariableRow(rows, 'a', -1), rows);
});
