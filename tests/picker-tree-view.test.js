/** Verifies hierarchical picker rendering and navigation. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rootDir = path.resolve(__dirname, '..');

test('picker tree selection cleanup removes every stale selected item', () => {
    const { clearPickerTreeSelection } = require('../dist/renderer/picker/pickerTreeView');
    const removed = [];
    const items = [
        {
            classList: { remove: (name) => removed.push(`first:${name}`) },
            removeAttribute: (name) => removed.push(`first:${name}`),
        },
        {
            classList: { remove: (name) => removed.push(`second:${name}`) },
            removeAttribute: (name) => removed.push(`second:${name}`),
        },
    ];
    const root = {
        querySelectorAll: (selector) => {
            assert.equal(selector, '.tree__item.is-selected');
            return items;
        },
    };

    clearPickerTreeSelection(root);

    assert.deepEqual(removed, [
        'first:is-selected',
        'first:aria-selected',
        'second:is-selected',
        'second:aria-selected',
    ]);
});

test('picker tree click path clears live tree selection and rejects stale detail responses', () => {
    const source = fs.readFileSync(
        path.join(rootDir, 'src/renderer/picker/pickerTreeView.ts'),
        'utf8',
    );

    assert.match(source, /clearPickerTreeSelection\(rootUl\);\s+options\.clearSelectedRow\(\);/);
    assert.match(source, /const entry = await options\.getElement\(name\);\s+if \(options\.getSelectedTreeItem\(\) !== li\) return;/);
});

test('picker tree rerenders preserve selection by selected path', () => {
    const treeSource = fs.readFileSync(
        path.join(rootDir, 'src/renderer/picker/pickerTreeView.ts'),
        'utf8',
    );
    const viewSource = fs.readFileSync(
        path.join(rootDir, 'src/renderer/picker/pickerView.ts'),
        'utf8',
    );

    assert.match(treeSource, /selectedTreePath: string\[\] \| null;/);
    assert.match(treeSource, /options\.selectedTreePath && currentPath\.join\(' \/ '\) === options\.selectedTreePath\.join\(' \/ '\)/);
    assert.match(viewSource, /selectedTreeItem = null;\s+const rootUl = renderPickerTreeView/);
    assert.match(viewSource, /selectedTreePath,\s+selectedTreeItem,/);
});

test('picker language refresh rerenders generated picker labels', () => {
    const source = fs.readFileSync(
        path.join(rootDir, 'src/renderer/picker/pickerView.ts'),
        'utf8',
    );

    assert.match(source, /const selectedForRefresh = selectedElement;\s+const selectedPathForRefresh = selectedTreePath \? \[\.\.\.selectedTreePath\] : null;/);
    assert.match(source, /else if \(!attrMode\) {\s+renderTreeView\(\);\s+}/);
    assert.match(source, /if \(selectedForRefresh\) {\s+renderDetail\(selectedForRefresh, selectedPathForRefresh\);/);
});
