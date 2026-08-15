#!/usr/bin/env node
/** Verifies language discovery, translated label editing, review state, and validation. */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cdb = require('../dist/modules/metadata/codebook');
const {
    collectLabelGroups,
    discoverDocumentLanguagesFromTree,
    validateLabelGroups,
} = require('../dist/modules/metadata/language/multilingualLabels');
const {
    applyVariableCategoriesPatchToVarXmlJs,
    applyVariableMetaPatchToVarXmlJs,
    deriveVarSignalsFromVarXmlJs,
} = require('../dist/modules/metadata/mutations/codebookMutations');
const { parseXmlToTree } = require('../dist/modules/metadata/mutations/codebookXmlTree');
const { validateCurrentCodebookLanguages } = require('../dist/modules/metadata/language/codebookLanguageValidation');
const { varFragFileName } = require('../dist/modules/metadata/fragments/varFragmentStore');

test('discovers document languages once in XML order', () => {
    const tree = {
        name: 'codeBook',
        attributes: { 'xml:lang': 'ro' },
        children: [{
            name: 'stdyDscr',
            children: [{ name: 'labl', attributes: { 'xml:lang': 'en' }, value: 'Study' }],
        }, {
            name: 'otherMat',
            children: [{ name: 'labl', attributes: { 'xml:lang': 'RO' }, value: 'Studiu' }],
        }],
    };
    assert.deepEqual(discoverDocumentLanguagesFromTree(tree), ['ro', 'en']);
});

test('reads and patches variable and category labels in the selected language', () => {
    const xml = [
        '<var name="vote">',
        '<labl xml:lang="ro">Vot</labl>',
        '<labl xml:lang="en">Vote</labl>',
        '<catgry><catValu>1</catValu><labl xml:lang="ro">Da</labl><labl xml:lang="en">Yes</labl></catgry>',
        '</var>',
    ].join('');

    const meta = applyVariableMetaPatchToVarXmlJs(xml, { label: 'Ballot' }, { language: 'en' });
    assert.equal(meta.ok, true);
    assert.equal(deriveVarSignalsFromVarXmlJs(meta.xml, 'ro').label, 'Vot');
    assert.equal(deriveVarSignalsFromVarXmlJs(meta.xml, 'en').label, 'Ballot');

    const categories = applyVariableCategoriesPatchToVarXmlJs(meta.xml, {
        values: ['1'],
        labels: ['Aye'],
        missing_values: [],
        missing_range: null,
    }, { language: 'en' });
    assert.equal(categories.ok, true);
    assert.equal(deriveVarSignalsFromVarXmlJs(categories.xml, 'ro').categories[0].label, 'Da');
    assert.equal(deriveVarSignalsFromVarXmlJs(categories.xml, 'en').categories[0].label, 'Aye');
});

test('validates exact multilingual label coverage and order', () => {
    const valid = parseXmlToTree('<var><labl xml:lang="ro">Vârstă</labl><labl xml:lang="en">Age</labl></var>');
    assert.deepEqual(validateLabelGroups(collectLabelGroups(valid, 'variable:age'), ['ro', 'en']), []);

    const invalid = parseXmlToTree('<var><labl>Vârstă</labl><labl xml:lang="ro">Vârsta</labl><labl xml:lang="ro"></labl></var>');
    const issues = validateLabelGroups(collectLabelGroups(invalid, 'variable:age'), ['ro', 'en']);
    assert.equal(issues.some((issue) => issue.code === 'untagged-label'), true);
    assert.equal(issues.some((issue) => issue.code === 'duplicate-language'), true);
    assert.equal(issues.some((issue) => issue.code === 'missing-language'), true);
    assert.equal(issues.some((issue) => issue.code === 'empty-label'), true);
});

test('keeps a changed translation pending until every language is edited or confirmed', () => {
    cdb.codebookStore.reset();
    cdb.setDocumentLanguages(['ro', 'en']);
    const before = parseXmlToTree('<var><labl xml:lang="ro">Vârstă</labl><labl xml:lang="en">Age</labl></var>');
    const after = parseXmlToTree('<var><labl xml:lang="ro">Vârsta</labl><labl xml:lang="en">Age</labl></var>');
    cdb.recordLabelTranslationChanges('variable:age', before, after);
    assert.equal(cdb.getDocumentLanguageState().pendingReviewCount, 1);
    assert.equal(cdb.getDocumentLanguageState().selectedPendingReviewCount, 0);

    assert.equal(cdb.setSelectedDocumentLanguage('en'), true);
    assert.equal(cdb.getDocumentLanguageState().selectedPendingReviewCount, 1);
    assert.equal(cdb.confirmSelectedDocumentLanguageReviews(), true);
    assert.equal(cdb.getDocumentLanguageState().pendingReviewCount, 0);
    cdb.codebookStore.reset();
});

test('save validation reads hydrated variable fragments, not only the lightweight codebook tree', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-language-validation-'));
    try {
        cdb.codebookStore.reset();
        cdb.setLoadedCodebook({ name: 'codeBook', children: [] });
        cdb.setDocumentLanguages(['ro', 'en']);
        cdb.setVarFragmentStoreDir(directory);
        cdb.setVarFragmentOrder(['age']);
        fs.writeFileSync(
            path.join(directory, varFragFileName('age')),
            '<var name="age"><labl xml:lang="ro">Vârstă</labl></var>',
        );

        const result = await validateCurrentCodebookLanguages();
        assert.equal(result.ok, false);
        assert.equal(result.issues.some((issue) => issue.code === 'missing-language' && issue.language === 'en'), true);
    } finally {
        cdb.codebookStore.reset();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
