#!/usr/bin/env node

const assert = require('node:assert/strict');

const {
    getRendererFontScale,
    isRendererDatasetMissing,
    isEnterCommitListenerInstalled,
    markEnterCommitListenerInstalled,
    rendererStore,
    setRendererDatasetMissing,
    setRendererFontScale,
    shouldSuppressCommit,
    suppressCommitFor,
} = require('../dist/library/renderer/rendererStore');

const seen = [];
const unsubscribe = rendererStore.subscribe((state) => {
    seen.push({
        datasetMissing: state.datasetMissing,
        enterCommitListenerInstalled: state.enterCommitListenerInstalled,
        fontScale: state.fontScale,
        suppressCommitUntil: state.suppressCommitUntil,
    });
});

assert.equal(getRendererFontScale(), 1);
assert.equal(isRendererDatasetMissing(), false);
assert.equal(isEnterCommitListenerInstalled(), false);
assert.equal(shouldSuppressCommit(), false);
setRendererFontScale(1.15);
assert.equal(getRendererFontScale(), 1.15);
setRendererFontScale(0.9);
assert.equal(getRendererFontScale(), 0.9);
setRendererDatasetMissing(true);
assert.equal(isRendererDatasetMissing(), true);
markEnterCommitListenerInstalled();
assert.equal(isEnterCommitListenerInstalled(), true);
suppressCommitFor(1000);
assert.equal(shouldSuppressCommit(), true);
assert.deepEqual(seen.slice(0, 4), [
    { datasetMissing: false, enterCommitListenerInstalled: false, fontScale: 1.15, suppressCommitUntil: 0 },
    { datasetMissing: false, enterCommitListenerInstalled: false, fontScale: 0.9, suppressCommitUntil: 0 },
    { datasetMissing: true, enterCommitListenerInstalled: false, fontScale: 0.9, suppressCommitUntil: 0 },
    { datasetMissing: true, enterCommitListenerInstalled: true, fontScale: 0.9, suppressCommitUntil: 0 },
]);
assert.equal(seen.length, 5);
assert.ok(seen[4].suppressCommitUntil > Date.now());
assert.deepEqual(
    seen[4],
    {
        datasetMissing: true,
        enterCommitListenerInstalled: true,
        fontScale: 0.9,
        suppressCommitUntil: seen[4].suppressCommitUntil,
    }
);

unsubscribe();
setRendererFontScale(1.05);
assert.equal(getRendererFontScale(), 1.05);
setRendererDatasetMissing(false);
assert.equal(isRendererDatasetMissing(), false);
assert.deepEqual(seen, [
    { datasetMissing: false, enterCommitListenerInstalled: false, fontScale: 1.15, suppressCommitUntil: 0 },
    { datasetMissing: false, enterCommitListenerInstalled: false, fontScale: 0.9, suppressCommitUntil: 0 },
    { datasetMissing: true, enterCommitListenerInstalled: false, fontScale: 0.9, suppressCommitUntil: 0 },
    { datasetMissing: true, enterCommitListenerInstalled: true, fontScale: 0.9, suppressCommitUntil: 0 },
    seen[4],
]);

console.log('ok - renderer store subscriptions');
