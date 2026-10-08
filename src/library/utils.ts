/** Native file and window adapters for the shared utility surface. */

import * as path from 'path';
import * as fs from "fs";
import type * as Types from './utils.types';
export * from './sharedUtils';
import { sanitizeFilename } from './sharedUtils';
import { settings } from '../modules/settings';

type BoundsWindow = {
    getBounds: () => {
        width: number;
        height: number;
    };
};

export const ensureDropDir: Types.EnsureDropDir = async (dir) => {
    await fs.promises.mkdir(dir, { recursive: true });
}

export const writeDroppedFile: Types.WriteDroppedFile = async (dir, filename, data) => {
    await ensureDropDir(dir);
    const cleanName = sanitizeFilename(filename) || 'dropped-file';
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const token = `${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}`;
        const dropPath = path.join(dir, `${token}-${cleanName}`);
        try {
            await fs.promises.writeFile(dropPath, data, { flag: 'wx' });
            return dropPath;
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST' || attempt === 2) throw error;
        }
    }
    throw new Error('drop-write-failed');
};

export const writeDiagnosticFile: Types.WriteDiagnosticFile = async (dir, filename, text) => {
    await ensureDropDir(dir);
    const timestamp = Date.now();
    const cleanLabel = sanitizeFilename(filename) || `output-${timestamp}`;
    const dumpPath = path.join(dir, `${timestamp}-${cleanLabel}.json`);
    await fs.promises.writeFile(dumpPath, text, 'utf8');
    return dumpPath;
};

// Persist and restore window size
export const readWindowBounds: Types.WindowBounds = () => {
    try {
        const v = settings.get('windowBounds') as any;
        const w = Number(v?.width) || 0;
        const h = Number(v?.height) || 0;
        if (w > 400 && h > 300) return { width: w, height: h };
    } catch {}
    return null;
}

export const saveWindowBounds = (win: BoundsWindow | null) => {
    if (!win) return;
    try {
        const { width, height } = win.getBounds();
        settings.set('windowBounds', { width, height });
    } catch {}
}
