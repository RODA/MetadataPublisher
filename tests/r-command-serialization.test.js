const assert = require('node:assert/strict');
const test = require('node:test');

const {
    describeVariable,
    describeVariableStats,
} = require('../dist/modules/metadata/runtime/rBackend');
const {
    serializeMetadataRCommand,
} = require('../dist/modules/metadata/runtime/rCommands');
const {
    updateDatasetVarSignalsBatchVoid,
} = require('../dist/modules/metadata/fragments/backgroundVarIndex');

const escapeForRCommand = (text) => {
    return String(text).replace(/\\/g, '/').replace(/"/g, '\\"');
};

const makeBackend = () => {
    const calls = [];
    return {
        calls,
        backend: {
            mode: 'nativer',
            capabilities: { supportsHostMounts: false },
            ensureReady: async () => 'ready',
            run: async (cmd, opts) => {
                calls.push({ cmd, opts });
                return { ok: true, result: { ok: true } };
            },
        },
    };
};

test('serializes describe-variable command with escaped names and weights', async () => {
    const { backend, calls } = makeBackend();
    const reloadLoadedDataset = async () => {
        assert.fail('reload should not run for a successful command');
    };

    const result = await describeVariable(
        backend,
        'age"score\\raw',
        'weight"main\\raw',
        reloadLoadedDataset
    );

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls, [
        {
            cmd: 'describe_variable("age\\"score/raw", wt = "weight\\"main/raw")',
            opts: { returnValue: undefined },
        },
    ]);
});

test('serializes describe-variable-stats command with null weight', async () => {
    const { backend, calls } = makeBackend();
    const reloadLoadedDataset = async () => {
        assert.fail('reload should not run for a successful command');
    };

    const result = await describeVariableStats(
        backend,
        'income',
        undefined,
        reloadLoadedDataset
    );

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls, [
        {
            cmd: 'describe_variable_stats("income", wt = NULL)',
            opts: { returnValue: undefined },
        },
    ]);
});

test('serializes variable signal batch update as one escaped JSON payload', async () => {
    const { backend, calls } = makeBackend();
    const items = [
        {
            name: 'income',
            signal: {
                label: 'Income "net"',
                categories: [{ value: '1', label: 'Yes' }],
                missing_values: ['9'],
                missing_range: null,
                type: 'numeric',
                width: 10,
                decimals: 2,
                has_more_doc: true,
            },
        },
    ];

    await updateDatasetVarSignalsBatchVoid(backend, items);

    const payload = escapeForRCommand(JSON.stringify({ vars: items }));
    assert.deepEqual(calls, [
        {
            cmd: `update_dataset_var_signals_batch("${payload}")`,
            opts: { returnValue: false },
        },
    ]);
});

test('serializes typed metadata R command protocol requests', () => {
    assert.equal(
        serializeMetadataRCommand({
            kind: 'describe-variable',
            variableName: 'age"score\\raw',
            weightVariableName: 'weight"main\\raw',
        }),
        'describe_variable("age\\"score/raw", wt = "weight\\"main/raw")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'describe-variable-stats',
            variableName: 'income',
            weightVariableName: null,
        }),
        'describe_variable_stats("income", wt = NULL)'
    );
});
