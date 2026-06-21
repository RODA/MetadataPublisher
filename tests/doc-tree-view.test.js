/** Verifies documentation-tree rendering and selection behavior. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    getDocTreeKeyboardIntent,
    getVisibleDocTreeEntries,
    shouldSelectDocTreeOnClick,
} = require('../dist/library/renderer/docTreeView');

const root = {
    name: 'root',
    children: [
        { name: 'first', children: [{ name: 'leaf', children: [] }] },
        { name: 'last', children: [] },
    ],
};

test('documentation tree click fallback does not repeat primary pointer selection', () => {
    assert.equal(shouldSelectDocTreeOnClick(1), false);
    assert.equal(shouldSelectDocTreeOnClick(2), false);
    assert.equal(shouldSelectDocTreeOnClick(0), true);
});

test('documentation tree keyboard projection follows visible disclosure state', () => {
    assert.deepEqual(
        getVisibleDocTreeEntries(root, new Set()).map((entry) => entry.path.join('.')),
        ['', '0', '0.0', '1'],
    );
    assert.deepEqual(
        getVisibleDocTreeEntries(root, new Set(['0'])).map((entry) => entry.path.join('.')),
        ['', '0', '1'],
    );
    assert.deepEqual(getDocTreeKeyboardIntent('ArrowRight', root.children[0], [0], root, new Set(['0'])), {
        type: 'toggle', pathKey: '0',
    });
    assert.deepEqual(getDocTreeKeyboardIntent('ArrowRight', root.children[0], [0], root, new Set()), {
        type: 'focus', path: [0, 0],
    });
    assert.deepEqual(getDocTreeKeyboardIntent('ArrowLeft', root.children[0], [0], root, new Set()), {
        type: 'toggle', pathKey: '0',
    });
    assert.deepEqual(getDocTreeKeyboardIntent('ArrowLeft', root.children[1], [1], root, new Set()), {
        type: 'focus', path: [],
    });
    assert.deepEqual(getDocTreeKeyboardIntent('End', root, [], root, new Set(['0'])), {
        type: 'focus', path: [1],
    });
    assert.deepEqual(getDocTreeKeyboardIntent('Enter', root.children[1], [1], root, new Set()), {
        type: 'select',
    });
});
