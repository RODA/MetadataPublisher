#!/usr/bin/env node
/** Verifies renderer state stores, defensive copies, and reset behavior. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    getLastRendererDatasetSelectedVariable,
    getRendererDatasetSelectedVariable,
    getRendererDatasetSelectionKind,
    isRendererDatasetMissing,
    datasetSelectionStore,
    resetRendererDatasetSelection,
    setLastRendererDatasetSelectedVariable,
    setRendererDatasetMissing,
    setRendererDatasetSelection,
} = require('../dist/library/renderer/datasetSelectionState');

const {
    isEnterCommitListenerInstalled,
    markEnterCommitListenerInstalled,
    shouldSuppressCommit,
    suppressCommitFor,
} = require('../dist/library/renderer/commitControlState');

const {
    getRendererFontScale,
    setRendererFontScale,
    subscribeRendererFontScale,
} = require('../dist/library/renderer/fontScaleState');

const {
    getRendererVariableMetadataCache,
    getRendererVariableNamesCache,
    getRendererVariablePrefetchPromise,
    isRendererVariableListLoading,
    resetRendererVariableCache,
    setRendererVariableListLoading,
    setRendererVariableMetadataCache,
    setRendererVariableNamesCache,
    setRendererVariablePrefetchPromise,
} = require('../dist/library/renderer/variableCacheState');

const {
    getRendererWeightVariableName,
    setRendererWeightVariableName,
} = require('../dist/library/renderer/weightVariableState');

test('tracks renderer font scale separately from shared renderer store', () => {
    const seen = [];
    const unsubscribe = subscribeRendererFontScale((fontScale) => seen.push(fontScale));

    assert.equal(getRendererFontScale(), 1);
    setRendererFontScale(1.15);
    assert.equal(getRendererFontScale(), 1.15);
    setRendererFontScale(0.9);
    assert.equal(getRendererFontScale(), 0.9);
    assert.deepEqual(seen, [1.15, 0.9]);

    unsubscribe();
    setRendererFontScale(1.05);
    assert.equal(getRendererFontScale(), 1.05);
    assert.deepEqual(seen, [1.15, 0.9]);
});

test('tracks renderer dataset selection state and subscriptions', () => {
    const seen = [];
    const unsubscribe = datasetSelectionStore.subscribe((state) => {
        seen.push({
            datasetMissing: state.datasetMissing,
            datasetSelectedVariable: state.datasetSelectedVariable,
            datasetSelectionKind: state.datasetSelectionKind,
            lastDatasetSelectedVariable: state.lastDatasetSelectedVariable,
        });
    });

    assert.equal(isRendererDatasetMissing(), false);
    assert.equal(getRendererDatasetSelectionKind(), null);
    assert.equal(getRendererDatasetSelectedVariable(), null);
    assert.equal(getLastRendererDatasetSelectedVariable(), null);
    setRendererDatasetMissing(true);
    assert.equal(isRendererDatasetMissing(), true);
    setRendererDatasetSelection('variable', 'age');
    assert.equal(getRendererDatasetSelectionKind(), 'variable');
    assert.equal(getRendererDatasetSelectedVariable(), 'age');
    setLastRendererDatasetSelectedVariable('age');
    assert.equal(getLastRendererDatasetSelectedVariable(), 'age');
    assert.deepEqual(seen, [
        { datasetMissing: true, datasetSelectedVariable: null, datasetSelectionKind: null, lastDatasetSelectedVariable: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', lastDatasetSelectedVariable: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', lastDatasetSelectedVariable: 'age' },
    ]);

    unsubscribe();
    setRendererDatasetMissing(false);
    assert.equal(isRendererDatasetMissing(), false);
    resetRendererDatasetSelection();
    assert.equal(getRendererDatasetSelectionKind(), null);
    assert.equal(getRendererDatasetSelectedVariable(), null);
    assert.equal(getLastRendererDatasetSelectedVariable(), null);
    assert.deepEqual(seen, [
        { datasetMissing: true, datasetSelectedVariable: null, datasetSelectionKind: null, lastDatasetSelectedVariable: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', lastDatasetSelectedVariable: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', lastDatasetSelectedVariable: 'age' },
    ]);
});

test('tracks renderer variable cache separately from shared renderer store', () => {
    resetRendererVariableCache();
    setRendererVariableNamesCache(['age', 'income']);
    setRendererVariableMetadataCache([{ name: 'age', label: 'Age' }]);
    const namesCache = getRendererVariableNamesCache();
    const metadataCache = getRendererVariableMetadataCache();
    assert.deepEqual(namesCache, ['age', 'income']);
    assert.deepEqual(metadataCache, [{ name: 'age', label: 'Age' }]);
    namesCache.push('mutated');
    metadataCache[0].label = 'Mutated';
    assert.deepEqual(getRendererVariableNamesCache(), ['age', 'income']);
    assert.deepEqual(getRendererVariableMetadataCache(), [{ name: 'age', label: 'Age' }]);
    resetRendererVariableCache();
    assert.equal(getRendererVariableNamesCache(), null);
    assert.equal(getRendererVariableMetadataCache(), null);
    assert.equal(isRendererVariableListLoading(), false);
    assert.equal(getRendererVariablePrefetchPromise(), null);
    const variablePrefetchPromise = Promise.resolve();
    setRendererVariableListLoading(true);
    setRendererVariablePrefetchPromise(variablePrefetchPromise);
    assert.equal(isRendererVariableListLoading(), true);
    assert.equal(getRendererVariablePrefetchPromise(), variablePrefetchPromise);
    resetRendererVariableCache();
    assert.equal(isRendererVariableListLoading(), false);
    assert.equal(getRendererVariablePrefetchPromise(), null);
});

test('tracks renderer commit control separately from shared renderer store', () => {
    assert.equal(isEnterCommitListenerInstalled(), false);
    assert.equal(shouldSuppressCommit(), false);
    markEnterCommitListenerInstalled();
    assert.equal(isEnterCommitListenerInstalled(), true);
    suppressCommitFor(1000);
    assert.equal(shouldSuppressCommit(), true);
});

test('tracks renderer weight variable separately from shared renderer store', () => {
    assert.equal(getRendererWeightVariableName(), null);
    setRendererWeightVariableName('weight');
    assert.equal(getRendererWeightVariableName(), 'weight');
    setRendererWeightVariableName(null);
    assert.equal(getRendererWeightVariableName(), null);
});
