/** Verifies reusable and invalidation-safe multilingual variable projections. */

const assert = require('node:assert/strict');
const cdb = require('../dist/modules/metadata/codebook');
const test = require('node:test');

const {
    clearVariableLanguageProjections,
    getCachedVariableLanguageProjection,
    observeVariableXmlFragment,
    primeVariableLanguageProjections,
    projectVariableLanguage,
    variableLanguageProjectionCacheSize,
} = require('../dist/modules/metadata/fragments/variableLanguageProjectionCache');

const bilingualVariable = (romanian, english) => [
    '<var name="v1">',
    `<labl xml:lang="ro">${romanian}</labl>`,
    `<labl xml:lang="en">${english}</labl>`,
    '<catgry><catValu>1</catValu><labl xml:lang="ro">Da</labl><labl xml:lang="en">Yes</labl></catgry>',
    '</var>',
].join('');

test('replacing an XML index invalidates projections of the previous file', t => {
    t.after(() => cdb.setVarXmlIndex(null));
    const index = filePath => ({ filePath, vars: new Map(), stop() {}, ready: true, xmlns: '' });
    cdb.setVarXmlIndex(index('/first.xml'));
    projectVariableLanguage('v1', bilingualVariable('Vechi', 'Old'), 'ro');
    assert.equal(getCachedVariableLanguageProjection('v1', 'ro').label, 'Vechi');
    cdb.setVarXmlIndex(index('/second.xml'));
    assert.equal(getCachedVariableLanguageProjection('v1', 'ro'), undefined);
    assert.equal(projectVariableLanguage('v1', bilingualVariable('Nou', 'New'), 'ro').label, 'Nou');
});

test('language projections are primed once per fragment and language', () => {
    clearVariableLanguageProjections();
    const xml = bilingualVariable('Vot', 'Ballot');

    primeVariableLanguageProjections('v1', xml, ['ro', 'en']);

    assert.equal(variableLanguageProjectionCacheSize(), 1);
    assert.equal(getCachedVariableLanguageProjection('v1', 'ro').label, 'Vot');
    assert.equal(getCachedVariableLanguageProjection('v1', 'en').label, 'Ballot');
    assert.equal(getCachedVariableLanguageProjection('v1', 'en').categories[0].label, 'Yes');
    assert.equal(
        projectVariableLanguage('v1', xml, 'en'),
        getCachedVariableLanguageProjection('v1', 'en'),
    );
});

test('observing changed XML invalidates every cached language for that variable', () => {
    clearVariableLanguageProjections();
    const before = bilingualVariable('Vot', 'Ballot');
    const after = bilingualVariable('Opțiune', 'Choice');
    primeVariableLanguageProjections('v1', before, ['ro', 'en']);

    observeVariableXmlFragment('v1', after);

    assert.equal(getCachedVariableLanguageProjection('v1', 'ro'), undefined);
    assert.equal(getCachedVariableLanguageProjection('v1', 'en'), undefined);
    assert.equal(projectVariableLanguage('v1', after, 'en').label, 'Choice');
});
