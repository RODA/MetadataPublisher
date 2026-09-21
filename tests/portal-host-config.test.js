const assert = require('node:assert/strict');
const test = require('node:test');

const {
    PORTAL_HOST_CONFIG_SCHEMA,
    defaultPortalHostConfig,
    loadPortalHostConfig,
    parsePortalHostConfig,
} = require('../dist/portalHostConfig');

test('standalone portal configuration defaults to WebR', () => {
    assert.deepEqual(defaultPortalHostConfig(), {
        schema: PORTAL_HOST_CONFIG_SCHEMA,
        runtime: { kind: 'webr' },
    });
});

test('standalone portal configuration accepts a stamped WebR runtime path', () => {
    const result = parsePortalHostConfig({
        schema: 'metadata-publisher-host-config',
        runtime: {
            kind: 'webr',
            webrUrl: 'webr-a1b2c3d4e5f60708/',
        },
    }, 'https://roda.example/publisher/');

    assert.deepEqual(result.runtime, {
        kind: 'webr',
        webrUrl: 'webr-a1b2c3d4e5f60708/',
    });
});

test('remote host configuration resolves same-origin endpoints and initial documents', () => {
    const config = parsePortalHostConfig({
        schema: PORTAL_HOST_CONFIG_SCHEMA,
        runtime: { kind: 'remote', apiBaseUrl: './api' },
        initialDocument: {
            sourceUrl: './api/documents/example/source',
            sha256: 'A'.repeat(64),
            language: 'ro',
            displayName: 'Example',
        },
        ui: { notice: 'Draft metadata' },
        persistence: { saveUrl: './api/drafts/current', csrfToken: 'csrf-token' },
    }, 'https://catalog.example/editor/');
    assert.equal(config.runtime.apiBaseUrl, 'https://catalog.example/editor/api');
    assert.equal(config.initialDocument.sourceUrl, 'https://catalog.example/editor/api/documents/example/source');
    assert.equal(config.initialDocument.sha256, 'a'.repeat(64));
    assert.equal(config.ui.notice, 'Draft metadata');
    assert.equal(config.persistence.saveUrl, 'https://catalog.example/editor/api/drafts/current');
    assert.equal(config.persistence.csrfToken, 'csrf-token');
});

test('host configuration rejects cross-origin services and malformed checksums', () => {
    assert.throws(() => parsePortalHostConfig({
        schema: PORTAL_HOST_CONFIG_SCHEMA,
        runtime: { kind: 'remote', apiBaseUrl: 'https://other.example/api' },
    }, 'https://catalog.example/editor/'), /portal origin/u);
    assert.throws(() => parsePortalHostConfig({
        schema: PORTAL_HOST_CONFIG_SCHEMA,
        runtime: { kind: 'webr' },
        initialDocument: { sourceUrl: './source.xml', sha256: 'invalid' },
    }, 'https://catalog.example/editor/'), /SHA-256/u);
    assert.throws(() => parsePortalHostConfig({
        schema: PORTAL_HOST_CONFIG_SCHEMA,
        runtime: { kind: 'webr' },
        persistence: { saveUrl: './draft' },
    }, 'https://catalog.example/editor/'), /csrfToken is required/u);
});

test('missing host configuration preserves standalone WebR behavior', async () => {
    const config = await loadPortalHostConfig({
        locationHref: 'https://catalog.example/editor/?lang=en',
        locationSearch: '?lang=en',
        fetchImpl: async (url) => {
            assert.equal(String(url), 'https://catalog.example/editor/host-config.json?lang=en');
            return new Response('', { status: 404 });
        },
    });
    assert.deepEqual(config, defaultPortalHostConfig());
});
