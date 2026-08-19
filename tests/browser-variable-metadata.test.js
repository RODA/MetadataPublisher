#!/usr/bin/env node
/** Verifies browser-safe variable indexing and localized statistics labels. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { startVarXmlIndex } = require('../dist/modules/metadata/fragments/varXmlIndex');
const { readFragment } = require('../dist/modules/metadata/fragments/varFragmentStore');
const { overlayStatsCategoryLabels } = require('../dist/library/renderer/statsLanguage');

test('variable XML indexing and fragment reads do not require global Buffer', async (t) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-browser-index-'));
    const filePath = path.join(dir, 'study.xml');
    const xml = '<codeBook><dataDscr><var name="V3"><labl xml:lang="ro">Tip localitate</labl><labl xml:lang="en">Type of locality</labl></var></dataDscr></codeBook>';
    await fs.promises.writeFile(filePath, xml, 'utf8');
    t.after(async () => fs.promises.rm(dir, { recursive: true, force: true }));

    const originalBuffer = globalThis.Buffer;
    globalThis.Buffer = undefined;
    try {
        const index = startVarXmlIndex(filePath);
        for (let attempt = 0; attempt < 100 && !index.ready; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(index.error, undefined);
        const entry = index.vars.get('V3');
        assert.ok(entry);
        assert.equal(await readFragment(filePath, entry.start, entry.end), '<var name="V3"><labl xml:lang="ro">Tip localitate</labl><labl xml:lang="en">Type of locality</labl></var>');
    } finally {
        globalThis.Buffer = originalBuffer;
    }
});

test('selected-language category labels replace backend frequency labels by value', () => {
    const stats = {
        unweightedTable: {
            output: null,
            outputNoLabels: null,
            values: ['1', '2'],
            names: ['Oras mare', 'Oras mijlociu'],
            fre: ['10', '20'], rel: ['0.333', '0.667'], per: ['33.3', '66.7'], vld: ['33.3', '66.7'], cpd: ['33.3', '100'],
        },
        weightedTable: null,
        unweightedSummary: null,
        weightedSummary: null,
    };
    const localized = overlayStatsCategoryLabels(stats, {
        values: ['1', '2'],
        labels: ['Large city', 'Medium-sized city'],
    });
    assert.deepEqual(localized.unweightedTable.names, ['Large city', 'Medium-sized city']);
    assert.deepEqual(localized.unweightedTable.fre, ['10', '20']);
});
