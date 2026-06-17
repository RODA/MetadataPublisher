#!/usr/bin/env node

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    getLastRendererDatasetSelectedVariable,
    getRendererDatasetSelectedVariable,
    getRendererDatasetSelectionKind,
    getRendererFontScale,
    getRendererVariableMetadataCache,
    getRendererVariableNamesCache,
    getRendererVariablePrefetchPromise,
    getRendererWeightVariableName,
    isRendererDatasetMissing,
    isEnterCommitListenerInstalled,
    isRendererVariableListLoading,
    markEnterCommitListenerInstalled,
    rendererStore,
    resetRendererDatasetSelection,
    resetRendererVariableCache,
    setLastRendererDatasetSelectedVariable,
    setRendererDatasetMissing,
    setRendererDatasetSelection,
    setRendererFontScale,
    setRendererVariableListLoading,
    setRendererVariableMetadataCache,
    setRendererVariableNamesCache,
    setRendererVariablePrefetchPromise,
    setRendererWeightVariableName,
    shouldSuppressCommit,
    suppressCommitFor,
} = require('../dist/library/renderer/rendererStore');

test('tracks renderer store state, cache copies, and subscriptions', () => {
    const seen = [];
    const unsubscribe = rendererStore.subscribe((state) => {
        seen.push({
            datasetMissing: state.datasetMissing,
            datasetSelectedVariable: state.datasetSelectedVariable,
            datasetSelectionKind: state.datasetSelectionKind,
            enterCommitListenerInstalled: state.enterCommitListenerInstalled,
            fontScale: state.fontScale,
            lastDatasetSelectedVariable: state.lastDatasetSelectedVariable,
            suppressCommitUntil: state.suppressCommitUntil,
            weightVariableName: state.weightVariableName,
        });
    });

    assert.equal(getRendererFontScale(), 1);
    assert.equal(isRendererDatasetMissing(), false);
    assert.equal(getRendererDatasetSelectionKind(), null);
    assert.equal(getRendererDatasetSelectedVariable(), null);
    assert.equal(getLastRendererDatasetSelectedVariable(), null);
    assert.equal(isEnterCommitListenerInstalled(), false);
    assert.equal(getRendererWeightVariableName(), null);
    assert.equal(shouldSuppressCommit(), false);
    setRendererFontScale(1.15);
    assert.equal(getRendererFontScale(), 1.15);
    setRendererFontScale(0.9);
    assert.equal(getRendererFontScale(), 0.9);
    setRendererDatasetMissing(true);
    assert.equal(isRendererDatasetMissing(), true);
    setRendererDatasetSelection('variable', 'age');
    assert.equal(getRendererDatasetSelectionKind(), 'variable');
    assert.equal(getRendererDatasetSelectedVariable(), 'age');
    setLastRendererDatasetSelectedVariable('age');
    assert.equal(getLastRendererDatasetSelectedVariable(), 'age');
    markEnterCommitListenerInstalled();
    assert.equal(isEnterCommitListenerInstalled(), true);
    suppressCommitFor(1000);
    assert.equal(shouldSuppressCommit(), true);
    assert.deepEqual(seen.slice(0, 6), [
        { datasetMissing: false, datasetSelectedVariable: null, datasetSelectionKind: null, enterCommitListenerInstalled: false, fontScale: 1.15, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: false, datasetSelectedVariable: null, datasetSelectionKind: null, enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: null, datasetSelectionKind: null, enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: 'age', suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', enterCommitListenerInstalled: true, fontScale: 0.9, lastDatasetSelectedVariable: 'age', suppressCommitUntil: 0, weightVariableName: null },
    ]);
    assert.equal(seen.length, 7);
    assert.ok(seen[6].suppressCommitUntil > Date.now());
    assert.deepEqual(
        seen[6],
        {
            datasetMissing: true,
            datasetSelectedVariable: 'age',
            datasetSelectionKind: 'variable',
            enterCommitListenerInstalled: true,
            fontScale: 0.9,
            lastDatasetSelectedVariable: 'age',
            suppressCommitUntil: seen[6].suppressCommitUntil,
            weightVariableName: null,
        }
    );

    unsubscribe();
    setRendererFontScale(1.05);
    assert.equal(getRendererFontScale(), 1.05);
    setRendererWeightVariableName('weight');
    assert.equal(getRendererWeightVariableName(), 'weight');
    setRendererWeightVariableName(null);
    assert.equal(getRendererWeightVariableName(), null);
    setRendererDatasetMissing(false);
    assert.equal(isRendererDatasetMissing(), false);
    resetRendererDatasetSelection();
    assert.equal(getRendererDatasetSelectionKind(), null);
    assert.equal(getRendererDatasetSelectedVariable(), null);
    assert.equal(getLastRendererDatasetSelectedVariable(), null);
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
    assert.deepEqual(seen, [
        { datasetMissing: false, datasetSelectedVariable: null, datasetSelectionKind: null, enterCommitListenerInstalled: false, fontScale: 1.15, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: false, datasetSelectedVariable: null, datasetSelectionKind: null, enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: null, datasetSelectionKind: null, enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: null, suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', enterCommitListenerInstalled: false, fontScale: 0.9, lastDatasetSelectedVariable: 'age', suppressCommitUntil: 0, weightVariableName: null },
        { datasetMissing: true, datasetSelectedVariable: 'age', datasetSelectionKind: 'variable', enterCommitListenerInstalled: true, fontScale: 0.9, lastDatasetSelectedVariable: 'age', suppressCommitUntil: 0, weightVariableName: null },
        seen[6],
    ]);
});
