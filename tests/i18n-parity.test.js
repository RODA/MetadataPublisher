/** Compares native dictionary loading and bundled-browser translation outcomes. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { i18n: native } = require('../dist/i18n');
const { i18n: browser, setBrowserLocale } = require('../dist/renderer/main/browserI18n');
const { createTranslator, interpolateTranslation } = require('../dist/i18n/translator');

test('native and browser translations agree for every shipped dictionary key', () => {
    assert.deepEqual(native.availableLocales(), browser.availableLocales());
    const english = require('../src/i18n/locales/en.json');
    for (const locale of native.availableLocales()) {
        const dictionary = require(`../src/i18n/locales/${locale}.json`);
        native.setLocale(locale);
        browser.setLocale(locale);
        for (const key of new Set([...Object.keys(english), ...Object.keys(dictionary)])) {
            const expected = dictionary[key] ?? english[key] ?? key;
            assert.equal(native.t(key), expected, `${locale}: native ${key}`);
            assert.equal(browser.t(key), expected, `${locale}: browser ${key}`);
        }
    }
});

test('regional and unknown locale switches use the same fallback rather than the previous language', () => {
    for (const i18n of [native, browser]) {
        i18n.setLocale('fr');
        i18n.setLocale(' RO_ro ');
        assert.equal(i18n.getLocale(), 'ro-ro');
        assert.equal(i18n.t('pdf.contents'), 'Cuprins');
        i18n.setLocale('zz-ZZ');
        assert.equal(i18n.t('pdf.contents'), 'Contents');
        assert.equal(i18n.t('untranslated.key'), 'untranslated.key');
        assert.equal(i18n.t('toString'), 'toString');
    }
});

test('explicit translation language does not change the interface language', () => {
    for (const i18n of [native, browser]) {
        i18n.setLocale('en');
        assert.equal(i18n.tForLocale('pdf.contents', 'ro-RO'), 'Cuprins');
        assert.equal(i18n.t('pdf.contents'), 'Contents');
        assert.equal(i18n.getLocale(), 'en');
    }
});

test('both adapters preserve literal dollars, braces, and Unicode in inserted values', () => {
    const value = '$& $$ $` $\' {other} România';
    const expected = `The app package is missing required data processing components: ${value}.`;
    for (const i18n of [native, browser]) {
        assert.equal(i18n.tForLocale('messages.native.missing', 'en', { packages: value, other: 'changed' }), expected);
    }
});

test('shared fallback and interpolation handle exact names, empty translations, and invalid dictionary entries', () => {
    const dictionaries = {
        'ro-ro': { regional: 'regional', empty: '', invalid: 42 },
        ro: { regional: 'base', base: 'română', invalid: 'valid base' },
        en: { fallback: 'English', empty: 'not empty' },
    };
    const i18n = createTranslator({
        loadDictionary: locale => dictionaries[locale] || {},
        availableLocales: () => Object.keys(dictionaries),
    });
    i18n.init('ro-RO');
    assert.equal(i18n.t('regional'), 'regional');
    assert.equal(i18n.t('base'), 'română');
    assert.equal(i18n.t('fallback'), 'English');
    assert.equal(i18n.t('empty'), '');
    assert.equal(i18n.t('invalid'), 'valid base');
    assert.equal(interpolateTranslation('{user.name} {userXname} {other}', {
        'user.name': '$& {other}', other: 'literal',
    }), '$& {other} {userXname} literal');
});

test('native dictionary cache is scoped to the resolved source directory', async t => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-i18n-sources-'));
    t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
    t.after(() => native.init('en', path.resolve(__dirname, '../dist')));
    const first = path.join(root, 'first');
    const second = path.join(root, 'second');
    for (const [directory, value] of [[first, 'first source'], [second, 'second source']]) {
        await fs.promises.mkdir(path.join(directory, 'locales'), { recursive: true });
        await fs.promises.writeFile(path.join(directory, 'locales/en.json'), JSON.stringify({ source: value }));
    }
    assert.equal(native.tForLocale('source', 'en', undefined, first), 'first source');
    assert.equal(native.tForLocale('source', 'en', undefined, second), 'second source');
    assert.equal(native.tForLocale('source', 'en', undefined, first), 'first source');
    native.init('en', first);
    assert.equal(native.t('source'), 'first source');
    assert.equal(native.t('source', undefined, second), 'second source');
    assert.equal(native.t('source'), 'first source');
    native.init('en', second);
    assert.equal(native.t('source'), 'second source');
});

test('browser host events update local locale without echoing a language-change request', t => {
    const originalWindow = global.window;
    t.after(() => {
        if (originalWindow === undefined) delete global.window;
        else global.window = originalWindow;
    });
    const sent = [];
    global.window = { i18n: { getLocale: () => 'en', setLocale: locale => sent.push(locale) } };
    setBrowserLocale('RO_ro');
    assert.equal(browser.t('pdf.contents'), 'Cuprins');
    assert.deepEqual(sent, []);
    browser.setLocale('EN_gb');
    assert.deepEqual(sent, ['en-gb']);
    assert.equal(browser.t('pdf.contents'), 'Contents');
});
