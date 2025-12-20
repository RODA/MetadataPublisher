import * as fs from 'fs';
import * as path from 'path';

type BundledRDirOptions = {
  fromDir?: string;
  allowAsar?: boolean;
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
