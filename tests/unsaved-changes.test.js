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

test('Save-before-replace uses its accepted action callback while other actions remain locked', async () => {
    const {createUnsavedChangesPrompt}=require('../dist/host/electron/unsavedChangesPrompt');
    const {runDocumentAction}=require('../dist/modules/metadata/runtime/documentOperations');
    let dirty=true;let saved=false;
    const confirm=createUnsavedChangesPrompt({
        dialog:{showMessageBoxSync:()=>0},getMainWindow:()=>null,hasUnsavedChanges:()=>dirty,
        save:()=>runDocumentAction(async()=>{throw new Error('independent save cannot enter replacement');}),t:key=>key,
    });
    assert.equal(await runDocumentAction(()=>confirm(async()=>{saved=true;dirty=false;return true;})),true);
    assert.equal(saved,true);
});
