/** Resolves bundled R helpers and runtimes across source, packaged, and ASAR layouts. */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isHostPackaged } from '../host/electron/appEnvironment';

type BundledRDirOptions = {
  fromDir?: string;
  allowAsar?: boolean;
  requiredFiles?: string[];
};

type BundledRscriptOptions = {
  fromDir?: string;
};

const isAsarPath = (p: string): boolean => /app\.asar([\\/]|$)/.test(p);
export const R_HELPER_REQUIRED_FILES = [
  'dependencies.R',
  'utils.R',
];

export const R_LIBRARY_PAYLOAD_REQUIRED_FILES = [
  'library.data.gz',
  'library.js.metadata',
];

const isDir = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const hasRequiredFiles = (dir: string, requiredFiles: readonly string[]): boolean => {
  try {
    return requiredFiles.every((name) => fs.existsSync(path.join(dir, name)));
  } catch {
    return false;
  }
};

const preferExistingDir = (
  candidates: string[],
  requiredFiles: readonly string[],
  allowAsar: boolean
): string | null => {
  // Prefer complete payloads, but retain the legacy directory-only fallback so a
  // caller can report missing files with the resolved location in hand.
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!allowAsar && isAsarPath(candidate)) continue;
    if (isDir(candidate) && hasRequiredFiles(candidate, requiredFiles)) return candidate;
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!allowAsar && isAsarPath(candidate)) continue;
    if (isDir(candidate)) return candidate;
  }

  return null;
};

export function resolveBundledRDir(options: BundledRDirOptions = {}): string {
  const fromDir = options.fromDir ?? __dirname;
  const allowAsar = options.allowAsar ?? false;
  const requiredFiles = options.requiredFiles ?? R_HELPER_REQUIRED_FILES;
  const resourcesPath = (process as any).resourcesPath as string | undefined;

  if (isHostPackaged()) {
    // Electron normally unpacks runtime resources beside app.asar; ASAR lookup is
    // opt-in because native R cannot execute resources from the archive directly.
    const packaged = preferExistingDir(
      [
        resourcesPath ? path.resolve(resourcesPath, 'library/R') : '',
        allowAsar && resourcesPath ? path.resolve(resourcesPath, 'app.asar', 'src/library/R') : '',
      ],
      requiredFiles,
      allowAsar
    );
    if (packaged) return packaged;
    return resourcesPath ? path.resolve(resourcesPath, 'library/R') : path.resolve(fromDir, 'library/R');
  }

  const dev = preferExistingDir(
    [
      path.resolve(fromDir, '../../src/library/R'),
      path.resolve(fromDir, '../src/library/R'),
      path.resolve(fromDir, '../../../src/library/R'),
      path.resolve(process.cwd(), 'src/library/R'),
    ],
    requiredFiles,
    allowAsar
  );
  if (dev) return dev;

  return path.resolve(process.cwd(), 'src/library/R');
}

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const portableRuntimeCandidates = (fromDir: string): string[] => {
  const resourcesPath = (process as any).resourcesPath as string | undefined;
  if (isHostPackaged()) {
    return [
      resourcesPath ? path.resolve(resourcesPath, 'R-runtime') : '',
      resourcesPath ? path.resolve(resourcesPath, 'R_Portable') : '',
    ].filter(Boolean);
  }

  const homeDir = os.homedir();
  const macPortableCandidates = process.platform === 'darwin'
    ? [
        path.resolve(
          homeDir,
          'Lucru',
          '_R',
          'R_Portable',
          process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x86'
        ),
      ]
    : [];

  return [
    // Development should exercise the runtime shipped by this checkout before
    // consulting a separately maintained portable-runtime archive.
    path.resolve(fromDir, '../../R-runtime'),
    path.resolve(fromDir, '../R-runtime'),
    path.resolve(fromDir, '../../../R-runtime'),
    path.resolve(process.cwd(), 'R-runtime'),
    ...macPortableCandidates,
    path.resolve(fromDir, '../../R_Portable'),
    path.resolve(fromDir, '../R_Portable'),
    path.resolve(fromDir, '../../../R_Portable'),
    path.resolve(process.cwd(), 'R_Portable'),
  ].filter(Boolean);
};

export function resolveBundledRscriptPath(options: BundledRscriptOptions = {}): string | null {
  const fromDir = options.fromDir ?? __dirname;
  const exeName = process.platform === 'win32'
    ? 'Rscript.exe'
    : process.platform === 'darwin'
      ? 'R'
      : 'Rscript';

  for (const runtimeDir of portableRuntimeCandidates(fromDir)) {
    const candidate = path.join(runtimeDir, 'bin', exeName);
    if (isFile(candidate)) return candidate;
  }

  return null;
}
