/** Chooses desktop or host-provided storage and bridges backend binary streams to it. */

import type { Backend } from '../../backend';
import type {
    FileStorage,
    FileStorageResult,
    OpenReadableFileOptions,
} from '../../storage/fileStorage.types';
import type { JsonValue } from '../dditree.types';
import type { LoadCodebookResult } from '../codebook.types';

export type LoadedCodebookStorageFile = {
    codebook: JsonValue;
    name: string;
    handle?: unknown;
};

type CodebookStreamLoadResult = JsonValue | null | LoadCodebookResult;

const normalizeStreamLoadResult = (
    value: CodebookStreamLoadResult,
    fallbackError: string
): { ok: true; codebook: JsonValue } | { ok: false; error: string } => {
    if (value && typeof value === 'object' && 'ok' in value) {
        const result = value as LoadCodebookResult;
        return result.ok
            ? { ok: true, codebook: result.codebook }
            : { ok: false, error: result.error || fallbackError };
    }

    if (value) {
        return { ok: true, codebook: value };
    }

    return { ok: false, error: fallbackError };
};

export const openCodebookXmlFromStorage = async (opts: {
    backend: Backend;
    storage: FileStorage;
    openOptions?: OpenReadableFileOptions;
    loadCodebookXmlStream: (
        backend: Backend,
        stream: ReadableStream<Uint8Array>
    ) => Promise<CodebookStreamLoadResult>;
    invalidCodebookMessage: string;
}): Promise<FileStorageResult<LoadedCodebookStorageFile>> => {
    const opened = await opts.storage.openReadableFile(opts.openOptions);
    if (!opened.ok) {
        return opened;
    }

    const loaded = normalizeStreamLoadResult(
        await opts.loadCodebookXmlStream(opts.backend, opened.stream),
        opts.invalidCodebookMessage
    );
    if (!loaded.ok) {
        return {
            ok: false,
            error: loaded.error,
        };
    }

    return {
        ok: true,
        codebook: loaded.codebook,
        name: opened.name,
        handle: opened.handle,
    };
};
