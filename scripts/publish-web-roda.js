#!/usr/bin/env node
/** Builds are synchronized to the directory served by RODA's /publisher/ route. */

const path = require('path');
const { spawnSync } = require('child_process');

const { projectRoot } = require('./artifact-paths');

const source = `${path.join(projectRoot, 'dist')}${path.sep}`;
const target = String(
    process.env.MP_RODA_WEB_TARGET
    || 'roda-deploy@49.13.88.42:/home/roda/htdocs/roda.ro/metadata-publisher/dist/'
).trim();
const dryRun = process.argv.slice(2).includes('--dry-run');

const args = ['-av', '--delete'];
if (dryRun) args.push('--dry-run');
args.push(source, target);

console.log(`${dryRun ? 'Checking' : 'Publishing'} MetadataPublisher web files to ${target}`);
const result = spawnSync('rsync', args, { cwd: projectRoot, stdio: 'inherit' });

if (result.error) {
    console.error(`[publish-web-roda] ${result.error.message}`);
    process.exit(1);
}
if (result.status !== 0) {
    console.error(`[publish-web-roda] rsync failed with exit code ${String(result.status)}.`);
    process.exit(result.status || 1);
}

console.log(`${dryRun ? 'Web deployment check completed.' : 'Web files published.'}`);
