/** Verifies streaming extraction and decoding of XML-embedded datasets. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    upsertEmbeddedDatasetNoteInXml,
} = require('../dist/modules/metadata/io/embeddedDatasetXml');

test('embedded dataset upsert expands self-closing fileDscr', () => {
    const xml = [
        '<codeBook>',
        '  <fileDscr ID="f1"/>',
        '</codeBook>',
    ].join('\n');

    const result = upsertEmbeddedDatasetNoteInXml(xml, ' QU JD ');

    assert.match(result, /<fileDscr ID="f1">/);
    assert.match(result, /<notes ID="rawdata" subject="R dataset, serialized gzip" level="file">/);
    assert.match(result, /QUJD/);
    assert.match(result, /<\/fileDscr>/);
    assert.doesNotMatch(result, /<fileDscr ID="f1"\/>/);
});

test('embedded dataset upsert preserves namespace on self-closing fileDscr', () => {
    const xml = [
        '<ddi:codeBook xmlns:ddi="ddi:test">',
        '  <ddi:fileDscr/>',
        '</ddi:codeBook>',
    ].join('\n');

    const result = upsertEmbeddedDatasetNoteInXml(xml, 'AQID');

    assert.match(result, /<ddi:fileDscr>/);
    assert.match(result, /<ddi:notes ID="rawdata" subject="R dataset, serialized gzip" level="file">/);
    assert.match(result, /AQID/);
    assert.match(result, /<\/ddi:fileDscr>/);
    assert.doesNotMatch(result, /<ddi:fileDscr\/>/);
});
