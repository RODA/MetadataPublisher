#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const keychainProfile = String(
    process.env.METADATAPUBLISHER_NOTARY_PROFILE || 'developer-id-notary'
).trim();

function fail(message) {
    throw new Error(message);
}

function requireMacOS() {
    if (process.platform !== 'darwin') {
        fail('macOS notarization commands must run on macOS.');
    }
}

function productDmgPaths() {
    const packagePath = path.join(projectRoot, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    const productName = String(pkg.build?.productName || pkg.name || 'MetadataPublisher').trim();

    // These names must track the ones the rename scripts produce, which are
    // deliberately version-free so the published download links stay stable.
    const nameFile = productName.replace(/\s+/g, '_');
    const siliconDmg = path.join(projectRoot, 'build', 'output', `${nameFile}_silicon.dmg`);
    const intelDmg = path.join(projectRoot, 'build', 'output', `${nameFile}_intel.dmg`);

    const paths = [];
    if (fs.existsSync(siliconDmg)) paths.push(siliconDmg);
    if (fs.existsSync(intelDmg)) paths.push(intelDmg);

    if (paths.length === 0) {
        fail(`Missing built DMG: looked for ${siliconDmg} and ${intelDmg}`);
    }

    return paths;
}

function runInherited(args) {
    const result = spawnSync('xcrun', args, {
        cwd: projectRoot,
        stdio: 'inherit'
    });

    if (result.error) {
        throw result.error;
    }

    if (result.status !== 0) {
        fail(`xcrun failed with exit code ${String(result.status)}.`);
    }
}

function readHistory() {
    const result = spawnSync(
        'xcrun',
        [
            'notarytool',
            'history',
            '--keychain-profile',
            keychainProfile,
            '--output-format',
            'json'
        ],
        {
            cwd: projectRoot,
            encoding: 'utf8'
        }
    );

    if (result.error) {
        throw result.error;
    }

    if (result.status !== 0) {
        process.stderr.write(String(result.stderr || ''));
        fail(`notarytool history failed with exit code ${String(result.status)}.`);
    }

    const parsed = JSON.parse(String(result.stdout || '{}'));

    return Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.history)
            ? parsed.history
            : [];
}

function latestHistoryEntry(history) {
    return history.slice().sort((left, right) => {
        const leftTime = Date.parse(String(left.createdDate || ''));
        const rightTime = Date.parse(String(right.createdDate || ''));
        const normalizedLeft = Number.isFinite(leftTime) ? leftTime : 0;
        const normalizedRight = Number.isFinite(rightTime) ? rightTime : 0;

        return normalizedRight - normalizedLeft;
    })[0];
}

function submit() {
    const dmgPaths = productDmgPaths();

    for (const dmgPath of dmgPaths) {
        console.log(`Submitting ${dmgPath}; waiting for the notary service.`);

        const result = spawnSync(
            'xcrun',
            [
                'notarytool',
                'submit',
                dmgPath,
                '--keychain-profile',
                keychainProfile,
                '--wait',
                '--output-format',
                'json'
            ],
            {
                cwd: projectRoot,
                encoding: 'utf8'
            }
        );

        if (result.error) {
            throw result.error;
        }

        process.stderr.write(String(result.stderr || ''));
        const stdout = String(result.stdout || '');

        let parsed;
        try {
            parsed = JSON.parse(stdout);
        } catch {
            fail(`Could not read the notary response for ${dmgPath}:\n${stdout}`);
        }

        const status = String(parsed.status || '(unknown)');
        const id = String(parsed.id || '');
        console.log(`${path.basename(dmgPath)}: ${status}${id ? ` (id ${id})` : ''}`);

        // The status decides, not the exit code: notarytool can exit 0 on a rejected
        // submission, and stapling a rejected disk image would then look like it had
        // worked.
        if (status !== 'Accepted') {
            fail(
                `${dmgPath} was not accepted (${status}).\n`
                + `For the reasons, run: xcrun notarytool log ${id || '<submission-id>'} `
                + `--keychain-profile ${keychainProfile}`
            );
        }
    }
}

function showLatestHistory() {
    const latest = latestHistoryEntry(readHistory());

    if (!latest) {
        fail('No notarization submissions were returned.');
    }

    console.log('Latest submission:');
    console.log(`Name: ${String(latest.name || '(unknown)')}`);
    console.log(`Status: ${String(latest.status || '(unknown)')}`);
    console.log(`Created: ${String(latest.createdDate || '(unknown)')}`);
    console.log(`ID: ${String(latest.id || '(unknown)')}`);
}

function staple() {
    const dmgPaths = productDmgPaths();

    for (const dmgPath of dmgPaths) {
        console.log(`Stapling ${dmgPath}`);
        runInherited([
            'stapler',
            'staple',
            dmgPath
        ]);
    }
}

function main() {
    requireMacOS();
    const action = String(process.argv[2] || '').trim();

    if (action === 'submit') {
        submit();
        return;
    }

    if (action === 'history') {
        showLatestHistory();
        return;
    }

    if (action === 'staple') {
        staple();
        return;
    }

    fail('Unknown notarization action. Expected submit, history, or staple.');
}

main();
