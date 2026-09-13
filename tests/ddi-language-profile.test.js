const assert = require('node:assert/strict');
const test = require('node:test');

const {
    DDI_LANGUAGE_PROFILE_VERSION,
    classifyDdiLanguageEvidence,
} = require('../dist/modules/metadata/language/ddiLanguageProfile');
const { parseCodebookXmlJsFromText } = require('../dist/modules/metadata/io/xmlLoad');
const {
    classifyDdiLanguageProfileFromTree,
} = require('../dist/modules/metadata/language/ddiLanguageEvidenceFromTree');

const profileFromXml = async (body, rootAttributes = '') => {
    const parsed = await parseCodebookXmlJsFromText(
        `<codeBook version="2.6" ${rootAttributes}>${body}</codeBook>`,
    );
    assert.ok(parsed.languageProfile);
    assert.equal(parsed.languageProfile.profileVersion, DDI_LANGUAGE_PROFILE_VERSION);
    return parsed.languageProfile;
};

test('root language produces a monolingual profile', async () => {
    const profile = await profileFromXml(
        '<stdyDscr><citation><titlStmt><titl>Example study</titl></titlStmt></citation></stdyDscr>',
        'xml:lang="en"',
    );
    assert.equal(profile.classification, 'monolingual');
    assert.deepEqual(profile.selectableDocumentLanguages, ['en']);
});

test('rootless XML with one repeated explicit language remains monolingual', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt><titl xml:lang="en">Example study</titl></titlStmt></citation></stdyDscr>',
        '<dataDscr><var ID="V1" name="v1"><labl xml:lang="en">Variable one</labl></var></dataDscr>',
    ].join(''));
    assert.equal(profile.declaredRootLanguage, null);
    assert.equal(profile.classification, 'monolingual');
    assert.deepEqual(profile.observedLanguages.map((item) => item.code), ['en']);
});

test('isolated original-language category labels are localized fragments', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt><titl>ESS study</titl></titlStmt></citation></stdyDscr>',
        '<dataDscr><var ID="party" name="party"><labl>Party voted for</labl>',
        '<catgry><catValu>101</catValu><labl xml:lang="fr">Parti socialiste</labl></catgry>',
        '</var></dataDscr>',
    ].join(''), 'xml:lang="en"');
    assert.equal(profile.classification, 'monolingual-with-localized-fragments');
    assert.deepEqual(profile.observedLanguages.map((item) => item.code).sort(), ['en', 'fr']);
    assert.deepEqual(profile.selectableDocumentLanguages, ['en']);
    assert.deepEqual(profile.localizedFragmentLanguages, ['fr']);
});

test('complete parallel Romanian and English evidence is selectable', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt>',
        '<titl xml:lang="ro">Studiu</titl><titl xml:lang="en">Study</titl>',
        '</titlStmt></citation></stdyDscr>',
        '<dataDscr><var ID="V1" name="v1">',
        '<labl xml:lang="ro">Vârstă</labl><labl xml:lang="en">Age</labl>',
        '</var></dataDscr>',
    ].join(''));
    assert.equal(profile.classification, 'multilingual');
    assert.deepEqual(profile.selectableDocumentLanguages, ['ro', 'en']);
});

test('DDI 2.6 translation provenance identifies the source language independent of XML order', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt>',
        '<titl xml:lang="en" isTranslated="true" translationSourceLanguage="ro" translationDate="2026-09-12">Study</titl>',
        '<titl xml:lang="ro" isTranslated="false">Studiu</titl>',
        '</titlStmt></citation></stdyDscr>',
    ].join(''));
    assert.equal(profile.classification, 'multilingual');
    assert.equal(profile.primaryLanguage.code, 'ro');
    assert.equal(profile.primaryLanguage.confidence, 'high');
    assert.deepEqual(profile.translationProvenance, {
        explicitTranslatedValues: 1,
        translatedLanguages: ['en'],
        sourceLanguages: ['ro'],
        datedValues: 1,
    });
});

test('invalid DDI translation source language invalidates the profile', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt>',
        '<titl xml:lang="ro">Studiu</titl>',
        '<titl xml:lang="en" isTranslated="true" translationSourceLanguage="not_a_language">Study</titl>',
        '</titlStmt></citation></stdyDscr>',
    ].join(''));
    assert.equal(profile.classification, 'language-invalid');
    assert.ok(profile.issues.some((issue) => (
        issue.code === 'invalid-language-tag' && issue.language === 'not_a_language'
    )));
});

test('tree classification reads DDI 2.6 translation provenance', () => {
    const profile = classifyDdiLanguageProfileFromTree({
        name: 'codeBook',
        children: [{
            name: 'stdyDscr',
            children: [{
                name: 'titl',
                value: 'Study',
                attributes: {
                    'xml:lang': 'en',
                    isTranslated: 'true',
                    translationSourceLanguage: 'ro',
                },
            }, {
                name: 'titl',
                value: 'Studiu',
                attributes: { 'xml:lang': 'ro' },
            }],
        }],
    });
    assert.equal(profile.primaryLanguage.code, 'ro');
    assert.deepEqual(profile.translationProvenance.translatedLanguages, ['en']);
    assert.deepEqual(profile.translationProvenance.sourceLanguages, ['ro']);
});

test('the shipped DDIwR 0.21 schema exposes DDI 2.6 translation attributes', () => {
    const elements = require('../src/library/renderer/tree/json/elements.json');
    for (const element of ['labl', 'titl', 'abstract', 'txt', 'concept']) {
        assert.equal(elements[element].attributes.isTranslated.type, 'boolean');
        assert.equal(elements[element].attributes.isTranslated.default, 'false');
        assert.equal(elements[element].attributes.isTranslatable.default, 'true');
        assert.equal(elements[element].attributes.translationSourceLanguage.type, 'string');
        assert.equal(elements[element].attributes.translationDate.type, 'date');
    }
});

test('DDI parallel titles pair parTitl with titl across languages', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt>',
        '<titl xml:lang="ro">Studiu</titl><parTitl xml:lang="en">Study</parTitl>',
        '</titlStmt></citation></stdyDscr>',
        '<dataDscr><var ID="V1" name="v1">',
        '<labl xml:lang="ro">Vârstă</labl><labl xml:lang="en">Age</labl>',
        '</var></dataDscr>',
    ].join(''));
    assert.equal(profile.classification, 'multilingual');
    assert.deepEqual(profile.selectableDocumentLanguages, ['ro', 'en']);
});

test('an incomplete second edition is preserved but not selectable', async () => {
    const profile = await profileFromXml([
        '<stdyDscr><citation><titlStmt>',
        '<titl xml:lang="ro">Studiu</titl><titl xml:lang="en">Study</titl>',
        '</titlStmt></citation></stdyDscr>',
        '<dataDscr><var ID="V1" name="v1"><labl xml:lang="ro">Vârstă</labl></var></dataDscr>',
    ].join(''));
    assert.equal(profile.classification, 'partially-multilingual');
    assert.deepEqual(profile.selectableDocumentLanguages, ['ro']);
    assert.deepEqual(profile.partialDocumentLanguages, ['en']);
});

test('duplicate language members invalidate one translation group', () => {
    const common = {
        groupKey: 'variable:V1:labl',
        path: 'codeBook/dataDscr/var/labl',
        scope: 'variable',
        language: 'en',
        policy: 'translate',
        explicitLanguage: true,
    };
    const profile = classifyDdiLanguageEvidence([
        { ...common, text: 'Age' },
        { ...common, text: 'Age in years' },
    ], { primaryLanguage: 'en' });
    assert.equal(profile.classification, 'language-invalid');
    assert.equal(profile.publicationEligible, false);
    assert.ok(profile.issues.some((issue) => issue.code === 'duplicate-language'));
});
