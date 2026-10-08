/** Native dictionary-loading adapter for the shared translator. */

import * as fs from 'fs';
import * as path from 'path';
import type { Dictionary } from './i18n.types';
import { createTranslator } from './translator';

const dictionaries = new Map<string, Dictionary>();

function localesDir(fromDir: string) {
  // dist/main.js lives in dist; preload lives in dist/preload.
  // Keep locales under src/locales and load via relative path from dist.
  // Try ../../src/locales first (preload), then ../src/locales (main).
  const candidates = [
    // When running from dist/preload/* → ../../src/i18n/locales
    path.resolve(fromDir, '../../src/i18n/locales'),
    // When running from dist/* → ../src/i18n/locales
    path.resolve(fromDir, '../src/i18n/locales'),
    // When packaged and locales copied next to dist files
    path.resolve(fromDir, 'locales'),
    // When packaged via electron-builder extraResources
    (typeof process !== 'undefined' && (process as any).resourcesPath)
      ? path.resolve((process as any).resourcesPath, 'i18n/locales')
      : '',
    (typeof process !== 'undefined' && (process as any).resourcesPath)
      ? path.resolve((process as any).resourcesPath, 'locales')
      : '',
  ];
  for (const p of candidates) {
    try {
      const stat = fs.statSync(p);
      if (stat.isDirectory()) return p;
    } catch {}
  }
  // Fallback to cwd/src/locales
  return path.resolve(process.cwd(), 'src/i18n/locales');
}

function loadDict(lang: string, fromDir = __dirname): Dictionary {
  const file = path.join(localesDir(fromDir), `${lang}.json`);
  const cached = dictionaries.get(file);
  if (cached) return cached;
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as Dictionary;
    dictionaries.set(file, json);
    return json;
  } catch {
    const empty = {};
    dictionaries.set(file, empty);
    return empty;
  }
}

export const i18n = createTranslator({
  loadDictionary: loadDict,
  availableLocales: (fromDir = __dirname) => {
    try {
      return fs.readdirSync(localesDir(fromDir))
        .filter((file) => file.endsWith('.json'))
        .map((file) => path.basename(file, '.json'));
    } catch {
      return ['en'];
    }
  },
});

export default i18n;
