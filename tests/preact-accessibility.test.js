/** Verifies accessible names, roles, and keyboard behavior in Preact views. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('migrated renderer views retain explicit keyboard and ARIA contracts', () => {
    const root = path.resolve(__dirname, '..');
    const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
    const docTree = read('src/library/renderer/docTreeView.tsx');
    const mainTree = read('src/library/renderer/tree/mainTreeView.tsx');
    const docMeta = read('src/library/renderer/docMetaView.tsx');
    const variableTable = read('src/library/renderer/tree/variableTableView.tsx');
    const labels = read('src/library/renderer/labelsView.tsx');

    assert.match(docTree, /class="tree" role="tree"/);
    assert.match(docTree, /role="treeitem"/);
    assert.match(docTree, /getDocTreeKeyboardIntent\(event\.key/);
    assert.match(docTree, /event\.stopPropagation\(\)/);
    assert.match(mainTree, /data-dataset-navigation-view="preact"\s+role="button"/);
    assert.match(mainTree, /class="tree__group tree-ds-children"\s+role="tree"/);
    assert.match(mainTree, /getTreeKeyboardIntent\(event\.key[\s\S]*?event\.stopPropagation\(\)/);
    assert.match(docMeta, /data-doc-meta-content-toggle="preact"[\s\S]*?onKeyDown=/);
    assert.match(docMeta, /data-doc-meta-attribute-toggle="preact"[\s\S]*?onKeyDown=/);
    assert.match(variableTable, /class="vars-table" role="grid"/);
    assert.match(variableTable, /class="vars-table__resizer"\s+role="separator"/);
    assert.match(variableTable, /aria-keyshortcuts="ArrowUp ArrowDown"/);
    assert.match(labels, /class="ds-labels-add"[\s\S]*?aria-label=\{text\.addCategory\}/);
    assert.match(labels, /class="ds-labels-drag"[\s\S]*?aria-keyshortcuts="ArrowUp ArrowDown"/);
});
