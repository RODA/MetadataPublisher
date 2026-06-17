#!/usr/bin/env node

const assert = require('node:assert/strict');

const {
    getRendererFontScale,
    rendererStore,
    setRendererFontScale,
} = require('../dist/library/renderer/rendererStore');

const seen = [];
const unsubscribe = rendererStore.subscribe((state) => {
    seen.push(state.fontScale);
});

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

console.log('ok - renderer store font scale subscriptions');
