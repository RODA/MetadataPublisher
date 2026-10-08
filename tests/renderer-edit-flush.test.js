const assert = require('node:assert/strict');
const test = require('node:test');
const { flushActiveDocumentEdit } = require('../dist/library/renderer/flushActiveEdit');
const { runOwnedMutation, waitForPendingRendererMutations } = require('../dist/library/renderer/ownedAsync');
const { createLifecycleOwnerRegistry } = require('../dist/library/renderer/lifecycleOwners');

test('export flush dispatches the active edit and waits for its application commit', async t => {
    const previousElement = global.HTMLElement;
    t.after(() => { global.HTMLElement = previousElement; });
    let release;
    let committed = false;
    let blurred = false;
    let changed = false;
    const owner = createLifecycleOwnerRegistry().begin('editor');
    const pending = new Promise(resolve => { release = resolve; });
    class Control {
        dispatchEvent(event) {
            changed = event.type === 'change';
            void runOwnedMutation(owner, { execute: () => pending, isSuccess: result => result.ok,
                commit: () => { committed = true; } });
        }
        blur() { blurred = true; }
    }
    global.HTMLElement = Control;
    let flushed = false;
    const flush = flushActiveDocumentEdit({ activeElement: new Control() }).then(() => { flushed = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(changed && blurred, true);
    assert.equal(flushed, false);
    release({ ok: true });
    await flush;
    assert.equal(committed && flushed, true);
});

test('export flush rejects an unfinished edit that the backend refuses', async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const mutation = runOwnedMutation(createLifecycleOwnerRegistry().begin('editor'), {
        execute: () => pending, isSuccess: result => result.ok, commit: () => assert.fail('unexpected commit'),
    });
    const flush = waitForPendingRendererMutations();
    release({ ok: false });
    await assert.rejects(flush, /renderer-edit-flush-failed/);
    assert.equal((await mutation).status, 'rejected');
    await waitForPendingRendererMutations();
});
