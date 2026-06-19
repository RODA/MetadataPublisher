const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    serializeJsonNodeToXml,
    serializeJsonNodeToXmlStream,
} = require('../dist/modules/metadata/io/exportPipeline');
const {
    buildDdiXmlStreamForExportWithDeps,
} = require('../dist/modules/metadata/io/codebookExport');
const {
    asyncXmlChunksToReadableStream,
    spliceTopLevelXmlSections,
} = require('../dist/modules/metadata/io/xmlSectionStream');

const readBlobPartStream = async (stream) => {
    const reader = stream.getReader();
    const chunks = [];
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            if (typeof next.value === 'string') chunks.push(next.value);
            else if (next.value instanceof Blob) chunks.push(await next.value.text());
            else chunks.push(new TextDecoder().decode(next.value));
        }
    } finally {
        reader.releaseLock();
    }
    return { chunks, text: chunks.join('') };
};

test('tree serializer stream matches compatibility string serialization lazily', async () => {
    const tree = {
        name: 'codeBook',
        attributes: { ID: 'A&B' },
        children: Array.from({ length: 1000 }, (_value, index) => ({
            name: 'notes',
            attributes: { ID: String(index) },
            value: `Note <${index}>`,
        })),
    };

    const expected = serializeJsonNodeToXml(tree);
    const streamed = await readBlobPartStream(serializeJsonNodeToXmlStream(tree));

    assert.equal(streamed.text, expected);
    assert.ok(streamed.chunks.length > 1000);
    assert.match(streamed.text, /ID="A&amp;B"/);
});

test('top-level section splicer handles chunk boundaries, namespaces, order, and NUL bytes', async () => {
    const source = [
        '<ddi:codeBook xmlns:ddi="ddi:test">\n',
        '  <ddi:stdyDscr><ddi:citation/></ddi:stdyDscr>\n',
        '  <ddi:dataDscr><ddi:var name="old"/></ddi:dataDscr>\n',
        '</ddi:codeBook>',
    ].join('');
    async function* chunks() {
        for (let index = 0; index < source.length; index += 3) {
            yield source.slice(index, index + 3);
        }
    }
    const replacements = new Map([
        ['docDscr', () => ['  <docDscr><citation/></docDscr>']],
        ['dataDscr', () => ['  <dataDscr>\n', '    <var name="new\u0000"/>\n', '  </dataDscr>']],
    ]);
    const stream = asyncXmlChunksToReadableStream(spliceTopLevelXmlSections({
        chunks: chunks(),
        replacements,
        order: ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'],
    }));

    const result = (await readBlobPartStream(stream)).text;

    assert.ok(result.indexOf('<ddi:docDscr>') < result.indexOf('<ddi:stdyDscr>'));
    assert.match(result, /<ddi:dataDscr>[\s\S]*<ddi:var name="new"\/>/);
    assert.doesNotMatch(result, /name="old"/);
    assert.doesNotMatch(result, /\u0000/);
    assert.doesNotMatch(result, /<ddi:ddi:/);
});

test('indexed DDI export streams source sections and generated variable fragments', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-incremental-export-'));
    const sourcePath = path.join(tmp, 'study.xml');
    const source = [
        '<codeBook>\n',
        '  <docDscr><citation><titlStmt><titl>Old</titl></titlStmt></citation></docDscr>\n',
        '  <stdyDscr><citation/></stdyDscr>\n',
        '  <fileDscr/>\n',
        '  <dataDscr><var name="old"/></dataDscr>\n',
        '</codeBook>',
    ].join('');
    await fs.promises.writeFile(sourcePath, source, 'utf8');

    const tree = {
        name: 'codeBook',
        children: [
            { name: 'docDscr', children: [{ name: 'citation', value: 'New' }] },
            { name: 'stdyDscr', children: [{ name: 'citation' }] },
            { name: 'fileDscr' },
        ],
    };
    const fragments = new Map([
        ['first', { xml: '<var name="first"><labl>First</labl></var>' }],
        ['second', { xml: '<var name="second"><labl>Second</labl></var>' }],
    ]);
    const index = {
        vars: new Map([
            ['first', { start: 0, end: 0, prefix: '' }],
            ['second', { start: 0, end: 0, prefix: '' }],
        ]),
    };

    try {
        const backend = {
            capabilities: {
                supportsHostMounts: false,
                supportsLocalFilesystem: false,
                supportsBinaryPayloads: true,
            },
            getEmbeddedDataset: async () => ({
                ok: true,
                stream: new Blob([Uint8Array.from([1, 2, 3])]).stream(),
            }),
        };
        const result = await buildDdiXmlStreamForExportWithDeps(backend, {
            appVersion: 'test',
            getDdiElement: () => null,
            getLoadedCodebook: () => tree,
            getSourcePath: () => sourcePath,
            getShadowPath: () => null,
            getIndex: () => index,
            getOverrides: () => new Map(),
            getPreferredVarOrder: () => ['second', 'first'],
            getFragmentCache: () => fragments,
            getFragmentStoreDir: () => null,
            isCodebookDirty: () => false,
            isDataDscrTouched: () => false,
            varFragFileName: (name) => `${name}.xml`,
            setVarXmlFragment: () => {},
            persistVarFragmentAndOrder: async () => {},
            setVarFragmentOrderAndPersist: async () => {},
            listVariableNames: async () => [],
            getVariableMetadataBatch: async () => [],
            runMetadataCommandOrRecoverLoadedDataset: async () => {
                assert.fail('base64 fallback should not run for a binary backend');
            },
            runOrRecoverLoadedDataset: async () => null,
            runCommand: async () => null,
        });
        assert.equal(result.ok, true);
        const streamed = await readBlobPartStream(result.stream);

        assert.ok(streamed.chunks.length > 5);
        assert.doesNotMatch(streamed.text, /name="old"/);
        assert.ok(streamed.text.indexOf('name="second"') < streamed.text.indexOf('name="first"'));
        assert.match(streamed.text, /<citation>New<\/citation>/);
        assert.match(streamed.text, /subject="R dataset, serialized gzip"[\s\S]*AQID/);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('foreign dataset export streams a cloned descriptor tree when fragments are complete', async () => {
    const tree = {
        name: 'codeBook',
        children: [
            { name: 'docDscr' },
            { name: 'stdyDscr' },
            { name: 'fileDscr', children: [{ name: 'fileTxt' }] },
        ],
    };
    const result = await buildDdiXmlStreamForExportWithDeps({}, {
        appVersion: 'test',
        getDdiElement: () => null,
        getLoadedCodebook: () => tree,
        getSourcePath: () => '/workspace/study.sav',
        getShadowPath: () => null,
        getIndex: () => null,
        getOverrides: () => new Map(),
        getPreferredVarOrder: () => [],
        getFragmentCache: () => new Map([
            ['income', { xml: '<var name="income"><labl>Income</labl></var>' }],
        ]),
        getFragmentStoreDir: () => null,
        isCodebookDirty: () => false,
        isDataDscrTouched: () => false,
        varFragFileName: (name) => `${name}.xml`,
        setVarXmlFragment: () => {},
        persistVarFragmentAndOrder: async () => {},
        setVarFragmentOrderAndPersist: async () => {},
        listVariableNames: async () => ['income'],
        getVariableMetadataBatch: async () => [],
        runMetadataCommandOrRecoverLoadedDataset: async () => '',
        runOrRecoverLoadedDataset: async () => null,
        runCommand: async () => ({ caseQnty: 20, varQnty: 1 }),
    });

    assert.equal(result.ok, true);
    const streamed = await readBlobPartStream(result.stream);
    assert.match(streamed.text, /<dataDscr>[\s\S]*name="income"/);
    assert.match(streamed.text, /<fileName>study<\/fileName>/);
    assert.match(streamed.text, /<caseQnty>20<\/caseQnty>/);
    assert.deepEqual(tree.children[2], { name: 'fileDscr', children: [{ name: 'fileTxt' }] });
});

test('foreign dataset export fails when fragments remain incomplete', async () => {
    const result = await buildDdiXmlStreamForExportWithDeps({}, {
        appVersion: 'test',
        getDdiElement: () => null,
        getLoadedCodebook: () => ({ name: 'codeBook', children: [] }),
        getSourcePath: () => '/workspace/study.sav',
        getShadowPath: () => null,
        getIndex: () => null,
        getOverrides: () => new Map(),
        getPreferredVarOrder: () => [],
        getFragmentCache: () => new Map(),
        getFragmentStoreDir: () => null,
        isCodebookDirty: () => false,
        isDataDscrTouched: () => false,
        varFragFileName: (name) => `${name}.xml`,
        setVarXmlFragment: () => {},
        persistVarFragmentAndOrder: async () => {},
        setVarFragmentOrderAndPersist: async () => {},
        listVariableNames: async () => ['income'],
        getVariableMetadataBatch: async () => [],
        runMetadataCommandOrRecoverLoadedDataset: async () => {
            assert.fail('foreign full-section fallback should not run');
        },
        runOrRecoverLoadedDataset: async () => {
            assert.fail('foreign full-section fallback should not run');
        },
        runCommand: async () => ({ caseQnty: 20, varQnty: 1 }),
    });

    assert.deepEqual(result, {
        ok: false,
        error: 'foreign-fragment-store-incomplete',
    });
});
