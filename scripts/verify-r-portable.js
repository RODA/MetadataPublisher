#!/usr/bin/env node
/** Checks the bundled package contract before staging or packaging a runtime. */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const requirements = require('../runtime-package-requirements.json');

const versionParts = (version) => {
  if (!/^\d+(?:[.-]\d+)*$/u.test(version)) {
    throw new Error(`Invalid R package version: ${version}`);
  }
  return version.split(/[.-]/u).map(Number);
};

const meetsMinimumVersion = (version, minimum) => {
  const actual = versionParts(version);
  const required = versionParts(minimum);
  for (let index = 0; index < Math.max(actual.length, required.length); index++) {
    const difference = (actual[index] || 0) - (required[index] || 0);
    if (difference) return difference > 0;
  }
  return true;
};

const validateRuntimeMetadata = (runtimeDirectory) => {
  const versions = {};
  for (const [name, requirement] of Object.entries(requirements)) {
    const description = fs.readFileSync(
      path.join(runtimeDirectory, 'library', name, 'DESCRIPTION'), 'utf8'
    );
    const version = description.match(/^Version:\s*(\S+)/mu)?.[1];
    if (!version || !meetsMinimumVersion(version, requirement.minimumVersion)) {
      throw new Error(
        `Portable R contains ${name} ${version || 'with no version'}; ` +
        `MetadataPublisher requires ${name} >= ${requirement.minimumVersion}. ` +
        'Refresh the R_Portable release archive before packaging.'
      );
    }
    versions[name] = version;
  }
  return versions;
};

const verifyRuntime = (runtimeDirectory, options = {}) => {
  const runtime = fs.realpathSync(runtimeDirectory);
  const versions = validateRuntimeMetadata(runtime);
  const platform = options.platform || process.platform;
  const candidates = platform === 'win32'
    ? ['bin/Rterm.exe', 'bin/x64/Rterm.exe', 'bin/R.exe', 'bin/x64/R.exe']
    : ['bin/R'];
  const executable = candidates.map((name) => path.join(runtime, name))
    .find((name) => fs.existsSync(name));
  if (!executable) throw new Error(`Portable R launcher is missing in ${runtime}.`);

  // JSON string literals are also R string literals; normalize Windows paths.
  const rString = (value) => JSON.stringify(value.replaceAll('\\', '/'));
  const expression = [
    `expected <- normalizePath(${rString(runtime)}, winslash='/')`,
    "stopifnot(identical(normalizePath(R.home(), winslash='/'), expected))",
    ".libPaths(file.path(expected, 'library'))",
    ...Object.entries(requirements).flatMap(([name, requirement]) => [
      `library(${rString(name)}, character.only=TRUE, lib.loc=file.path(expected, 'library'))`,
      `stopifnot(packageVersion(${rString(name)}) >= ${rString(requirement.minimumVersion)})`,
      `stopifnot(identical(normalizePath(find.package(${rString(name)}), winslash='/'), ` +
        `normalizePath(file.path(expected, 'library', ${rString(name)}), winslash='/')))`,
      `stopifnot(all(c(${requirement.exports.map(rString).join(',')}) %in% ` +
        `getNamespaceExports(${rString(name)})))`,
    ]),
    "session <- DDIwR::metadataSweepCapture(data.frame(x=1:3), revision=1L)",
    "result <- DDIwR::metadataSweepRead(session, revision=1L, columns=1L, fields='identity')",
    "stopifnot(identical(result$layout, 'columnar'), result$abi == 1L, identical(unname(result$projection$identity$name), 'x'))",
    "DDIwR::metadataSweepClose(session)",
    "cat('Portable R package contract passed.\\n')",
  ].join('; ');
  const library = path.join(runtime, 'library');
  const result = (options.runR || spawnSync)(executable,
    ['--vanilla', '--slave', '-e', expression], {
      encoding: 'utf8', timeout: 60000,
      env: {
        ...process.env, R_HOME: runtime, R_LIBS_SITE: library, R_LIBS_USER: library,
        LD_LIBRARY_PATH: [path.join(runtime, 'lib'), process.env.LD_LIBRARY_PATH]
          .filter(Boolean).join(path.delimiter),
      },
    });
  if (result.error || result.status !== 0) {
    throw new Error(`Portable R package contract failed: ${
      result.error?.message || result.stderr || result.stdout || `exit ${result.status}`
    }`);
  }
  return versions;
};

// electron-builder calls this for every local and CI packaging lane.
const beforePack = async (context) => {
  const runtime = path.join(context.packager.projectDir, 'R-runtime');
  const targetArch = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }[context.arch];
  const versions = context.electronPlatformName === process.platform && targetArch === process.arch
    ? verifyRuntime(runtime)
    : validateRuntimeMetadata(runtime);
  console.log(`[verify-r-portable] Packaging DDIwR ${versions.DDIwR}.`);
};

if (require.main === module) {
  try {
    const versions = verifyRuntime(process.argv[2] || path.resolve(__dirname, '../R-runtime'));
    console.log(`[verify-r-portable] Verified DDIwR ${versions.DDIwR}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = beforePack;
Object.assign(module.exports, { meetsMinimumVersion, validateRuntimeMetadata, verifyRuntime });
