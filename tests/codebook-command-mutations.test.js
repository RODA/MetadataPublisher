#!/usr/bin/env node

const assert = require('node:assert/strict');

const {
    applyCodebookCommandJs,
    applyCommandToVarXmlJs,
    applyVariableCategoriesPatchToVarXmlJs,
    applyVariableMetaPatchToVarXmlJs,
    deriveVarSignalsFromVarXmlJs,
} = require('../dist/modules/metadata/mutations/codebookMutations');

const tests = [];

const test = (name, fn) => {
    tests.push({ name, fn });
};

test('applies global codebook tree commands without R', () => {
    const root = {
        name: 'codeBook',
        children: [{
            name: 'stdyDscr',
            children: [{ name: 'citation' }],
        }, {
            name: 'dataDscr',
            children: [
                { name: 'var', attributes: { name: 'v1' } },
                { name: 'var', attributes: { name: 'v2' } },
            ],
        }],
    };

    assert.deepEqual(applyCodebookCommandJs(root, {
        op: 'makePath',
        xpath: 'codeBook/stdyDscr/citation/titlStmt',
    }), { ok: true });

    assert.deepEqual(applyCodebookCommandJs(root, {
        op: 'addChildren',
        xpath: 'codeBook/stdyDscr/citation/titlStmt',
        with: { name: 'titl', value: 'Original title' },
    }), { ok: true });

    assert.deepEqual(applyCodebookCommandJs(root, {
        op: 'changeContent',
        xpath: 'codeBook/stdyDscr/citation/titlStmt/titl',
        value: 'European Social Survey',
    }), { ok: true });

    assert.deepEqual(applyCodebookCommandJs(root, {
        op: 'addAttributes',
        xpath: 'codeBook/stdyDscr/citation/titlStmt/titl',
        attrs: { 'xml:lang': 'en' },
    }), { ok: true });

    assert.deepEqual(applyCodebookCommandJs(root, {
        op: 'moveChild',
        xpath: 'codeBook/dataDscr/var[2]',
        to: 1,
    }), { ok: true });

    const titl = root.children[0].children[0].children[0].children[0];
    assert.equal(titl.value, 'European Social Survey');
    assert.equal(titl.attributes['xml:lang'], 'en');
    assert.equal(root.children[1].children[0].attributes.name, 'v2');
});

test('rejects invalid global mutation commands', () => {
    const root = { name: 'codeBook' };

    const invalidJson = applyCodebookCommandJs(root, '{invalid');
    assert.equal(invalidJson.ok, false);
    assert.equal(invalidJson.error, 'invalid-command-json');

    const missingTarget = applyCodebookCommandJs(root, {
        op: 'changeContent',
        xpath: 'codeBook/stdyDscr',
        value: 'ignored',
    });
    assert.equal(missingTarget.ok, false);
});

test('applies variable XML document commands without R', () => {
    const xml = [
        '<var ID="V1" name="age">',
        '  <labl>Age</labl>',
        '  <catgry>',
        '    <catValu>1</catValu>',
        '    <labl>Young</labl>',
        '  </catgry>',
        '</var>',
    ].join('\n');

    const labelled = applyCommandToVarXmlJs(xml, {
        op: 'changeContent',
        xpath: 'var/labl',
        value: 'Age in years',
    });

    assert.equal(labelled.ok, true);
    assert.match(labelled.xml, /<labl>Age in years<\/labl>/);

    const withDecimals = applyCommandToVarXmlJs(labelled.xml, {
        op: 'addAttributes',
        xpath: 'var',
        attrs: { dcml: '2' },
    });

    assert.equal(withDecimals.ok, true);
    assert.match(withDecimals.xml, /<var ID="V1" name="age" dcml="2">/);
});

test('applies variable metadata patches and keeps DDI precision metadata', () => {
    const xml = '<var name="income"><labl>Income</labl><varFormat type="numeric">F8</varFormat></var>';

    const patched = applyVariableMetaPatchToVarXmlJs(xml, {
        label: 'Household income',
        measure: 'ratio',
        type: 'numeric',
        width: 10,
        decimals: 2,
    });

    assert.equal(patched.ok, true);
    assert.match(patched.xml, /name="income" nature="ratio" dcml="2"/);
    assert.match(patched.xml, /<labl>Household income<\/labl>/);
    assert.match(patched.xml, /<varFormat type="numeric">F10\.2<\/varFormat>/);

    const signal = deriveVarSignalsFromVarXmlJs(patched.xml);
    assert.equal(signal.label, 'Household income');
    assert.equal(signal.width, 10);
    assert.equal(signal.decimals, 2);
});

test('applies variable category patches and derives missing-value signals', () => {
    const xml = '<var name="vote"><labl>Vote</labl></var>';

    const patched = applyVariableCategoriesPatchToVarXmlJs(xml, {
        values: ['1', '2'],
        labels: ['Yes', 'No'],
        missing_values: ['9'],
        missing_range: { min: 97, max: 99 },
    });

    assert.equal(patched.ok, true);

    const signal = deriveVarSignalsFromVarXmlJs(patched.xml);
    assert.deepEqual(signal.categories, [
        { value: '1', label: 'Yes', missing: false },
        { value: '2', label: 'No', missing: false },
        { value: '9', label: '', missing: true },
    ]);
    assert.deepEqual(signal.missing_values, ['9']);
    assert.deepEqual(signal.missing_range, { min: '97', max: '99' });
});

let failed = 0;

for (const entry of tests) {
    try {
        entry.fn();
        console.log(`ok - ${entry.name}`);
    } catch (error) {
        failed += 1;
        console.error(`not ok - ${entry.name}`);
        console.error(error);
    }
}

if (failed > 0) {
    process.exitCode = 1;
} else {
    console.log(`passed ${tests.length} mutation tests`);
}
