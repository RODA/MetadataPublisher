import * as fs from 'fs';
import * as path from 'path';

type BundledRDirOptions = {
  fromDir?: string;
  allowAsar?: boolean;
};

type BundledRscriptOptions = {
  fromDir?: string;
  preferDevPortable?: boolean;
};

const isAsarPath = (p: string): boolean => /app\.asar([\\/]|$)/.test(p);
const REQUIRED_FILES = [
  'library.data.gz',
  'library.js.metadata',
  'dependencies.R',
  'utils.R',
];

const isDir = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const hasRequiredFiles = (dir: string): boolean => {
  try {
    return REQUIRED_FILES.every((name) => fs.existsSync(path.join(dir, name)));
  } catch {
    return false;
  }
};

export function resolveBundledRDir(options: BundledRDirOptions = {}): string {
  const fromDir = options.fromDir ?? __dirname;
  const allowAsar = options.allowAsar ?? false;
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
    if (isDir(candidate) && hasRequiredFiles(candidate)) return candidate;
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

const portableRuntimeCandidates = (fromDir: string, preferDevPortable: boolean): string[] => {
  const resourcesPath = (process as any).resourcesPath as string | undefined;
  const primary = preferDevPortable ? 'R_Portable_development' : 'R_Portable';
  const secondary = preferDevPortable ? 'R_Portable' : 'R_Portable_development';
  return [
    path.resolve(fromDir, `../../${primary}`),
    path.resolve(fromDir, `../../${secondary}`),
    path.resolve(fromDir, `../${primary}`),
    path.resolve(fromDir, `../${secondary}`),
    path.resolve(process.cwd(), primary),
    path.resolve(process.cwd(), secondary),
    resourcesPath ? path.resolve(resourcesPath, primary) : '',
    resourcesPath ? path.resolve(resourcesPath, secondary) : '',
  ].filter(Boolean);
};

export function resolveBundledRscriptPath(options: BundledRscriptOptions = {}): string | null {
  const fromDir = options.fromDir ?? __dirname;
  const preferDevPortable = options.preferDevPortable ?? (process.env.NODE_ENV !== 'production');
  const exeName = process.platform === 'win32' ? 'Rscript.exe' : 'Rscript';

  for (const runtimeDir of portableRuntimeCandidates(fromDir, preferDevPortable)) {
    const candidate = path.join(runtimeDir, 'bin', exeName);
    if (isFile(candidate)) return candidate;
  }

  return null;
}
