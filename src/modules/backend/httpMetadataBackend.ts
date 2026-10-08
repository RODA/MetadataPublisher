/** Browser adapter for an authenticated, typed HTTP metadata service. */

import type {
    Backend,
    BackendBinaryResult,
    BackendInitStatus,
    BackendRunOptions,
    BackendRunResult,
} from './types';
import { parseRunResult } from './rUtils';
import { createBrowserCheckpointStorage } from '../storage/checkpointStorage';

type StatusEnvelope = {
    status?: BackendInitStatus;
    csrfToken?: string;
};

const errorMessage = async (response: Response): Promise<string> => {
    try {
        const payload = await response.json() as { message?: unknown; error?: unknown };
        return String(payload.message ?? payload.error ?? response.statusText);
    } catch {
        return response.statusText || `HTTP ${response.status}`;
    }
};

export const createHttpMetadataBackend = (apiBaseUrl: string): Backend => {
    const baseUrl = String(apiBaseUrl || '').replace(/\/+$/u, '');
    if (!baseUrl) throw new Error('The HTTP metadata service URL is required.');
    let csrfToken = '';

    const ensureReady = async (): Promise<BackendInitStatus> => {
        const response = await fetch(`${baseUrl}/status`, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
        });
        if (!response.ok) return 'refused';
        const payload = await response.json() as StatusEnvelope;
        csrfToken = typeof payload.csrfToken === 'string' ? payload.csrfToken : '';
        return payload.status === 'ready' ? 'ready' : 'refused';
    };

    const authenticatedFetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
        if (!csrfToken && await ensureReady() !== 'ready') {
            throw new Error('The remote metadata workspace is not ready.');
        }
        return fetch(`${baseUrl}${path}`, {
            ...init,
            credentials: 'same-origin',
            headers: {
                ...init.headers,
                'x-csrf-token': csrfToken,
            },
        });
    };

    return {
        checkpointStorage: createBrowserCheckpointStorage(),
        mode: 'web',
        capabilities: {
            supportsHostMounts: false,
            supportsLocalFilesystem: false,
            supportsBinaryPayloads: true,
        },
        ensureReady,
        restart: ensureReady,
        run: async (): Promise<BackendRunResult> => ({
            ok: false,
            error: 'Arbitrary commands are not available through the HTTP metadata service.',
        }),
        runMetadataCommand: async (
            request: unknown,
            opts?: BackendRunOptions,
        ): Promise<BackendRunResult> => {
            const response = await authenticatedFetch('/metadata-command', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    request,
                    returnValue: opts?.returnValue !== false,
                }),
            });
            if (!response.ok) return { ok: false, error: await errorMessage(response) };
            return parseRunResult(await response.text());
        },
        loadEmbeddedDataset: async (stream): Promise<BackendRunResult> => {
            const bytes = await new Response(stream).arrayBuffer();
            const response = await authenticatedFetch('/dataset', {
                method: 'POST',
                headers: { 'content-type': 'application/octet-stream' },
                body: bytes,
            });
            if (!response.ok) return { ok: false, error: await errorMessage(response) };
            return parseRunResult(await response.text());
        },
        getEmbeddedDataset: async (): Promise<BackendBinaryResult> => {
            const response = await authenticatedFetch('/dataset', { method: 'GET' });
            if (!response.ok || !response.body) {
                return { ok: false, error: await errorMessage(response) };
            }
            return { ok: true, stream: response.body };
        },
    };
};
