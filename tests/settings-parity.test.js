/** Exercises the real adapters without touching personal settings. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createNativeSettingsStore } = require('../dist/modules/settings');
const { createBrowserSettingsStore } = require('../dist/renderer/main/browserSettings');

function stores(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-settings-parity-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'settings.json');
    const values = new Map();
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key),
    };
    return { file, values, storage, native: createNativeSettingsStore(file),
        browser: createBrowserSettingsStore(() => storage) };
}

test('settings adapters agree on JSON values, removal, arbitrary keys, and reopening', t => {
    const { file, values, storage, native, browser } = stores(t);
    for (const store of [native, browser]) {
        assert.equal(store.get('missing'), undefined);
        for (const [key, value] of Object.entries({ language: 'ro', zero: 0, no: false,
            nil: null, nested: { list: ['România', 2] }, constructor: 'own constructor' })) {
            store.set(key, value);
            assert.deepEqual(store.get(key), value);
        }
        store.set('__proto__', { own: true });
        assert.deepEqual(store.get('__proto__'), { own: true });
        store.set('zero', undefined);
        assert.equal(store.get('zero'), undefined);
        assert.equal(store.get('toString'), undefined);
    }
    assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(file, 'utf8')), 'zero'), false);
    assert.equal(values.has('mp-setting:zero'), false);
    assert.equal(createNativeSettingsStore(file).get('language'), 'ro');
    assert.equal(createBrowserSettingsStore(() => storage).get('language'), 'ro');
});

test('existing JSON file and per-key browser formats remain readable', t => {
    const { file, values, native, browser } = stores(t);
    fs.writeFileSync(file, '{"language":"fr","treeLabelMode":"title","other":42}');
    values.set('mp-setting:language', '"fr"');
    values.set('mp-setting:treeLabelMode', '"title"');
    for (const store of [native, browser]) {
        assert.equal(store.get('language'), 'fr');
        assert.equal(store.get('treeLabelMode'), 'title');
        store.set('language', 'ro');
    }
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).other, 42);
    assert.equal(values.get('mp-setting:treeLabelMode'), '"title"');
});

test('corrupt native roots recover and browser corrupt or unavailable reads are absent', t => {
    const { file, values, native, browser } = stores(t);
    for (const raw of ['null', '[]', '42', '"text"', '{broken']) {
        fs.writeFileSync(file, raw);
        assert.equal(native.get('language'), undefined);
        native.set('language', 'ro');
        assert.equal(createNativeSettingsStore(file).get('language'), 'ro');
    }
    values.set('mp-setting:language', '{broken');
    assert.equal(browser.get('language'), undefined);
    const blocked = createBrowserSettingsStore(() => { throw new Error('Storage blocked'); });
    assert.equal(blocked.get('language'), undefined);
    assert.throws(() => blocked.set('language', 'ro'), /Storage blocked/);
});

test('serialization and write failures propagate and retain the last saved preference', t => {
    const { file, storage, native, browser } = stores(t);
    const circular = {}; circular.self = circular;
    for (const store of [native, browser]) {
        store.set('language', 'en');
        for (const invalid of [circular, 1n]) {
            assert.throws(() => store.set('language', invalid));
            assert.equal(store.get('language'), 'en');
        }
    }
    const originalSet = storage.setItem;
    storage.setItem = () => { throw new Error('Quota exceeded'); };
    assert.throws(() => browser.set('language', 'ro'), /Quota exceeded/);
    assert.equal(browser.get('language'), 'en');
    storage.setItem = originalSet;
    storage.removeItem = () => { throw new Error('Storage blocked'); };
    assert.throws(() => browser.set('language', undefined), /Storage blocked/);
    assert.equal(browser.get('language'), 'en');
    fs.mkdirSync(`${file}.blocked`);
    assert.throws(() => createNativeSettingsStore(`${file}.blocked`).set('language', 'ro'));
    assert.equal(native.get('language'), 'en');
});
