#!/usr/bin/env node
/**
 * Brings the Windows update metadata back in line with the signed installer.
 *
 * electron-builder records the installer's checksum while packaging, and the installer
 * is signed afterwards. Signing rewrites the file, so the recorded checksum no longer
 * matches what is published and every update would be rejected as corrupt. This
 * recomputes the checksum and size and regenerates the blockmap.
 *
 * Ported from DialogForge's script of the same name.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const yaml = require('js-yaml');
const { appBuilderPath } = require('app-builder-bin');

const { projectRoot } = require('./artifact-paths');

const outputDir = path.join(projectRoot, 'build', 'output');

function fail(message) {
    throw new Error(message);
}

function sha512Base64(filePath) {
    return crypto.createHash('sha512').update(fs.readFileSync(filePath)).digest('base64');
}

/** The channel makes the file `latest-<channel>.yml`, so it is discovered, not assumed. */
function findChannelMetadata() {
    if (!fs.existsSync(outputDir)) {
        fail(`No build output directory at ${outputDir}.`);
    }

    const candidates = fs.readdirSync(outputDir)
        .filter((name) => /^latest.*\.yml$/.test(name) && !/-(mac|linux)\.yml$/.test(name));

    if (candidates.length !== 1) {
        fail(
            `Expected exactly one Windows update metadata file in ${outputDir}; `
            + `found ${candidates.length}${candidates.length ? `: ${candidates.join(', ')}` : ''}.`
        );
    }

    return path.join(outputDir, candidates[0]);
}

function resolveInstaller(latest) {
    const installerName = String(latest.path || '').trim();
    if (!installerName) {
        fail('The update metadata has no top-level path.');
    }

    const installerPath = path.resolve(outputDir, installerName);
    const relative = path.relative(outputDir, installerPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
        fail(`The installer is outside the output directory: ${installerName}`);
    }
    if (!fs.existsSync(installerPath)) {
        fail(`Installer not found: ${installerPath}`);
    }

    return installerPath;
}

function refreshBlockmap(installerPath) {
    const blockmapPath = `${installerPath}.blockmap`;
    const result = spawnSync(
        appBuilderPath,
        ['blockmap', '--input', installerPath, '--output', blockmapPath],
        { cwd: projectRoot, encoding: 'utf8' }
    );

    if (result.error) throw result.error;
    if (result.status !== 0) {
        fail(`app-builder failed while regenerating the blockmap:\n${result.stderr || ''}`);
    }
    if (!fs.existsSync(blockmapPath)) {
        fail(`The blockmap was not created: ${blockmapPath}`);
    }
}

function main() {
    const channelPath = findChannelMetadata();
    const latest = yaml.load(fs.readFileSync(channelPath, 'utf8'));
    if (!latest || typeof latest !== 'object') {
        fail(`Invalid update metadata: ${channelPath}`);
    }

    const installerPath = resolveInstaller(latest);
    refreshBlockmap(installerPath);

    const installerName = path.basename(installerPath);
    const sha512 = sha512Base64(installerPath);
    const size = fs.statSync(installerPath).size;

    if (!Array.isArray(latest.files)) {
        fail('The update metadata has no files list.');
    }

    const entries = latest.files.filter((entry) => {
        const url = String((entry || {}).url || (entry || {}).path || '').trim();
        return path.basename(url) === installerName;
    });

    if (entries.length !== 1) {
        fail(`Expected exactly one metadata entry for ${installerName}; found ${entries.length}.`);
    }

    entries[0].sha512 = sha512;
    entries[0].size = size;
    latest.sha512 = sha512;

    fs.writeFileSync(channelPath, yaml.dump(latest, { lineWidth: 120, noRefs: true }));
    console.log(`Refreshed ${path.basename(channelPath)} for ${installerName}.`);
}

try {
    main();
} catch (error) {
    console.error('[refresh-windows-update-metadata] Failed.');
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
}
