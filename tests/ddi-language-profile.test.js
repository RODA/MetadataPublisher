const assert = require('node:assert/strict');
const test = require('node:test');

const {
    DDI_LANGUAGE_PROFILE_VERSION,
    classifyDdiLanguageEvidence,
} = require('../dist/modules/metadata/language/ddiLanguageProfile');
const { parseCodebookXmlJsFromText } = require('../dist/modules/metadata/io/xmlLoad');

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
