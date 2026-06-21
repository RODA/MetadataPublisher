#!/usr/bin/env node
/** Verifies scope filtering, levels, and safe structured log serialization. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { createLogger } = require('../dist/library/logger');

const captureConsole = (fn) => {
    const original = {
        error: console.error,
        log: console.log,
        warn: console.warn,
    };
    const lines = [];
    console.error = (line) => { lines.push({ method: 'error', line }); };
    console.log = (line) => { lines.push({ method: 'log', line }); };
    console.warn = (line) => { lines.push({ method: 'warn', line }); };
    try {
        fn();
    } finally {
        console.error = original.error;
        console.log = original.log;
        console.warn = original.warn;
    }
    return lines;
};

const withLogEnv = (env, fn) => {
    const oldLevel = process.env.MP_LOG_LEVEL;
    const oldScopes = process.env.MP_LOG_SCOPES;
    const oldDebugScopes = process.env.MP_DEBUG_SCOPES;
    try {
        delete process.env.MP_LOG_LEVEL;
        delete process.env.MP_LOG_SCOPES;
        delete process.env.MP_DEBUG_SCOPES;
        Object.assign(process.env, env);
        return fn();
    } finally {
        if (oldLevel === undefined) delete process.env.MP_LOG_LEVEL;
        else process.env.MP_LOG_LEVEL = oldLevel;
        if (oldScopes === undefined) delete process.env.MP_LOG_SCOPES;
        else process.env.MP_LOG_SCOPES = oldScopes;
        if (oldDebugScopes === undefined) delete process.env.MP_DEBUG_SCOPES;
        else process.env.MP_DEBUG_SCOPES = oldDebugScopes;
    }
};

test('keeps info and debug logs quiet by default', () => {
    const lines = withLogEnv({}, () => captureConsole(() => {
        const logger = createLogger('test:quiet');
        logger.info('not shown');
        logger.debug('not shown');
    }));

    assert.deepEqual(lines, []);
});

test('writes structured warn and error records by default', () => {
    const lines = withLogEnv({}, () => captureConsole(() => {
        const logger = createLogger('test:visible');
        logger.warn('careful', { value: 1 });
        logger.error('failed', { error: new Error('boom') });
    }));

    assert.deepEqual(lines.map((entry) => entry.method), ['warn', 'error']);
    const warnRecord = JSON.parse(lines[0].line);
    const errorRecord = JSON.parse(lines[1].line);
    assert.equal(warnRecord.level, 'warn');
    assert.equal(warnRecord.scope, 'test:visible');
    assert.equal(warnRecord.message, 'careful');
    assert.deepEqual(warnRecord.details, { value: 1 });
    assert.equal(errorRecord.level, 'error');
    assert.equal(errorRecord.details.error.message, 'boom');
});

test('enables debug output for matching scopes', () => {
    const lines = withLogEnv({ MP_LOG_SCOPES: 'test:*' }, () => captureConsole(() => {
        const logger = createLogger('test:debug');
        logger.debug('shown', { enabled: logger.isDebugEnabled() });
    }));

    assert.equal(lines.length, 1);
    assert.equal(lines[0].method, 'log');
    const record = JSON.parse(lines[0].line);
    assert.equal(record.level, 'debug');
    assert.equal(record.scope, 'test:debug');
    assert.deepEqual(record.details, { enabled: true });
});

test('logging failures do not escape to callers', () => {
    const originalWarn = console.warn;
    try {
        console.warn = () => {
            throw new Error('write EPIPE');
        };
        const logger = createLogger('test:broken-stdio');
        assert.doesNotThrow(() => logger.warn('late shutdown log'));
    } finally {
        console.warn = originalWarn;
    }
});
