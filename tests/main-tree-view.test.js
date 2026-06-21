/** Verifies top-level metadata tree rendering and dataset navigation. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    getTreeKeyboardIntent,
    getTreeParentId,
    getVisibleTreeNodes,
    shouldToggleDatasetChildren,
} = require('../dist/library/renderer/tree/mainTreeView');

const tree = {
    id: 'root',
    label: 'Root',
    pathIdx: [],
    children: [
        {
            id: 'root.0',
            label: 'First',
            pathIdx: [0],
            children: [
                { id: 'root.0.0', label: 'Leaf', pathIdx: [0, 0] },
            ],
        },
        { id: 'root.1', label: 'Last', pathIdx: [1], repeatable: true },
    ],
};

test('main tree visible-node projection follows expanded ancestors', () => {
    assert.deepEqual(getVisibleTreeNodes(tree, new Set()).map((node) => node.id), ['root']);
    assert.deepEqual(
        getVisibleTreeNodes(tree, new Set(['root'])).map((node) => node.id),
        ['root', 'root.0', 'root.1'],
    );
    assert.deepEqual(
        getVisibleTreeNodes(tree, new Set(['root', 'root.0'])).map((node) => node.id),
        ['root', 'root.0', 'root.0.0', 'root.1'],
    );
    assert.equal(getTreeParentId('root.0.0'), 'root.0');
    assert.equal(getTreeParentId('root'), null);
});

test('dataset disclosure keyboard intent preserves directional expansion behavior', () => {
    assert.equal(shouldToggleDatasetChildren('Enter', false), true);
    assert.equal(shouldToggleDatasetChildren(' ', true), true);
    assert.equal(shouldToggleDatasetChildren('ArrowRight', false), true);
    assert.equal(shouldToggleDatasetChildren('ArrowRight', true), false);
    assert.equal(shouldToggleDatasetChildren('ArrowLeft', true), true);
    assert.equal(shouldToggleDatasetChildren('ArrowLeft', false), false);
    assert.equal(shouldToggleDatasetChildren('ArrowDown', false), false);
});

test('main tree keyboard intents preserve navigation, toggle, and selection semantics', () => {
    const openRoot = new Set(['root']);
    const fullyOpen = new Set(['root', 'root.0']);
    const first = tree.children[0];
    const leaf = first.children[0];
    const last = tree.children[1];

    assert.deepEqual(getTreeKeyboardIntent('ArrowDown', tree, tree, openRoot), { type: 'focus', id: 'root.0' });
    assert.deepEqual(getTreeKeyboardIntent('ArrowUp', last, tree, openRoot), { type: 'focus', id: 'root.0' });
    assert.deepEqual(getTreeKeyboardIntent('ArrowRight', first, tree, openRoot), { type: 'toggle', id: 'root.0' });
    assert.deepEqual(getTreeKeyboardIntent('ArrowRight', first, tree, fullyOpen), { type: 'focus', id: 'root.0.0' });
    assert.deepEqual(getTreeKeyboardIntent('ArrowLeft', first, tree, fullyOpen), { type: 'toggle', id: 'root.0' });
    assert.deepEqual(getTreeKeyboardIntent('ArrowLeft', leaf, tree, fullyOpen), { type: 'focus', id: 'root.0' });
    assert.deepEqual(getTreeKeyboardIntent('Home', last, tree, fullyOpen), { type: 'focus', id: 'root' });
    assert.deepEqual(getTreeKeyboardIntent('End', tree, tree, fullyOpen), { type: 'focus', id: 'root.1' });
    assert.deepEqual(getTreeKeyboardIntent('Enter', first, tree, fullyOpen), {
        type: 'select', node: first, toggleIfParent: true,
    });
    assert.deepEqual(getTreeKeyboardIntent(' ', leaf, tree, fullyOpen), {
        type: 'select', node: leaf, toggleIfParent: false,
    });
    assert.equal(getTreeKeyboardIntent('Escape', leaf, tree, fullyOpen), null);
});
