#!/usr/bin/env node
/*
  Generates a Linux-only electron-builder config from package.json build,
  runs electron-builder for x64 and arm64, and leaves package.json untouched.
*/

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const tmpDir = path.join(root, '.tmp');
const cfgPath = path.join(tmpDir, 'electron-builder-linux.json');

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: 'inherit',
      env: {
        ...process.env,
        npm_config_loglevel: process.env.npm_config_loglevel || 'silent',
        npm_config_update_notifier: process.env.npm_config_update_notifier || 'false',
        npm_config_fund: process.env.npm_config_fund || 'false',
        npm_config_audit: process.env.npm_config_audit || 'false',
      },
      ...opts
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

(async () => {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const base = pkg.build || {};
    const baseDesktop = base.linux?.desktop || {};
    const legacyDesktopComment = baseDesktop.Comment;
    const existingEntry = baseDesktop.entry || {};

    const linuxConfig = Object.assign({}, base, {
      // Remove mac section to avoid any cross-platform confusion
      mac: undefined,
      win: undefined,
      // Ensure linux section is present and configured
      linux: Object.assign({}, base.linux || {}, {
        target: 'AppImage',
        icon: base.linux?.icon || 'icons/original/icon.png',
        category: base.linux?.category || 'Utility',
        vendor: base.linux?.vendor || 'RODA',
        maintainer: base.linux?.maintainer || 'Adrian Dusa <dusa.adrian@gmail.com>',
        desktop: Object.assign({}, baseDesktop, {
          entry: Object.assign({}, existingEntry, {
            Comment: existingEntry.Comment || legacyDesktopComment || 'Academic Non-Commercial License (see LICENSE file for details).'
          }),
          Comment: undefined
        })
      })
    });

    // Clean undefined keys (like mac: undefined)
    const cleaned = JSON.parse(JSON.stringify(linuxConfig));

    // Ensure tmp dir
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir);
    fs.writeFileSync(cfgPath, JSON.stringify(cleaned, null, 2));

    const bin = path.join(
      root,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'
    );

    // Build only Linux targets, do not publish by default
    const args = ['--linux', '--x64', '--arm64', '--publish', 'never', '-c', cfgPath];

    console.log('Using electron-builder config at', cfgPath);
    await run(bin, args, { cwd: root });
  } finally {
    if (process.env.MP_KEEP_TMP_BUILDER_CONFIG !== '1') {
      try { fs.rmSync(cfgPath, { force: true }); } catch {}
      try {
        const remaining = fs.readdirSync(tmpDir);
        if (remaining.length === 0) fs.rmdirSync(tmpDir);
      } catch {}
    }
  }
})().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
