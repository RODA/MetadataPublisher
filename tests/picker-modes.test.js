/** Verifies picker mode configuration and insertion behavior. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { applyPickerOptions } = require('../dist/renderer/picker/pickerModes');

const controllable = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
};

const makeRoot = () => {
    const classes = new Map();
    return {
        classes,
        classList: {
            toggle: (name, value) => classes.set(name, Boolean(value)),
        },
    };
};

const makeContext = (overrides = {}) => {
    const calls = overrides.calls || [];
    const root = overrides.root || makeRoot();
    return {
        calls,
        pickerRoot: root,
        detailEl: {
            querySelectorAll: () => [],
            querySelector: () => null,
        },
        resultsEl: { firstElementChild: null },
        loadEntriesByNames: async () => [],
        getElement: async () => null,
        renderResults: (entries) => calls.push(['renderResults', entries.map((entry) => entry.name)]),
        renderDetail: (entry) => calls.push(['renderDetail', entry?.name || null]),
        renderTreeView: () => calls.push(['renderTreeView']),
        setSelectedRow: (_row, entry) => calls.push(['setSelectedRow', entry?.name || null]),
        setAllowedNames: () => {},
        setDocRootName: () => {},
        setDocListOnly: () => {},
        setDocListEntries: () => {},
        setDocInsertMode: () => {},
        setDocParentIdxPath: () => {},
        setAttrMode: () => {},
        setChildMode: () => {},
        setAllowExisting: () => {},
        setAttrOrder: () => {},
        setChildParentPath: () => {},
        setSelectedAttributes: () => {},
        setSelectedAttributesNorm: () => {},
        setIncludeContent: () => {},
        isCurrent: () => true,
        ...overrides,
        pickerRoot: root,
    };
};

test('stale picker children mode cannot render over a newer mode', async () => {
    const pending = controllable();
    const calls = [];
    let activeRequest = 1;

    const first = applyPickerOptions({ mode: 'children', children: ['old'] }, makeContext({
        calls,
        loadEntriesByNames: () => pending.promise,
        isCurrent: () => activeRequest === 1,
    }));

    activeRequest = 2;
    await applyPickerOptions({}, makeContext({
        calls,
        isCurrent: () => activeRequest === 2,
    }));

    pending.resolve([{ name: 'old' }]);
    await first;

    assert.deepEqual(calls, [
        ['renderTreeView'],
        ['renderDetail', null],
    ]);
});

test('stale picker attributes mode cannot render over a newer mode', async () => {
    const pending = controllable();
    const calls = [];
    let activeRequest = 1;

    const first = applyPickerOptions({
        mode: 'attributes',
        element: 'old',
        available: ['ID'],
        selected: ['ID'],
    }, makeContext({
        calls,
        getElement: () => pending.promise,
        isCurrent: () => activeRequest === 1,
    }));

    activeRequest = 2;
    await applyPickerOptions({}, makeContext({
        calls,
        isCurrent: () => activeRequest === 2,
    }));

    pending.resolve({ name: 'old', attributes: [] });
    await first;

    assert.deepEqual(calls, [
        ['renderTreeView'],
        ['renderDetail', null],
    ]);
});
