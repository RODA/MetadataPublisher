/** Persists small desktop settings in the Electron user-data directory. */

import * as fs from 'fs';
import * as path from 'path';
import { getHostUserDataDir } from '../host/electron/appEnvironment';
import type { BackendMode } from './backend/types';
import { createSettingsStore } from './settingsStore';

function storePath(): string {
  return path.join(getHostUserDataDir(), 'settings.json');
}

function readStore(file: string): Record<string, unknown> {
  try {
    if (!fs.existsSync(file)) return {};
    const raw = fs.readFileSync(file, 'utf8');
    const data: unknown = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data)
      ? data as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

export function writeSettingsFileAtomic(file: string, obj: Record<string, unknown>): void {
  // Rename exposes either the old complete file or the new complete file, never a
  // partially written JSON document.
  const tmpPath = `${file}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmpPath, file);
  } catch (error) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw error;
  }
}

const createFileSettingsStore = (getFile: () => string) => createSettingsStore({
  read: (key) => {
    const data = readStore(getFile());
    return Object.hasOwn(data, key) ? JSON.stringify(data[key]) : undefined;
  },
  write: (key, encoded) => {
    const file = getFile();
    const data = readStore(file);
    if (encoded === undefined) delete data[key];
    else Object.defineProperty(data, key, {
      value: JSON.parse(encoded), enumerable: true, writable: true, configurable: true,
    });
    writeSettingsFileAtomic(file, data);
  },
});

export const createNativeSettingsStore = (file: string) => createFileSettingsStore(() => file);
export const settings = createFileSettingsStore(storePath);

export const getBackendMode = (): BackendMode => {
  return 'nativer';
};

export default settings;
