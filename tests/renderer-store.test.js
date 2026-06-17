#!/usr/bin/env node

const assert = require('node:assert/strict');

const {
    getRendererFontScale,
    isRendererDatasetMissing,
    rendererStore,
    setRendererDatasetMissing,
    setRendererFontScale,
} = require('../dist/library/renderer/rendererStore');

const seen = [];
const unsubscribe = rendererStore.subscribe((state) => {
    seen.push({
        datasetMissing: state.datasetMissing,
        fontScale: state.fontScale,
    });
});

assert.equal(getRendererFontScale(), 1);
assert.equal(isRendererDatasetMissing(), false);
setRendererFontScale(1.15);
assert.equal(getRendererFontScale(), 1.15);
setRendererFontScale(0.9);
assert.equal(getRendererFontScale(), 0.9);
setRendererDatasetMissing(true);
assert.equal(isRendererDatasetMissing(), true);
assert.deepEqual(seen, [
    { datasetMissing: false, fontScale: 1.15 },
    { datasetMissing: false, fontScale: 0.9 },
    { datasetMissing: true, fontScale: 0.9 },
]);

unsubscribe();
setRendererFontScale(1.05);
assert.equal(getRendererFontScale(), 1.05);
setRendererDatasetMissing(false);
assert.equal(isRendererDatasetMissing(), false);
assert.deepEqual(seen, [
    { datasetMissing: false, fontScale: 1.15 },
    { datasetMissing: false, fontScale: 0.9 },
    { datasetMissing: true, fontScale: 0.9 },
]);

console.log('ok - renderer store subscriptions');
