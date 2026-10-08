/** Escapes R string literals and decodes the worker's JSON command envelope. */

import type { BackendRunOptions, BackendRunResult } from './types';

export const buildRunCommandCall = (command: string, options?: BackendRunOptions): string => (
    `run_cmd(${JSON.stringify(command)}, return = ${options?.returnValue === false ? 'FALSE' : 'TRUE'})`
);

export const buildMetadataCommandCall = (request: unknown, options?: BackendRunOptions): string => {
    const encoded = JSON.stringify(request);
    if (encoded === undefined) throw new Error('Metadata command is not JSON serializable');
    return `run_metadata_command(${JSON.stringify(encoded)}, return = ${options?.returnValue === false ? 'FALSE' : 'TRUE'})`;
};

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
        const obj = JSON.parse(raw || '{}') as Record<string, unknown> | null;
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)
            || !Object.hasOwn(obj, 'ok') || typeof obj.ok !== 'boolean') {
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
