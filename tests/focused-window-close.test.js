/** Verifies that close commands target auxiliary windows but not the main window. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { closeFocusedAuxiliaryWindow } = require('../dist/host/electron/focusedWindowClose');

test('application Close routes to a focused auxiliary window', () => {
    const calls = [];
    const main = { close: () => calls.push('main') };
    const picker = { close: () => calls.push('picker') };

    assert.equal(closeFocusedAuxiliaryWindow(picker, main), true);
    assert.deepEqual(calls, ['picker']);
});

test('application Close leaves the main document workflow in control', () => {
    const main = { close: () => { throw new Error('must not close directly'); } };

    assert.equal(closeFocusedAuxiliaryWindow(main, main), false);
    assert.equal(closeFocusedAuxiliaryWindow(null, main), false);
});
