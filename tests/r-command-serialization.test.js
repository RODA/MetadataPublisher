/** Verifies metadata requests serialize safely into the R worker protocol. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    describeVariable,
    describeVariableStats,
    getVariableMetadataBatch,
    loadDDIBundle,
    loadDDIBundleResult,
    runOrRecoverLoadedDataset,
    runMetadataCommandOrRecoverLoadedDataset,
    runMetadataCommandOrThrowNoUi,
    variableMetadataRows,
} = require('../dist/modules/metadata/runtime/rBackend');
const {
    escapeForR,
} = require('../dist/modules/backend/rUtils');
const {
    describeVariableCommand,
    describeVariableRequest,
    describeVariableStatsCommand,
    getVariableMetadataBatchCommand,
    updateVariableCategoriesCommand,
    updateVariableDocStateCommand,
    updateVariableMetaCommand,
    serializeMetadataRCommand,
} = require('../dist/modules/metadata/runtime/rCommands');
const {
    updateDatasetVarSignalsBatchVoid,
} = require('../dist/modules/metadata/fragments/backgroundVarIndex');

const escapeForRCommand = (text) => {
    return String(text)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        .replace(/\f/g, '\\f')
        .replace(/\u0008/g, '\\b');
};

const makeBackend = () => {
    const calls = [];
    return {
        calls,
        backend: {
            mode: 'nativer',
            capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
            ensureReady: async () => 'ready',
            run: async (cmd, opts) => {
                calls.push({ cmd, opts });
                return { ok: true, result: { ok: true } };
            },
        },
    };
};

test('escapes R string literals without rewriting user backslashes', () => {
    assert.equal(
        escapeForR('Income \\ tax "raw"\nnext\tcol'),
        'Income \\\\ tax \\"raw\\"\\nnext\\tcol'
    );
});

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
            cmd: 'describe_variable("age\\"score\\\\raw", wt = "weight\\"main\\\\raw")',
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

test('metadata runtime prefers typed backend command protocol', async () => {
    const calls = [];
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        run: async () => assert.fail('legacy run should not be called when typed protocol is available'),
        runMetadataCommand: async (request, opts) => {
            calls.push({ request, opts });
            return { ok: true, result: { ok: true, name: 'age' } };
        },
    };

    const result = await runMetadataCommandOrThrowNoUi(
        backend,
        describeVariableRequest('age"score\\raw', 'weight"main\\raw'),
        describeVariableCommand('age"score\\raw', 'weight"main\\raw')
    );

    assert.deepEqual(result, { ok: true, name: 'age' });
    assert.deepEqual(calls, [
        {
            request: {
                kind: 'describe-variable',
                variableName: 'age"score\\raw',
                weightVariableName: 'weight"main\\raw',
            },
            opts: { returnValue: undefined },
        },
    ]);
});

test('metadata runtime falls back to legacy expression for old backends', async () => {
    const calls = [];
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        run: async (cmd, opts) => {
            calls.push({ cmd, opts });
            return { ok: true, result: { ok: true } };
        },
    };

    const result = await runMetadataCommandOrThrowNoUi(
        backend,
        describeVariableRequest('age"score\\raw', null),
        describeVariableCommand('age"score\\raw', null),
        { returnValue: true }
    );

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls, [
        {
            cmd: 'describe_variable("age\\"score\\\\raw", wt = NULL)',
            opts: { returnValue: true },
        },
    ]);
});

test('metadata batch normalization preserves an absent possible-weight signal', async () => {
    const calls = [];
    const backend = {
        mode: 'nativer',
        ensureReady: async () => 'ready',
        runMetadataCommand: async (request, opts) => {
            calls.push({ request, opts });
            return {
                ok: true,
                result: {
                    vars: [
                        { name: 'unknown' },
                        { name: 'rejected', semantic_type: 'cat', possible_weight: false },
                        { name: 'accepted', semantic_type: 'numcat', possible_weight: true },
                    ],
                },
            };
        },
        run: async () => assert.fail('typed metadata command should be used'),
    };

    const rows = await getVariableMetadataBatch(
        backend,
        ['unknown', 'rejected', 'accepted'],
        async () => assert.fail('dataset reload should not run'),
        { priority: 'background' }
    );

    assert.equal(rows[0].possible_weight, undefined);
    assert.equal(rows[1].possible_weight, false);
    assert.equal(rows[2].possible_weight, true);
    assert.equal(rows[0].semantic_type, '');
    assert.equal(rows[1].semantic_type, 'cat');
    assert.equal(rows[2].semantic_type, 'numcat');
    assert.deepEqual(calls[0].opts, { returnValue: undefined, priority: 'background' });
});

test('metadata batch consumes the DDIwR columnar projection', async () => {
    const backend = {
        mode: 'nativer',
        ensureReady: async () => 'ready',
        runMetadataCommand: async () => ({
            ok: true,
            result: {
                abi: 1,
                layout: 'columnar',
                columns: [2, 1],
                projection: {
                    identity: {
                        name: ['weight', 'group'],
                        ID: ['weight-id', 'group-id'],
                    },
                    annotations: {
                        label: ['Sampling weight', 'Group'],
                        measurement: ['ratio', 'nominal'],
                    },
                    classification: ['num', 'cat'],
                    weight_signal: {
                        numeric_compatible: [true, false],
                        has_labels: [false, true],
                        has_observed_value: [true, true],
                        has_negative_value: [false, false],
                    },
                    summaries: {
                        width: [8, 1],
                        decimals: [3, 0],
                    },
                    xml: ['<var name="weight"/>', '<var name="group"/>'],
                    xml_metadata: {
                        display_type: ['Numeric', 'Numeric'],
                        measurement: ['ratio', 'nominal'],
                        width: [8, 1],
                        decimals: [3, 0],
                    },
                },
            },
        }),
        run: async () => assert.fail('typed metadata command should be used'),
    };

    const rows = await getVariableMetadataBatch(
        backend,
        ['weight', 'group'],
        async () => assert.fail('dataset reload should not run')
    );

    assert.deepEqual(rows, [
        {
            name: 'weight',
            label: 'Sampling weight',
            type: 'Numeric',
            measure: 'ratio',
            width: 8,
            decimals: 3,
            semantic_type: 'num',
            possible_weight: true,
            id: 'weight-id',
            var_xml: '<var name="weight"/>',
        },
        {
            name: 'group',
            label: 'Group',
            type: 'Numeric',
            measure: 'nominal',
            width: 1,
            decimals: 0,
            semantic_type: 'cat',
            possible_weight: false,
            id: 'group-id',
            var_xml: '<var name="group"/>',
        },
    ]);
});

test('columnar metadata accepts auto-unboxed single-variable fields', () => {
    assert.deepEqual(variableMetadataRows({
        abi: 1,
        layout: 'columnar',
        projection: {
            identity: { name: 'weight', ID: 'weight-id' },
            annotations: { label: 'Weight', measurement: 'ratio' },
            classification: 'num',
            weight_signal: {
                numeric_compatible: true,
                has_labels: false,
                has_observed_value: true,
                has_negative_value: false,
            },
            summaries: { width: 8, decimals: 3 },
            xml: '<var name="weight"/>',
            xml_metadata: {
                display_type: 'Numeric',
                measurement: 'ratio',
                width: 8,
                decimals: 3,
            },
        },
    }), [{
        name: 'weight',
        id: 'weight-id',
        label: 'Weight',
        type: 'Numeric',
        measure: 'ratio',
        width: 8,
        decimals: 3,
        semantic_type: 'num',
        possible_weight: true,
        var_xml: '<var name="weight"/>',
    }]);
});

test('columnar metadata decodes named-list fields emitted by DDIwR', () => {
    assert.deepEqual(variableMetadataRows({
        abi: 1,
        layout: 'columnar',
        projection: {
            identity: {
                name: ['weight', 'group'],
                ID: {
                    weight: 'weight-id',
                    group: 'group-id',
                },
            },
            annotations: {
                label: {
                    weight: null,
                    group: 'Group',
                },
                measurement: {
                    weight: null,
                    group: 'nominal',
                },
            },
            classification: ['numcat', 'cat'],
            weight_signal: {
                numeric_compatible: [true, false],
                has_labels: [false, true],
                has_observed_value: [true, true],
                has_negative_value: [false, false],
            },
            summaries: { width: [1, 1], decimals: [0, 0] },
            xml: ['<var name="weight"/>', '<var name="group"/>'],
            xml_metadata: {
                display_type: ['Numeric', 'String'],
                measurement: [null, null],
                width: [1, 1],
                decimals: [0, 0],
            },
        },
    }), [
        {
            name: 'weight',
            id: 'weight-id',
            label: null,
            type: 'Numeric',
            measure: null,
            width: 1,
            decimals: 0,
            semantic_type: 'numcat',
            possible_weight: true,
            var_xml: '<var name="weight"/>',
        },
        {
            name: 'group',
            id: 'group-id',
            label: 'Group',
            type: 'String',
            measure: 'nominal',
            width: 1,
            decimals: 0,
            semantic_type: 'cat',
            possible_weight: false,
            var_xml: '<var name="group"/>',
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
            kind: 'load-ddi-bundle',
        }),
        'ddi_tree_elements()'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'set-dataset-origin',
            origin: 'foreign',
        }),
        'set_dataset_origin("foreign")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'load-embedded-dataset-b64',
            payload: '',
        }),
        'load_embedded_dataset_b64("")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'load-embedded-dataset-b64-file',
            filePath: '/tmp/raw"data\\file.b64',
        }),
        'load_embedded_dataset_b64_file("/tmp/raw\\"data\\\\file.b64")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'load-embedded-dataset-binary-file',
            filePath: '/tmp/dataset.bin',
        }),
        'load_embedded_dataset_binary_file("/tmp/dataset.bin")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'write-embedded-dataset-binary-file',
            filePath: '/tmp/dataset.bin',
        }),
        'write_embedded_dataset_binary_file("/tmp/dataset.bin")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'convert-dataset',
            filePath: '/tmp/source"data\\file.sav',
        }),
        'convert_dataset("/tmp/source\\"data\\\\file.sav")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'normalize-codebook',
        }),
        'normalize_codebook(codeBook)'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'read-dataset-dimensions',
        }),
        'if (exists("dataset", envir = .GlobalEnv)) list(caseQnty = nrow(dataset), varQnty = ncol(dataset)) else list(caseQnty = NA_integer_, varQnty = NA_integer_)'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'list-variable-names',
        }),
        'variable_names()'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'get-variable-metadata-batch',
            variableNames: ['age"score\\raw', 'income'],
        }),
        `get_dataDscr_payload_batch("${escapeForRCommand(JSON.stringify(['age"score\\raw', 'income']))}")`
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'get-variable-metadata-one',
            variableName: 'age"score\\raw',
        }),
        'get_variable_meta("age\\"score\\\\raw")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'describe-variable',
            variableName: 'age"score\\raw',
            weightVariableName: 'weight"main\\raw',
        }),
        'describe_variable("age\\"score\\\\raw", wt = "weight\\"main\\\\raw")'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'describe-variable-stats',
            variableName: 'income',
            weightVariableName: null,
        }),
        'describe_variable_stats("income", wt = NULL)'
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'update-variable-meta',
            variableName: 'age"score\\raw',
            patch: { label: 'Age "raw"', decimals: 2 },
        }),
        `update_variable_meta("age\\"score\\\\raw", "${escapeForRCommand(JSON.stringify({ label: 'Age "raw"', decimals: 2 }))}")`
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'update-variable-categories',
            variableName: 'income',
            payload: { categories: [{ value: '1', label: 'Yes' }] },
        }),
        `update_variable_categories("income", "${escapeForRCommand(JSON.stringify({ categories: [{ value: '1', label: 'Yes' }] }))}")`
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'update-variable-doc-state',
            variableName: 'income',
            docState: { element: 'qstn', text: 'Question "text"' },
        }),
        `update_variable_doc_state("income", "${escapeForRCommand(JSON.stringify({ element: 'qstn', text: 'Question "text"' }))}")`
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'update-dataset-var-signals-batch',
            items: [{ name: 'income', signal: { label: 'Income "net"' } }],
        }),
        `update_dataset_var_signals_batch("${escapeForRCommand(JSON.stringify({ vars: [{ name: 'income', signal: { label: 'Income "net"' } }] }))}")`
    );

    assert.equal(
        serializeMetadataRCommand({
            kind: 'get-embedded-dataset-b64',
        }),
        'get_embedded_dataset_b64()'
    );
});

test('typed R command helper functions delegate to the protocol serializer', () => {
    assert.equal(
        describeVariableCommand('age"score\\raw', 'weight"main\\raw'),
        serializeMetadataRCommand({
            kind: 'describe-variable',
            variableName: 'age"score\\raw',
            weightVariableName: 'weight"main\\raw',
        })
    );
    assert.equal(
        describeVariableStatsCommand('income', null),
        serializeMetadataRCommand({
            kind: 'describe-variable-stats',
            variableName: 'income',
            weightVariableName: null,
        })
    );
    assert.equal(
        getVariableMetadataBatchCommand(['age', 'income']),
        serializeMetadataRCommand({
            kind: 'get-variable-metadata-batch',
            variableNames: ['age', 'income'],
        })
    );
    assert.equal(
        updateVariableMetaCommand('age', { label: 'Age' }),
        serializeMetadataRCommand({
            kind: 'update-variable-meta',
            variableName: 'age',
            patch: { label: 'Age' },
        })
    );
    assert.equal(
        updateVariableCategoriesCommand('income', { categories: [] }),
        serializeMetadataRCommand({
            kind: 'update-variable-categories',
            variableName: 'income',
            payload: { categories: [] },
        })
    );
    assert.equal(
        updateVariableDocStateCommand('income', { selectedPath: [0, 1] }),
        serializeMetadataRCommand({
            kind: 'update-variable-doc-state',
            variableName: 'income',
            docState: { selectedPath: [0, 1] },
        })
    );
});

test('DDI bundle load result reports backend readiness failures', async () => {
    const result = await loadDDIBundleResult({
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'refused',
        run: async () => assert.fail('run should not be called when backend is refused'),
    });

    assert.deepEqual(result, {
        ok: false,
        reason: 'backend-not-ready',
        error: 'Backend is not ready.',
    });
});

test('DDI bundle load result reports command failures and invalid payloads', async () => {
    const commandFailure = await loadDDIBundleResult({
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        runMetadataCommand: async () => ({ ok: false, error: 'synthetic DDI command failure' }),
        run: async () => assert.fail('legacy run should not be used when typed command exists'),
    });

    assert.deepEqual(commandFailure, {
        ok: false,
        reason: 'bundle-command-failed',
        error: 'synthetic DDI command failure',
    });

    const invalidPayload = await loadDDIBundleResult({
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        runMetadataCommand: async () => ({ ok: true, result: { tree: {} } }),
        run: async () => assert.fail('legacy run should not be used when typed command exists'),
    });

    assert.deepEqual(invalidPayload, {
        ok: false,
        reason: 'invalid-bundle',
        error: 'Invalid DDI bundle payload.',
    });
});

test('DDI bundle compatibility loader preserves null for failures and returns decoded bundles', async () => {
    const failure = await loadDDIBundle({
        mode: 'web',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: false },
        ensureReady: async () => 'ready',
        run: async () => assert.fail('unsupported backend should not run commands'),
    });
    assert.equal(failure, null);

    const bundle = {
        tree: { name: 'codeBook' },
        elements: [{ name: 'codeBook' }],
    };
    const success = await loadDDIBundle({
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        runMetadataCommand: async () => ({ ok: true, result: bundle }),
        run: async () => assert.fail('legacy run should not be used when typed command exists'),
    });

    assert.deepEqual(success, bundle);
});

test('runtime recovery preserves loaded dataset reload failure reasons', async () => {
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        restart: async () => 'ready',
        ensureReady: async () => 'ready',
        run: async () => ({ ok: false, error: 'object "dataset" not found' }),
    };

    await assert.rejects(
        runOrRecoverLoadedDataset(
            backend,
            'describe_variable("age")',
            async () => ({
                ok: false,
                reason: 'missing-source',
                error: 'No loaded dataset source path is available.',
            })
        ),
        /loaded-dataset-reload-failed\(missing-source\): No loaded dataset source path is available\./
    );
});

test('metadata command recovery preserves loaded dataset reload failure reasons', async () => {
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        restart: async () => 'ready',
        ensureReady: async () => 'ready',
        runMetadataCommand: async () => ({ ok: false, error: 'session is not initialized' }),
        run: async () => assert.fail('legacy run should not be used when typed command exists'),
    };

    await assert.rejects(
        runMetadataCommandOrRecoverLoadedDataset(
            backend,
            describeVariableRequest('age', null),
            describeVariableCommand('age', null),
            async () => ({
                ok: false,
                reason: 'source-unreadable',
                error: 'EACCES: permission denied',
            })
        ),
        /loaded-dataset-reload-failed\(source-unreadable\): EACCES: permission denied/
    );
});

test('runtime recovery remains compatible with boolean reloaders', async () => {
    let calls = 0;
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        restart: async () => 'ready',
        ensureReady: async () => 'ready',
        run: async () => {
            calls += 1;
            if (calls === 1) return { ok: false, error: 'backend not ready' };
            return { ok: true, result: { ok: true } };
        },
    };

    const result = await runOrRecoverLoadedDataset(
        backend,
        'describe_variable("age")',
        async () => true
    );

    assert.deepEqual(result, { ok: true });
    assert.equal(calls, 2);
});

test('background R signal updates swallow backend failures', async () => {
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        run: async () => {
            throw new Error('R is busy');
        },
    };

    await assert.doesNotReject(() => updateDatasetVarSignalsBatchVoid(backend, [
        { name: 'income', signal: { label: 'Income' } },
    ]));
});

test('legacy dataset edits preserve literal quotes, backslashes and line breaks', async () => {
    const { updateDatasetCell } = require('../dist/modules/metadata/runtime/rBackend');
    const { backend, calls } = makeBackend();
    const column = 'net "income"';
    const value = 'a\\b\nnext';
    await updateDatasetCell(backend, 1, column, value, async () => false);
    assert.equal(calls[0].cmd, 'mp_update_dataset_cell(1, "net \\"income\\"", "a\\\\b\\nnext")');
});
