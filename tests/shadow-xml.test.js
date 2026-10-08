/** Verifies namespace-safe shadow XML reconstruction from variable overrides. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createShadowRebuildController,
    rebuildShadowXml,
} = require('../dist/modules/metadata/fragments/shadowXml');

const makeTempDir = async () => {
    return await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-shadow-xml-test-'));
};

const makeIndex = (filePath, xml, names) => {
    return {
        filePath,
        xmlns: 'xmlns:ddi="urn:ddi:codebook:2_5"',
        vars: new Map(names.map((name) => {
            const startNeedle = `<ddi:var name="${name}"`;
            const start = xml.indexOf(startNeedle);
            assert.notEqual(start, -1, `missing fixture var ${name}`);
            const end = xml.indexOf('</ddi:var>', start) + '</ddi:var>'.length;
            assert.ok(end > start);
            return [name, { start, end, prefix: 'ddi:' }];
        })),
        ready: true,
        stop: () => {},
    };
};

test('rebuilds shadow XML with overridden fragments while preserving the surrounding document', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'source.xml');
    const outPath = path.join(tmp, 'shadow', 'source.shadow.xml');
    const sourceXml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<ddi:codeBook xmlns:ddi="urn:ddi:codebook:2_5">',
        '  <ddi:stdyDscr><ddi:citation><ddi:titlStmt><ddi:titl>Study</ddi:titl></ddi:titlStmt></ddi:citation></ddi:stdyDscr>',
        '  <ddi:dataDscr>',
        '    <ddi:var name="v1" ID="V1">',
        '      <ddi:labl>Original one</ddi:labl>',
        '    </ddi:var>',
        '    <ddi:var name="v2" ID="V2">',
        '      <ddi:labl>Original two</ddi:labl>',
        '    </ddi:var>',
        '  </ddi:dataDscr>',
        '</ddi:codeBook>',
        '',
    ].join('\n');

    await fs.promises.writeFile(sourcePath, sourceXml, 'utf8');

    let pauseChecks = 0;
    let sleeps = 0;
    const index = makeIndex(sourcePath, sourceXml, ['v1', 'v2']);

    try {
        await rebuildShadowXml({
            sourcePath,
            outPath,
            index,
            overrides: new Map([
                [
                    'v2',
                    {
                        prefix: 'ddi:',
                        xml: '<var name="v2" ID="V2"><labl>Changed two</labl><catgry><catValu>1</catValu><labl>Yes</labl></catgry></var>',
                    },
                ],
            ]),
            shouldPause: () => {
                pauseChecks += 1;
                return pauseChecks === 1;
            },
            sleepMs: async (ms) => {
                assert.equal(ms, 200);
                sleeps += 1;
            },
        });

        const out = await fs.promises.readFile(outPath, 'utf8');

        assert.equal(sleeps, 1);
        assert.match(out, /<ddi:codeBook xmlns:ddi="urn:ddi:codebook:2_5">/);
        assert.match(out, /<ddi:stdyDscr>/);
        assert.match(out, /<ddi:var name="v1" ID="V1">\n      <ddi:labl>Original one<\/ddi:labl>\n    <\/ddi:var>/);
        assert.doesNotMatch(out, /Original two/);
        assert.match(out, /<ddi:var name="v2" ID="V2"><ddi:labl>Changed two<\/ddi:labl><ddi:catgry><ddi:catValu>1<\/ddi:catValu><ddi:labl>Yes<\/ddi:labl><\/ddi:catgry><\/ddi:var>/);
        assert.match(out, /<\/ddi:dataDscr>\n<\/ddi:codeBook>\n$/);
        assert.doesNotMatch(out, /<var name="v2"/);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('rebuildShadowXml preserves source bytes when there are no overrides', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'source.xml');
    const outPath = path.join(tmp, 'shadow', 'source.shadow.xml');
    const sourceXml = [
        '<codeBook>',
        '  <dataDscr>',
        '    <var name="v1"><labl>Original one</labl></var>',
        '    <var name="v2"><labl>Original two</labl></var>',
        '  </dataDscr>',
        '</codeBook>',
        '',
    ].join('\n');

    await fs.promises.writeFile(sourcePath, sourceXml, 'utf8');
    const index = {
        filePath: sourcePath,
        xmlns: '',
        vars: new Map([
            [
                'v1',
                {
                    start: sourceXml.indexOf('<var name="v1"'),
                    end: sourceXml.indexOf('</var>') + '</var>'.length,
                    prefix: '',
                },
            ],
            [
                'v2',
                {
                    start: sourceXml.indexOf('<var name="v2"'),
                    end: sourceXml.lastIndexOf('</var>') + '</var>'.length,
                    prefix: '',
                },
            ],
        ]),
        ready: true,
        stop: () => {},
    };

    try {
        await rebuildShadowXml({
            sourcePath,
            outPath,
            index,
            overrides: new Map(),
            shouldPause: () => false,
        });

        assert.equal(await fs.promises.readFile(outPath, 'utf8'), sourceXml);
        await assert.rejects(
            () => fs.promises.stat(`${outPath}.tmp`),
            { code: 'ENOENT' }
        );
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('shadow rebuild controller reports missing state and rebuilds from supplied state', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'source.xml');
    const shadowPath = path.join(tmp, 'shadow.xml');
    const sourceXml = [
        '<codeBook>',
        '  <dataDscr>',
        '    <var name="v1"><labl>Original</labl></var>',
        '  </dataDscr>',
        '</codeBook>',
        '',
    ].join('\n');

    await fs.promises.writeFile(sourcePath, sourceXml, 'utf8');
    const index = {
        filePath: sourcePath,
        xmlns: '',
        vars: new Map([
            [
                'v1',
                {
                    start: sourceXml.indexOf('<var name="v1"'),
                    end: sourceXml.indexOf('</var>') + '</var>'.length,
                    prefix: '',
                },
            ],
        ]),
        ready: true,
        stop: () => {},
    };

    try {
        const missing = createShadowRebuildController({
            getSourcePath: () => null,
            getShadowPath: () => shadowPath,
            getIndex: () => index,
            getOverrides: () => new Map(),
            shouldPause: () => false,
        });

        assert.deepEqual(await missing.rebuildFromState(), { ok: false, error: 'missing-state' });

        const controller = createShadowRebuildController({
            getSourcePath: () => sourcePath,
            getShadowPath: () => shadowPath,
            getIndex: () => index,
            getOverrides: () => new Map([
                ['v1', { prefix: '', xml: '<var name="v1"><labl>Changed</labl></var>' }],
            ]),
            shouldPause: () => false,
        });

        assert.deepEqual(await controller.rebuildFromState(), { ok: true });
        assert.match(await fs.promises.readFile(shadowPath, 'utf8'), /<labl>Changed<\/labl>/);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('scheduled shadow rebuilds expose failures and recover on a later schedule', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'source.xml');
    const missingPath = path.join(tmp, 'missing.xml');
    const shadowPath = path.join(tmp, 'shadow.xml');
    const sourceXml = '<codeBook><dataDscr><var name="v1"><labl>Original</labl></var></dataDscr></codeBook>';
    await fs.promises.writeFile(sourcePath, sourceXml, 'utf8');
    const varStart = sourceXml.indexOf('<var name="v1"');
    const index = {
        filePath: sourcePath,
        xmlns: '',
        vars: new Map([['v1', {
            start: varStart,
            end: sourceXml.indexOf('</var>', varStart) + '</var>'.length,
            prefix: '',
        }]]),
        ready: true,
        stop: () => {},
    };
    let activeSourcePath = missingPath;
    const observed = [];

    try {
        const controller = createShadowRebuildController({
            getSourcePath: () => activeSourcePath,
            getShadowPath: () => shadowPath,
            getIndex: () => index,
            getOverrides: () => new Map(),
            shouldPause: () => false,
            onResult: (result) => observed.push(result),
        });

        const failed = await controller.schedule();
        assert.equal(failed.ok, false);
        assert.match(failed.error, /ENOENT/);
        assert.deepEqual(controller.getLastResult(), failed);
        assert.deepEqual(await controller.waitForIdle(), failed);

        activeSourcePath = sourcePath;
        const recovered = await controller.schedule();
        assert.deepEqual(recovered, { ok: true });
        assert.deepEqual(controller.getLastResult(), { ok: true });
        assert.deepEqual(observed, [failed, { ok: true }]);
        assert.equal(await fs.promises.readFile(shadowPath, 'utf8'), sourceXml);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('failed shadow rebuilds remove incomplete temporary files', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'source.xml');
    const shadowPath = path.join(tmp, 'shadow.xml');
    const sourceXml = '<codeBook><dataDscr><var name="v1"><labl>Original</labl></var></dataDscr></codeBook>';
    await fs.promises.writeFile(sourcePath, sourceXml, 'utf8');
    const varStart = sourceXml.indexOf('<var name="v1"');
    const index = {
        filePath: sourcePath,
        xmlns: '',
        vars: new Map([['v1', {
            start: varStart,
            end: sourceXml.indexOf('</var>', varStart) + '</var>'.length,
            prefix: '',
        }]]),
        ready: true,
        stop: () => {},
    };

    try {
        await assert.rejects(
            rebuildShadowXml({
                sourcePath,
                outPath: shadowPath,
                index,
                overrides: new Map(),
                shouldPause: () => true,
                sleepMs: async () => { throw new Error('synthetic rebuild failure'); },
            }),
            /synthetic rebuild failure/
        );
        await assert.rejects(fs.promises.stat(`${shadowPath}.tmp`), { code: 'ENOENT' });
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('namespace prefixing preserves literal tags inside CDATA, comments and attributes',()=>{
    const {prefixXmlFragment}=require('../dist/modules/metadata/fragments/shadowXml');
    assert.equal(prefixXmlFragment('<var name="v" marker="a > b"><labl><![CDATA[<var>literal</var>]]><!-- <var/> --></labl><?test <var/>?></var>','ddi:'),
        '<ddi:var name="v" marker="a > b"><ddi:labl><![CDATA[<var>literal</var>]]><!-- <var/> --></ddi:labl><?test <var/>?></ddi:var>');
});
