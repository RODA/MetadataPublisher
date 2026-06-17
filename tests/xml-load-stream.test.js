const assert = require('node:assert/strict');
const test = require('node:test');

const {
    parseCodebookXmlJsFromStream,
    parseCodebookXmlJsFromText,
    readTextFromStream,
} = require('../dist/modules/metadata/io/xmlLoad');

test('readTextFromStream decodes chunked UTF-8 input', async () => {
    const encoder = new TextEncoder();
    const euroBytes = encoder.encode('€');
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(encoder.encode('<codeBook>'));
            controller.enqueue(euroBytes.slice(0, 1));
            controller.enqueue(euroBytes.slice(1));
            controller.enqueue(encoder.encode('</codeBook>'));
            controller.close();
        },
    });

    assert.equal(await readTextFromStream(stream), '<codeBook>€</codeBook>');
});

test('parseCodebookXmlJsFromStream matches text parsing and strips heavy sections', async () => {
    const xml = [
        '<codeBook>',
        '<stdyDscr><citation><titlStmt><titl>Study</titl></titlStmt></citation></stdyDscr>',
        '<dataDscr><var ID="v1" name="age"><labl>Age</labl></var></dataDscr>',
        '<notes ID="rawdata" subject="Serialized gzip">QUJD</notes>',
        '</codeBook>',
    ].join('');
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode(xml.slice(0, 42)));
            controller.enqueue(new TextEncoder().encode(xml.slice(42)));
            controller.close();
        },
    });

    const fromText = await parseCodebookXmlJsFromText(xml);
    const fromStream = await parseCodebookXmlJsFromStream(stream);

    assert.deepEqual(fromStream, fromText);
    assert.equal(fromStream.embeddedB64, 'QUJD');
    assert.equal(fromStream.tree.name, 'codeBook');
    assert.equal(fromStream.tree.dataset_missing, false);
    assert.equal(
        JSON.stringify(fromStream.tree).includes('dataDscr'),
        false
    );
});
