/** Verifies stale asynchronous work cannot update disposed renderer owners. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    runOwnedMutation,
    runOwnedTask,
} = require('../dist/library/renderer/ownedAsync');
const {
    createLifecycleOwnerRegistry,
} = require('../dist/library/renderer/lifecycleOwners');

const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
};

test('owned mutation commits only accepted backend results', async () => {
    const owner = createLifecycleOwnerRegistry().begin('editor');
    const calls = [];
    const committed = await runOwnedMutation(owner, {
        execute: async () => ({ ok: true, value: 4 }),
        isSuccess: (result) => result.ok,
        commit: (result) => calls.push(['commit', result.value]),
        reject: () => calls.push(['reject']),
    });
    const rejected = await runOwnedMutation(owner, {
        execute: async () => ({ ok: false, reason: 'synthetic' }),
        isSuccess: (result) => result.ok,
        commit: () => calls.push(['unexpected-commit']),
        reject: (result) => calls.push(['reject', result.reason]),
    });

    assert.equal(committed.status, 'committed');
    assert.equal(rejected.status, 'rejected');
    assert.deepEqual(calls, [['commit', 4], ['reject', 'synthetic']]);
});

test('owned mutation commits a delayed accepted result while the owner is current', async () => {
    const owner = createLifecycleOwnerRegistry().begin('editor');
    const pending = deferred();
    const calls = [];
    const mutation = runOwnedMutation(owner, {
        execute: () => pending.promise,
        isSuccess: (result) => result.ok,
        commit: (result) => calls.push(['commit', result.value]),
        reject: () => calls.push(['rollback']),
    });
    pending.resolve({ ok: true, value: 'accepted' });

    assert.deepEqual(await mutation, {
        status: 'committed',
        value: { ok: true, value: 'accepted' },
    });
    assert.deepEqual(calls, [['commit', 'accepted']]);
});

test('owned mutation rolls back a delayed backend rejection while current', async () => {
    const owner = createLifecycleOwnerRegistry().begin('editor');
    const pending = deferred();
    const calls = [];
    const mutation = runOwnedMutation(owner, {
        execute: () => pending.promise,
        isSuccess: (result) => result.ok,
        commit: () => calls.push(['commit']),
        reject: (result) => calls.push(['rollback', result.reason]),
    });
    pending.resolve({ ok: false, reason: 'synthetic rejection' });

    assert.deepEqual(await mutation, {
        status: 'rejected',
        value: { ok: false, reason: 'synthetic rejection' },
    });
    assert.deepEqual(calls, [['rollback', 'synthetic rejection']]);
});

test('owned mutation routes active failures without committing', async () => {
    const owner = createLifecycleOwnerRegistry().begin('editor');
    const calls = [];
    const outcome = await runOwnedMutation(owner, {
        execute: async () => { throw new Error('synthetic failure'); },
        isSuccess: () => true,
        commit: () => calls.push('commit'),
        fail: (error) => calls.push(error.message),
    });

    assert.equal(outcome.status, 'failed');
    assert.deepEqual(calls, ['synthetic failure']);
});

test('owned tasks and mutations discard delayed results after owner replacement', async () => {
    const registry = createLifecycleOwnerRegistry();
    const taskDeferred = deferred();
    const mutationDeferred = deferred();
    const taskOwner = registry.begin('task');
    const mutationOwner = registry.begin('mutation');
    const calls = [];
    const task = runOwnedTask(taskOwner, () => taskDeferred.promise);
    const mutation = runOwnedMutation(mutationOwner, {
        execute: () => mutationDeferred.promise,
        isSuccess: (result) => result.ok,
        commit: () => calls.push('commit'),
        reject: () => calls.push('reject'),
        fail: () => calls.push('fail'),
    });

    registry.begin('task');
    registry.begin('mutation');
    taskDeferred.resolve('late task');
    mutationDeferred.resolve({ ok: true });

    assert.deepEqual(await task, { status: 'stale' });
    assert.deepEqual(await mutation, { status: 'stale' });
    assert.deepEqual(calls, []);
});

test('owned mutations suppress delayed failures after owner replacement', async () => {
    const registry = createLifecycleOwnerRegistry();
    const pending = deferred();
    const calls = [];
    const mutation = runOwnedMutation(registry.begin('editor'), {
        execute: () => pending.promise,
        isSuccess: () => true,
        commit: () => calls.push('commit'),
        fail: () => calls.push('fail'),
    });
    registry.begin('editor');
    pending.reject(new Error('late failure'));

    assert.deepEqual(await mutation, { status: 'stale' });
    assert.deepEqual(calls, []);
});

test('owned mutations suppress delayed backend rollback after owner replacement', async () => {
    const registry = createLifecycleOwnerRegistry();
    const pending = deferred();
    const calls = [];
    const mutation = runOwnedMutation(registry.begin('editor'), {
        execute: () => pending.promise,
        isSuccess: (result) => result.ok,
        commit: () => calls.push('commit'),
        reject: () => calls.push('rollback'),
    });
    registry.begin('editor');
    pending.resolve({ ok: false, reason: 'late rejection' });

    assert.deepEqual(await mutation, { status: 'stale' });
    assert.deepEqual(calls, []);
});
