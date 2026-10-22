#!/usr/bin/env node
/** Selects the platform-specific Electron packaging, signing, and rename workflow. */

const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';
const skipCodeSign = process.env.MP_SKIP_CODESIGN === 'true';

function bin(name) {
  return path.join(root, 'node_modules', '.bin', isWin ? `${name}.cmd` : name);
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
    child.on('exit', (code) => {
      if (code === 0) return resolve();
      reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

(function initNpmHelpers() {
  const cli = process.env.npm_execpath; // points to npm-cli.js when invoked via npm
  // Helper to run `npm run <script>` reliably cross-platform
  run.npm = function runNpmScript(scriptName) {
    if (cli) {
      return run(process.execPath, [cli, 'run', scriptName]);
    }
    // Fallback to plain `npm run` if not invoked via npm
    const cmd = isWin ? 'npm.cmd' : 'npm';
    return run(cmd, ['run', scriptName]);
  };
})();

(async () => {
  // Local packaging obeys the same regression contract as release workflows.
  await run.npm('verify:regressions');

  if (isLinux) {
    // Use the Linux-specific builder to avoid mac config, then rename
    await run(process.execPath, ['scripts/build-linux.js']);
    await run.npm('smoke:packaged-import');
    await run.npm('rename:linux');
    return;
  }

  if (isMac) {
    // find Python for DMG creation
    // (more recently required by electron-builder on MacOS)
    let pythonPath = null;
    const envPath = (process.env.PYTHON_PATH || '').trim();
    if (envPath && fs.existsSync(envPath)) {
      pythonPath = envPath;
    } else {
      const locator = isWin ? 'where' : 'which';
      const candidates = ['python3', 'python'];
      for (const candidate of candidates) {
        const res = spawnSync(locator, [candidate], { encoding: 'utf8' });
        if (res.status === 0 && res.stdout) {
          const line = res.stdout.toString().split(/\r?\n/)[0].trim();
          if (line && fs.existsSync(line)) {
            pythonPath = line;
          }
        }
      }
    }

    if (!pythonPath) {
      console.error(
        'Python was not found on PATH. DMG packaging requires Python. ' +
        'Install Python 3 or set PYTHON_PATH (e.g. PYTHON_PATH=/opt/homebrew/bin/python3).'
      );
      process.exit(1);
    }
    process.env.PYTHON_PATH = pythonPath;
    console.log(`[dist] Using Python at ${pythonPath} for DMG build.`);
  }

  // macOS and Windows: run electron-builder via its JS CLI to avoid .cmd spawn issues on Windows
  const builderCli = require.resolve('electron-builder/out/cli/cli.js', { paths: [root] });
  const builderArgs = ['--publish', 'never'];
  if (isMac) {
    // GitHub Actions owns the x64 lane; local macOS builds only emit Apple Silicon.
    builderArgs.unshift('--mac', '--arm64');
    // electron-builder only adds an architecture to the update metadata name on
    // Linux, so both macOS architectures would otherwise write latest-mac.yml and
    // clobber each other in the release. The channel keeps them apart.
    builderArgs.push('-c.publish.channel=latest-arm64');
    if (skipCodeSign) {
      process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
      builderArgs.push('-c.mac.identity=null');
    }
  }
  await run(process.execPath, [builderCli, ...builderArgs]);
  await run.npm('smoke:packaged-import');

  if (isMac) {
    await run.npm('rename:mac');
    await run.npm('verify:mac-artifacts');
    return;
  }

  if (isWin) {
    await run.npm('rename:win');
    return;
  }

  // Fallback for other platforms
  console.warn('Unknown platform, ran electron-builder only.');
})().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
