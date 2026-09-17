/** Verifies dataset-variable loading, caching, selection, and reordering. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    buildVariableColumns,
    buildLanguageProjectionBatches,
    buildVariableMeasureOptions,
    buildVariableTypeOptions,
    createVariableLoadingController,
    loadVariableColumnWidths,
    normalizeVariableMetadata,
    persistVariableColumnWidths,
    variableColumnWidthStorageKey,
} = require('../dist/library/renderer/tree/datasetVariablesController');

const translate = (key) => `t:${key}`;

test('dataset variable helper builds localized table columns and options', () => {
    const columns = buildVariableColumns(translate);
    assert.deepEqual(columns.map((column) => column.key), [
        'rownum',
        'name',
        'label',
        'type',
        'width',
        'decimals',
        'measure',
        'weight',
    ]);
    assert.equal(columns[1].label, 't:page.variables.name');
    assert.equal(columns[2].default, 200);

    assert.deepEqual(buildVariableTypeOptions(translate), [
        { value: 'string', label: 't:page.variables.type.string' },
        { value: 'numeric', label: 't:page.variables.type.numeric' },
        { value: 'date', label: 't:page.variables.type.date' },
    ]);
    assert.deepEqual(buildVariableMeasureOptions(translate).map((option) => option.value), [
        'nominal',
        'ordinal',
        'interval',
        'ratio',
        'percent',
        'other',
    ]);
});

test('dataset variable helper persists widths and falls back on invalid storage', () => {
    const columns = buildVariableColumns(translate);
    const store = new Map();
    const storage = {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => { store.set(key, String(value)); },
    };

    persistVariableColumnWidths([1, 2, 3, 4, 5, 6, 7, 8], storage);
    assert.equal(store.get(variableColumnWidthStorageKey), '[1,2,3,4,5,6,7,8]');
    assert.deepEqual(loadVariableColumnWidths(columns, storage), [1, 2, 3, 4, 5, 6, 7, 8]);

    store.set(variableColumnWidthStorageKey, '[1,2]');
    assert.deepEqual(loadVariableColumnWidths(columns, storage), columns.map((column) => column.default));

    store.set(variableColumnWidthStorageKey, '["bad"]');
    assert.deepEqual(loadVariableColumnWidths(columns, storage), columns.map((column) => column.default));
});

test('language projection batches load visible and selected variables first', () => {
    assert.deepEqual(
        buildLanguageProjectionBatches(
            ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'],
            ['v3', 'v4', 'v3', 'unknown'],
            'v2',
            2,
        ),
        [['v3', 'v4', 'v2'], ['v1', 'v5'], ['v6']],
    );
});

test('dataset variable metadata normalization preserves array payload semantics', () => {
    const rows = normalizeVariableMetadata([
        {
            Name: 'age',
            Label: ' Age ',
            Type: 'Numeric',
            Width: '8',
            Decimals: 'NA',
            Measure: 'Ordinal',
            Possible_weight: 'yes',
            Has_more_doc: 0,
        },
        { name: 42 },
        null,
    ]);

    assert.deepEqual(rows, [
        {
            name: 'age',
            label: ' Age ',
            type: 'Numeric',
            width: '8',
            decimals: null,
            measure: 'ordinal',
            possible_weight: true,
            has_more_doc: false,
        },
    ]);
});

test('dataset variable metadata normalization preserves columnar payload semantics', () => {
    const rows = normalizeVariableMetadata({
        name: ['v1', 'v2'],
        label: ['Label 1'],
        type: ['string', 'numeric'],
        width: ['12', true],
        decimals: ['undefined', 2],
        measure: ['other', 'bogus'],
        possible_weight: ['no', 1],
        has_more_doc: ['yes', 'no'],
    });

    assert.deepEqual(rows, [
        {
            name: 'v1',
            label: 'Label 1',
            type: 'string',
            width: '12',
            decimals: null,
            measure: 'other',
            possible_weight: false,
            has_more_doc: true,
        },
        {
            name: 'v2',
            label: '',
            type: 'numeric',
            width: 1,
            decimals: 2,
            measure: '',
            possible_weight: true,
            has_more_doc: false,
        },
    ]);
});

test('variable loading controller projects expansion through a typed callback', async () => {
    const abortController = new AbortController();
    let expanded = true;
    let persisted = 0;
    const expansionChanges = [];
    const controller = createVariableLoadingController({
        ownerSignal: abortController.signal,
        variableAreaEl: null,
        getVarsLoaded: () => true,
        setVarsLoaded: () => {},
        getVarsExpanded: () => expanded,
        setVarsExpandedState: (next) => { expanded = next; },
        onExpansionChange: (next) => expansionChanges.push(next),
        renderVariableTable: () => {},
        updateVariableCache: () => {},
        persistTreeState: () => { persisted += 1; },
        scheduleFrame: () => {},
    });

    controller.applyVarsExpandedState();
    await controller.setVarsExpanded(false);

    assert.deepEqual(expansionChanges, [true, false]);
    assert.equal(expanded, false);
    assert.equal(persisted, 1);
});

test('variable loading controller ignores expansion after owner replacement', async () => {
    const abortController = new AbortController();
    let expanded = false;
    const expansionChanges = [];
    const controller = createVariableLoadingController({
        ownerSignal: abortController.signal,
        variableAreaEl: null,
        getVarsLoaded: () => true,
        setVarsLoaded: () => {},
        getVarsExpanded: () => expanded,
        setVarsExpandedState: (next) => { expanded = next; },
        onExpansionChange: (next) => expansionChanges.push(next),
        renderVariableTable: () => {},
        updateVariableCache: () => {},
        persistTreeState: () => {},
        scheduleFrame: () => {},
    });

    abortController.abort();
    await controller.setVarsExpanded(true);

    assert.equal(expanded, false);
    assert.deepEqual(expansionChanges, []);
});
