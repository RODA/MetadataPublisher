import * as fs from 'fs';
import * as path from 'path';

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

export function resolveBundledRDir(options: BundledRDirOptions = {}): string {
  const fromDir = options.fromDir ?? __dirname;
  const allowAsar = options.allowAsar ?? false;
  const requiredFiles = options.requiredFiles ?? R_HELPER_REQUIRED_FILES;
  const resourcesPath = (process as any).resourcesPath as string | undefined;

  const candidates = [
    path.resolve(fromDir, '../../src/library/R'),
    path.resolve(fromDir, '../src/library/R'),
    path.resolve(fromDir, 'library/R'),
    resourcesPath ? path.resolve(resourcesPath, 'library/R') : '',
    resourcesPath ? path.resolve(resourcesPath, 'app.asar', 'src/library/R') : '',
  ];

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
  return [
    path.resolve(fromDir, '../../R_Portable'),
    path.resolve(fromDir, '../R_Portable'),
    path.resolve(process.cwd(), 'R_Portable'),
    resourcesPath ? path.resolve(resourcesPath, 'R_Portable') : '',
  ].filter(Boolean);
};

export function resolveBundledRscriptPath(options: BundledRscriptOptions = {}): string | null {
  const fromDir = options.fromDir ?? __dirname;
  const exeName = process.platform === 'win32' ? 'Rscript.exe' : 'Rscript';

  for (const runtimeDir of portableRuntimeCandidates(fromDir)) {
    const candidate = path.join(runtimeDir, 'bin', exeName);
    if (isFile(candidate)) return candidate;
  }

  return null;
}
