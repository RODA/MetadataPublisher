/** Verifies incremental XML parsing from Node and web streams. */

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

test('incremental parser handles every XML token across one-character chunks', async () => {
    const xml = [
        '<?xml version="1.0"?>',
        '<ddi:codeBook xmlns:ddi="ddi:test">',
        '<ddi:stdyDscr><ddi:citation><ddi:titlStmt>',
        '<ddi:titl lang="en">A &amp; B <![CDATA[<study>]]></ddi:titl>',
        '</ddi:titlStmt></ddi:citation></ddi:stdyDscr>',
        '<ddi:dataDscr><ddi:var name="ignored"><ddi:labl>Ignored</ddi:labl></ddi:var></ddi:dataDscr>',
        '<ddi:fileDscr><ddi:notes ID="rawdata" subject="R dataset, serialized gzip">',
        'QU\nJD\r\nRA==',
        '</ddi:notes></ddi:fileDscr>',
        '</ddi:codeBook>',
    ].join('');
    const bytes = new TextEncoder().encode(xml);
    const stream = new ReadableStream({
        start(controller) {
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
            controller.close();
        },
    });

    const parsed = await parseCodebookXmlJsFromStream(stream);

    assert.equal(parsed.embeddedB64, 'QUJDRA==');
    assert.equal(parsed.tree.name, 'codeBook');
    assert.equal(JSON.stringify(parsed.tree).includes('dataDscr'), false);
    assert.equal(JSON.stringify(parsed.tree).includes('A & B <study>'), true);
});

test('incremental parser skips a large dataDscr without retaining variable nodes', async () => {
    const variables = Array.from({ length: 10000 }, (_value, index) => {
        return `<var name="v${index}"><labl>Variable ${index}</labl></var>`;
    }).join('');
    const xml = `<codeBook><stdyDscr><citation/></stdyDscr><dataDscr>${variables}</dataDscr></codeBook>`;
    let offset = 0;
    const stream = new ReadableStream({
        pull(controller) {
            if (offset >= xml.length) {
                controller.close();
                return;
            }
            controller.enqueue(xml.slice(offset, offset + 257));
            offset += 257;
        },
    });

    const parsed = await parseCodebookXmlJsFromStream(stream);

    assert.equal(parsed.tree.name, 'codeBook');
    assert.equal(parsed.tree.children.length, 1);
    assert.equal(parsed.tree.children[0].name, 'stdyDscr');
});

test('incremental parser discovers xml:lang values inside skipped dataDscr content', async () => {
    const xml = [
        '<codeBook xml:lang="ro">',
        '<stdyDscr><labl xml:lang="ro">Studiu</labl></stdyDscr>',
        '<dataDscr><var name="age"><labl xml:lang="en">Age</labl></var></dataDscr>',
        '</codeBook>',
    ].join('');
    const parsed = await parseCodebookXmlJsFromText(xml);
    assert.deepEqual(parsed.languages, ['ro', 'en']);
    assert.equal(JSON.stringify(parsed.tree).includes('dataDscr'), false);
});

test('text and one-byte stream parsers reject malformed roots, tags and attributes, including skipped sections', async () => {
    const invalid = [
        '<codeBook><labl>&broken;</labl></codeBook>', '<codeBook><labl>&amp</labl></codeBook>', '<codeBook><labl>&#0;</labl></codeBook>', '<codeBook><labl>&#xD800;</labl></codeBook>', '<codeBook><labl>&#x110000;</labl></codeBook>', '<codeBook><labl>]]></labl></codeBook>', '<codeBook a="1"b="2"/>', '<other/>', '<other><codeBook/></other>', '<codeBook><stdyDscr>',
        '<codeBook><stdyDscr></other></codeBook>', '<codeBook/></codeBook>',
        '<codeBook/><codeBook/>', 'before<codeBook/>', '<codeBook/>after',
        '<codeBook><dataDscr><var></dataDscr></var></codeBook>',
        '<codeBook><notes ID="rawdata" subject="serialized gzip">AA</other></codeBook>',
        '<codeBook><labl bad=value/></codeBook>', '<codeBook ID="a" ID="b"/>',
        '<codeBook><ddi:labl></labl></codeBook>', '<codeBook><labl x="<"/></codeBook>',
    ];
    for (const xml of invalid) {
        assert.equal((await parseCodebookXmlJsFromText(xml)).tree,null,xml);
        const bytes=new TextEncoder().encode(xml);
        const stream=new ReadableStream({start(controller){
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
            controller.close();
        }});
        assert.equal((await parseCodebookXmlJsFromStream(stream)).tree,null,xml);
    }
    for (const xml of ['<codeBook/>','<?xml version="1.0"?><ddi:codeBook xmlns:ddi="urn:ddi"><ddi:dataDscr><ddi:var/></ddi:dataDscr></ddi:codeBook>']) {
        assert.equal((await parseCodebookXmlJsFromText(xml)).tree.name,'codeBook');
    }
});

test('CDATA and numeric references retain literal entity text and supplementary Unicode',async()=>{
    const parsed=await parseCodebookXmlJsFromText('<codeBook><labl><![CDATA[&amp; &unknown;]]>&#x1f600;</labl></codeBook>');
    assert.equal(parsed.tree.children[0].value,'&amp; &unknown;😀');
});

test('embedded bytes reach the consumer before the closing note arrives', async () => {
    let controller;
    const stream = new ReadableStream({ start(source) { controller = source; } });
    controller.enqueue('<codeBook><fileDscr><notes ID="rawdata" subject="serialized gzip">');
    controller.enqueue('QUJD');
    const parsed = await parseCodebookXmlJsFromStream(stream, { onEmbeddedBase64Chunk(chunk) {
        assert.equal(chunk, 'QUJD');
        controller.enqueue('</notes></fileDscr></codeBook>');
        controller.close();
    } });
    assert.equal(parsed.tree.children[0].hasEmbeddedDataset, true);
});
