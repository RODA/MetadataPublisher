/** Verifies backend task priorities, barriers, and serialization. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createPriorityTaskQueue,
} = require('../dist/modules/backend/priorityTaskQueue');

const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
};

test('priority task queue keeps one task active and lets foreground work overtake queued background work', async () => {
    const queue = createPriorityTaskQueue();
    const gate = deferred();
    const order = [];

    const active = queue.enqueue(async () => {
        order.push('active-start');
        await gate.promise;
        order.push('active-end');
    }, 'normal');
    const background = queue.enqueue(async () => { order.push('background'); }, 'background');
    const normal = queue.enqueue(async () => { order.push('normal'); }, 'normal');
    const foregroundA = queue.enqueue(async () => { order.push('foreground-a'); }, 'foreground');
    const foregroundB = queue.enqueue(async () => { order.push('foreground-b'); }, 'foreground');

    assert.equal(queue.isRunning(), true);
    assert.equal(queue.pendingCount(), 4);
    gate.resolve();
    await Promise.all([active, background, normal, foregroundA, foregroundB]);

    assert.deepEqual(order, [
        'active-start',
        'active-end',
        'foreground-a',
        'foreground-b',
        'normal',
        'background',
    ]);
});

test('priority task queue continues after a rejected task', async () => {
    const queue = createPriorityTaskQueue();
    await assert.rejects(
        queue.enqueue(async () => { throw new Error('synthetic failure'); }),
        /synthetic failure/
    );
    assert.equal(await queue.enqueue(async () => 'recovered'), 'recovered');
});

test('priority task queue never reorders work across a state barrier', async () => {
    const queue = createPriorityTaskQueue();
    const gate = deferred();
    const order = [];

    const active = queue.enqueue(async () => { await gate.promise; order.push('active'); });
    const beforeBarrier = queue.enqueue(async () => { order.push('before-barrier'); }, 'background');
    const barrier = queue.enqueue(async () => { order.push('mutation'); }, 'normal', true);
    const foregroundAfter = queue.enqueue(async () => { order.push('foreground-after'); }, 'foreground');

    gate.resolve();
    await Promise.all([active, beforeBarrier, barrier, foregroundAfter]);
    assert.deepEqual(order, ['active', 'before-barrier', 'mutation', 'foreground-after']);
});
