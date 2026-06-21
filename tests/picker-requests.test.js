/** Verifies stale picker requests are ignored when newer requests win. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createPickerRequestTracker,
    loadPickerEntriesByNames,
} = require('../dist/renderer/picker/pickerRequests');

test('picker request tracker rejects older work even when the query text is unchanged', () => {
    const tracker = createPickerRequestTracker();
    const first = tracker.begin();
    const second = tracker.begin();

    assert.equal(tracker.isCurrent(first), false);
    assert.equal(tracker.isCurrent(second), true);
});

test('picker element lookup runs concurrently while preserving requested order', async () => {
    const resolvers = new Map();
    const started = [];
    const lookup = (name) => new Promise((resolve, reject) => {
        started.push(name);
        resolvers.set(name, { resolve, reject });
    });

    const loading = loadPickerEntriesByNames(['first', 'missing', 'last'], lookup);
    assert.deepEqual(started, ['first', 'missing', 'last']);

    resolvers.get('last').resolve({ name: 'last' });
    resolvers.get('missing').reject(new Error('not found'));
    resolvers.get('first').resolve({ name: 'first' });

    assert.deepEqual(await loading, [{ name: 'first' }, { name: 'last' }]);
});
