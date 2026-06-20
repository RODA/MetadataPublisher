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
