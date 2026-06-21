/** Verifies save, discard, and cancel branches of the unsaved-changes flow. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { confirmUnsavedChanges } = require('../dist/modules/metadata/unsavedChanges');

test('unsaved changes allow clean and explicit discard workflows', async () => {
    let dirty = false;
    let choices = 0;
    const clean = await confirmUnsavedChanges({
        hasUnsavedChanges: () => dirty,
        choose: () => { choices += 1; return 'cancel'; },
        save: () => false,
    });
    dirty = true;
    const discarded = await confirmUnsavedChanges({
        hasUnsavedChanges: () => dirty,
        choose: () => 'discard',
        save: () => false,
    });

    assert.equal(clean, true);
    assert.equal(choices, 0);
    assert.equal(discarded, true);
});

test('unsaved changes continue only after a successful save clears dirty state', async () => {
    let dirty = true;
    const saved = await confirmUnsavedChanges({
        hasUnsavedChanges: () => dirty,
        choose: () => 'save',
        save: () => { dirty = false; return true; },
    });
    const failed = await confirmUnsavedChanges({
        hasUnsavedChanges: () => true,
        choose: () => 'save',
        save: () => false,
    });

    assert.equal(saved, true);
    assert.equal(failed, false);
});

test('unsaved changes preserve the document when the user cancels', async () => {
    const confirmed = await confirmUnsavedChanges({
        hasUnsavedChanges: () => true,
        choose: () => 'cancel',
        save: () => { throw new Error('save should not run'); },
    });

    assert.equal(confirmed, false);
});
