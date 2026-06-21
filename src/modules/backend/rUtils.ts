/** Escapes R string literals and decodes the worker's JSON command envelope. */

import type { BackendRunResult } from './types';

export const escapeForR = (text: string): string => {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        .replace(/\f/g, '\\f')
        .replace(/\u0008/g, '\\b');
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
