import * as fs from 'fs';
import * as path from 'path';
import { getHostUserDataDir } from '../host/electron/appEnvironment';
import type { BackendMode } from './backend/types';

function storePath(): string {
  return path.join(getHostUserDataDir(), 'settings.json');
}

function readStore(): Record<string, unknown> {
  try {
    const file = storePath();
    if (!fs.existsSync(file)) return {};
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function writeSettingsFileAtomic(file: string, obj: Record<string, unknown>): void {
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

function writeStore(obj: Record<string, unknown>) {
  writeSettingsFileAtomic(storePath(), obj);
}

export const settings = {
  get(key: string): unknown {
    const data = readStore();
    return Object.prototype.hasOwnProperty.call(data, key) ? (data as any)[key] : undefined;
  },
  set(key: string, value: unknown): void {
    const data = readStore();
    (data as any)[key] = value;
    writeStore(data);
  },
};

export const getBackendMode = (): BackendMode => {
  return 'nativer';
};

export default settings;
