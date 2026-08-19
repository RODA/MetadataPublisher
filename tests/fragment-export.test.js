#!/usr/bin/env node
/** Verifies fragment overrides and shadow XML during codebook export. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdb = require('../dist/modules/metadata/codebook');
const cdbact = require('../dist/modules/metadata/codebookActions');
const {
    ensureVarFragmentFromBackend,
    fetchVarFragmentsFromBackendBatch,
    readVarMetaFromFragment,
    readVarXmlFragmentFast,
} = require('../dist/host/electron/variableFragmentAccess');
const {
    ensureVarFragmentStoreComplete,
    varFragFileName,
} = require('../dist/modules/metadata/fragments/varFragmentStore');
const { writeDataDscrXmlFromPayload } = require('../dist/modules/metadata/io/dataDscrWriter');
const {
    buildForeignFragmentDataDscrRows,
    buildIndexedDataDscrRows,
} = require('../dist/modules/metadata/io/dataDscrExport');

const makeTempDir = async () => {
    return await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-fragment-export-test-'));
};

const resetCodebookFragmentState = () => {
    cdb.clearVarXmlFragments();
    cdb.clearVarXmlOverrides();
    cdb.setLoadedCodebookSourcePath(null);
    cdb.setVarFragmentStoreDir(null);
    cdb.setVarFragmentOrder([]);
    cdb.setVarXmlIndex(null);
};

test('reads variable fragment metadata without inventing a dataset-backed weight signal', () => {
    const meta = readVarMetaFromFragment(
        'income',
        '<var name="income" nature="ratio" dcml="2"><labl>Household income</labl><varFormat type="numeric">F10.2</varFormat></var>'
    );

    assert.deepEqual(meta, {
        name: 'income',
        label: 'Household income',
        type: 'numeric',
        width: 10,
        decimals: 2,
        measure: 'ratio',
        has_more_doc: false,
        possible_weight: undefined,
    });
});

test('reads variable fragments from memory, override, disk store, and source index', async () => {
    resetCodebookFragmentState();
    const tmp = await makeTempDir();
    try {
        const sourceXml = [
            '<codeBook><dataDscr>',
            '<var name="source" ID="V1"><labl>From source</labl></var>',
            '</dataDscr></codeBook>',
        ].join('');
        const sourcePath = path.join(tmp, 'codebook.xml');
        await fs.promises.writeFile(sourcePath, sourceXml, 'utf8');
        const start = sourceXml.indexOf('<var name="source"');
        const end = sourceXml.indexOf('</var>', start) + '</var>'.length;

        cdb.setLoadedCodebookSourcePath(sourcePath);
        cdb.setVarFragmentStoreDir(tmp);
        cdb.setVarXmlIndex({
            xmlns: 'ddi:test',
            vars: new Map([
                ['mem', { start: 0, end: 0, prefix: 'm' }],
                ['override', { start: 0, end: 0, prefix: 'o' }],
                ['disk', { start: 0, end: 0, prefix: 'd' }],
                ['source', { start, end, prefix: 's' }],
            ]),
            stop: () => {},
        });

        cdb.setVarXmlFragment('mem', '<var name="mem"/>', 'mx');
        cdb.setVarXmlOverride('override', '<var name="override"/>', 'ox');
        await fs.promises.writeFile(path.join(tmp, varFragFileName('disk')), '<var name="disk"/>', 'utf8');

        assert.deepEqual(await readVarXmlFragmentFast('mem'), {
            xml: '<var name="mem"/>',
            prefix: 'mx',
            xmlns: 'ddi:test',
        });

        const sourceOverCacheXml = '<var name="source" ID="cached"><labl>Stale cache</labl></var>';
        cdb.setVarXmlFragment('source', sourceOverCacheXml, 'cached');
        const sourceOverCache = await readVarXmlFragmentFast('source', { preferSource: true });
        assert.equal(sourceOverCache.xml, '<var name="source" ID="V1"><labl>From source</labl></var>');
        assert.equal(sourceOverCache.prefix, 's');
        assert.deepEqual(await readVarXmlFragmentFast('override'), {
            xml: '<var name="override"/>',
            prefix: 'ox',
            xmlns: 'ddi:test',
        });
        assert.deepEqual(await readVarXmlFragmentFast('disk'), {
            xml: '<var name="disk"/>',
            prefix: 'd',
            xmlns: 'ddi:test',
        });

        const fromSource = await readVarXmlFragmentFast('source');
        assert.equal(fromSource.xml, '<var name="source" ID="V1"><labl>From source</labl></var>');
        assert.equal(fromSource.prefix, 's');
        assert.equal(fromSource.xmlns, 'ddi:test');
        assert.equal(cdb.getVarXmlFragment('source').xml, fromSource.xml);
    } finally {
        resetCodebookFragmentState();
        await new Promise((resolve) => setTimeout(resolve, 50));
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('source index errors reject fragment reads instead of reporting absence', async () => {
    resetCodebookFragmentState();
    const tmp = await makeTempDir();
    try {
        const sourcePath = path.join(tmp, 'codebook.xml');
        await fs.promises.writeFile(sourcePath, '<codeBook><dataDscr><var name="source"/></dataDscr></codeBook>', 'utf8');

        cdb.setLoadedCodebookSourcePath(sourcePath);
        cdb.setVarFragmentStoreDir(tmp);
        cdb.setVarXmlIndex({
            xmlns: '',
            error: 'synthetic partial index failure',
            vars: new Map([['source', { start: 21, end: 41, prefix: '' }]]),
            stop: () => {},
        });

        await assert.rejects(
            readVarXmlFragmentFast('source'),
            /source-index-error:synthetic partial index failure/
        );
    } finally {
        resetCodebookFragmentState();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('fetches and stores backend-built fragments without launching R', async () => {
    resetCodebookFragmentState();
    const original = cdbact.getVariableMetadataBatch;
    cdbact.getVariableMetadataBatch = async (_backend, names) => {
        assert.ok(
            JSON.stringify(names) === JSON.stringify(['age', 'missing']) ||
            JSON.stringify(names) === JSON.stringify(['age'])
        );
        return [
            { name: 'age', var_xml: '<var name="age"><labl>Age</labl></var>' },
            { name: 'empty', var_xml: '' },
        ];
    };

    try {
        const batch = await fetchVarFragmentsFromBackendBatch({}, [' age ', '', 'missing']);
        assert.equal(batch.size, 1);
        assert.equal(batch.get('age'), '<var name="age"><labl>Age</labl></var>');

        const xml = await ensureVarFragmentFromBackend({}, 'age');
        assert.equal(xml, '<var name="age"><labl>Age</labl></var>');
        assert.equal(cdb.getVarXmlFragment('age').xml, xml);
    } finally {
        cdbact.getVariableMetadataBatch = original;
        resetCodebookFragmentState();
    }
});

test('writes dataDscr XML with escaping, DDI precision, missing flags, and preserved fragments', async () => {
    const tmp = await makeTempDir();
    const outPath = path.join(tmp, 'dataDscr.xml');
    try {
        await writeDataDscrXmlFromPayload({
            vars: [
                {
                    id: 'V&1',
                    name: 'income',
                    label: 'Income <net>',
                    type: 'numeric',
                    width: 10,
                    decimals: 2,
                    nature: 'ratio',
                    labels: [
                        { value: '1', label: 'Low' },
                        { value: '99', label: 'Refused' },
                        { value: '2', label: '' },
                    ],
                    missing_values: ['99'],
                    missing_range: [97, 99],
                    freqs: [
                        { value: '1', freq: 12 },
                        { value: '99', freq: 3 },
                    ],
                },
                {
                    var_xml: '      <var name="preserved">\n        <labl>Preserved</labl>\n      </var>\n',
                    preserve_xml: true,
                },
            ],
        }, outPath);

        const xml = await fs.promises.readFile(outPath, 'utf8');
        assert.match(xml, /<dataDscr>/);
        assert.match(xml, /<var ID="V&amp;1" name="income" dcml="2" nature="ratio">/);
        assert.match(xml, /<labl>Income &lt;net&gt;<\/labl>/);
        assert.match(xml, /<varFormat type="numeric">F10\.2<\/varFormat>/);
        assert.match(xml, /<catgry missing="Y">\n        <catValu>99<\/catValu>/);
        assert.match(xml, /<range UNITS="INT" min="97" max="99"\/>/);
        assert.match(xml, /    <var name="preserved">\n      <labl>Preserved<\/labl>\n    <\/var>/);
        assert.doesNotMatch(xml, /<catValu>2<\/catValu>/);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('builds indexed dataDscr rows from overrides, disk fragments, and memory cache', async () => {
    const tmp = await makeTempDir();
    const calls = {
        persisted: [],
        setFragments: [],
        order: [],
    };
    try {
        await fs.promises.writeFile(path.join(tmp, varFragFileName('disk')), '<var name="disk"/>', 'utf8');
        const result = await buildIndexedDataDscrRows({
            index: {
                vars: new Map([
                    ['disk', { start: 10, end: 20, prefix: 'd' }],
                    ['override', { start: 20, end: 30, prefix: 'o' }],
                    ['cache', { start: 30, end: 40, prefix: 'c' }],
                ]),
            },
            overrides: new Map([
                ['override', { xml: '<var name="override" dcml="2"/>', prefix: 'ov' }],
                ['extra', { xml: '<var name="extra"/>', prefix: '' }],
            ]),
            preferredOrder: ['override'],
            fragmentCache: new Map([
                ['cache', { xml: '<var name="cache"/>' }],
            ]),
            fragmentStoreDir: tmp,
            varFragFileName,
            setVarXmlFragment: (name, xml, prefix) => calls.setFragments.push({ name, xml, prefix }),
            persistVarFragmentAndOrder: async (name, xml) => { calls.persisted.push({ name, xml }); },
            setVarFragmentOrderAndPersist: async (order) => { calls.order = order; },
        });

        assert.equal(result.ok, true);
        assert.deepEqual(result.rows.map((row) => row.name), ['override', 'disk', 'cache', 'extra']);
        assert.deepEqual(result.rows.map((row) => row.preserve_xml), [false, true, true, false]);
        assert.deepEqual(calls.order, ['override', 'disk', 'cache', 'extra']);
        assert.equal(calls.setFragments.find((x) => x.name === 'disk').prefix, 'd');
        assert.ok(calls.persisted.some((x) => x.name === 'override'));
        assert.ok(calls.persisted.some((x) => x.name === 'cache'));
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('reports incomplete indexed exports when a fragment cannot be found', async () => {
    const result = await buildIndexedDataDscrRows({
        index: { vars: new Map([['missing', { start: 0, end: 10, prefix: '' }]]) },
        overrides: new Map(),
        preferredOrder: [],
        fragmentCache: new Map(),
        fragmentStoreDir: null,
        varFragFileName,
        setVarXmlFragment: () => {},
        persistVarFragmentAndOrder: async () => {},
        setVarFragmentOrderAndPersist: async () => {},
    });

    assert.deepEqual(result, { ok: false, error: 'fragment-store-incomplete:missing' });
});

test('reports source index errors before treating fragments as absent', async () => {
    const result = await buildIndexedDataDscrRows({
        index: {
            error: 'synthetic index read failure',
            vars: new Map([['missing', { start: 0, end: 10, prefix: '' }]]),
        },
        overrides: new Map(),
        preferredOrder: [],
        fragmentCache: new Map(),
        fragmentStoreDir: null,
        varFragFileName,
        setVarXmlFragment: () => {},
        persistVarFragmentAndOrder: async () => {},
        setVarFragmentOrderAndPersist: async () => {},
    });

    assert.deepEqual(result, {
        ok: false,
        error: 'source-index-error:synthetic index read failure',
    });
});

test('fragment hydration reports source index errors explicitly', async () => {
    resetCodebookFragmentState();
    const tmp = await makeTempDir();
    try {
        cdb.setLoadedCodebookSourcePath(path.join(tmp, 'study.xml'));
        cdb.setVarFragmentStoreDir(tmp);
        cdb.setVarXmlIndex({
            error: 'synthetic async index failure',
            vars: new Map([['income', { start: 0, end: 10, prefix: '' }]]),
            stop: () => {},
        });

        const result = await ensureVarFragmentStoreComplete();

        assert.deepEqual(result, {
            ok: false,
            error: 'source-index-error:synthetic async index failure',
        });
    } finally {
        resetCodebookFragmentState();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('builds foreign dataDscr rows from local fragments and backend fallbacks', async () => {
    const tmp = await makeTempDir();
    const persisted = [];
    const setFragments = [];
    try {
        await fs.promises.writeFile(path.join(tmp, varFragFileName('disk')), '<var name="disk"/>', 'utf8');
        const result = await buildForeignFragmentDataDscrRows({
            backend: {},
            listVariableNames: async () => ['override', 'mem', 'disk', 'backend', 'missing'],
            getVariableMetadataBatch: async (_backend, names) => {
                assert.deepEqual(names, ['backend', 'missing']);
                return [{ name: 'backend', var_xml: '<var name="backend"/>' }];
            },
            overrides: new Map([['override', { xml: '<var name="override"/>' }]]),
            fragmentCache: new Map([['mem', { xml: '<var name="mem"/>' }]]),
            fragmentStoreDir: tmp,
            varFragFileName,
            setVarXmlFragment: (name, xml, prefix) => setFragments.push({ name, xml, prefix }),
            persistVarFragmentAndOrder: async (name, xml) => { persisted.push({ name, xml }); },
        });

        assert.equal(result.complete, false);
        assert.deepEqual(result.rows.map((row) => row.name), ['override', 'mem', 'disk', 'backend']);
        assert.deepEqual(result.rows.map((row) => row.preserve_xml), [false, true, true, true]);
        assert.deepEqual(setFragments, [{ name: 'backend', xml: '<var name="backend"/>', prefix: '' }]);
        assert.deepEqual(persisted, [{ name: 'backend', xml: '<var name="backend"/>' }]);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
