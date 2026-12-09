#!/usr/bin/env node
/** Uploads the built macOS disk images and update channel to the download release. */

const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');
const { cleanPublishedRun } = require('./intel-release-source');

const { projectRoot, productDmgPaths, updateChannelPaths } = require('./artifact-paths');

const targetRepo = String(process.env.MP_PUBLISH_REPO || 'dusadrian/binaries').trim();
const targetTag = String(process.env.MP_PUBLISH_TAG || 'DDI').trim();

function fail(message) {
    throw new Error(message);
}

function requireGitHubCli() {
    const result = spawnSync('gh', ['--version'], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
        fail('The GitHub CLI (gh) is required to publish. Install it and run `gh auth login`.');
    }
}

function upload(dmgPaths) {
    const args = [
        'release', 'upload', targetTag,
        '--repo', targetRepo,
        '--clobber',
        ...dmgPaths,
    ];

    console.log(`Uploading to ${targetRepo} (${targetTag}):`);
    for (const filePath of dmgPaths) console.log(`  ${path.basename(filePath)}`);

    const result = spawnSync('gh', args, { cwd: projectRoot, stdio: 'inherit' });

    if (result.error) throw result.error;
    if (result.status !== 0) {
        fail(`gh release upload failed with exit code ${String(result.status)}.`);
    }

    console.log(`Uploaded ${dmgPaths.length} file(s).`);
}

function confirmVerification() {
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => {
        prompt.once('close', () => resolve(false));
        prompt.question(
            'Have you run npm run verify:mac-artifacts successfully for these files? [yes/no] (default: no): ',
            answer => {
                resolve(/^(yes|y)$/i.test(answer.trim()));
                prompt.close();
            }
        );
    });
}

async function main() {
    requireGitHubCli();
    const dmgPaths = productDmgPaths();

    const updatePaths = updateChannelPaths();
    if (!updatePaths.some((entry) => entry.endsWith('-mac.yml'))) {
        console.warn(
            'No <channel>-mac.yml found, so this upload carries no auto-update metadata.'
        );
    }

    const files = [...dmgPaths, ...updatePaths];
    console.log(`Ready to publish to ${targetRepo} (${targetTag}):`);
    for (const filePath of files) console.log(`  ${path.basename(filePath)}`);
    if (!await confirmVerification()) {
        console.log('Publication cancelled. Run npm run verify:mac-artifacts, then npm run publish.');
        return;
    }
    upload(files);
    if (process.platform === 'darwin') {
        cleanPublishedRun({
            repo: 'RODA/MetadataPublisher',
            releaseRepo: targetRepo,
            releaseTag: targetTag,
            uploaded: files,
            appName: 'MetadataPublisher.app'
        });
    }
}

main().catch(error => {
    console.error('[publish-artifacts] Failed.');
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
});
