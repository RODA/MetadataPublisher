/** Exercises the real Typst compiler used by native codebook PDF export. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    compileTypstPdf,
} = require('../dist/modules/metadata/pdf/typstPdfCompiler');

test('Typst compiles a virtual codebook model into tagged PDF bytes', () => {
    const source = [
        '#let codebook = json("codebook.json")',
        '#set document(title: codebook.title)',
        '#set page(paper: "a4", margin: 24mm)',
        '#set text(size: 10pt)',
        '= #codebook.title',
        'Variables: #codebook.variables.len()',
    ].join('\n');
    const pdf = compileTypstPdf(source, {
        virtualFiles: {
            'codebook.json': JSON.stringify({
                title: 'Typst smoke codebook',
                variables: [{ name: 'age' }, { name: 'income' }],
            }),
        },
        creationTimestamp: 0,
    });

    assert.equal(pdf instanceof Uint8Array, true);
    assert.equal(Buffer.from(pdf.subarray(0, 8)).toString('ascii'), '%PDF-1.7');
    assert.ok(pdf.byteLength > 1_000);
});

test('Typst compilation failures preserve the useful diagnostic', () => {
    assert.throws(
        () => compileTypstPdf('#unknown-codebook-function()'),
        /Typst PDF compilation failed: .*unknown variable/i
    );
});

test('Typst virtual files cannot escape their compilation workspace', () => {
    assert.throws(
        () => compileTypstPdf('Hello', {
            virtualFiles: { '../outside.json': '{}' },
        }),
        /must stay inside the workspace/
    );
});
