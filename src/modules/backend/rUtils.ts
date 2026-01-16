import type { BackendRunResult } from './types';

export const escapeForR = (text: string): string => {
    // Normalize Windows paths and escape quotes for R
    return text.replace(/\\/g, '/').replace(/"/g, '\\"');
};

export const parseRunResult = (raw: string): BackendRunResult => {
    try {
        const obj = JSON.parse(raw || '{}') as any;
        if (!obj || typeof obj !== 'object') {
            return { ok: false, error: 'Invalid backend response' };
        }
        if (obj.ok === false) {
            return { ok: false, error: String(obj.error ?? 'Backend error') };
        }
        return { ok: true, result: obj.result };
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return { ok: false, error: msg || 'Failed to parse backend response' };
    }
};
