/** Builds the host-neutral DDI language classifier for external consumers. */

const path = require('path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');

esbuild.build({
    entryPoints: [path.join(root, 'src/contracts/ddiLanguageProfileFile.ts')],
    bundle: true,
    outfile: path.join(root, 'dist/contracts/ddi-language-profile.cjs'),
    format: 'cjs',
    platform: 'node',
    target: ['node20'],
    sourcemap: true,
}).catch((error) => {
    console.error(error);
    process.exit(1);
});
