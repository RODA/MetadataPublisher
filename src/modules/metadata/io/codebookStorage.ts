import type { Backend } from '../../backend';
import type {
    FileStorage,
    FileStorageResult,
    OpenReadableFileOptions,
} from '../../storage/fileStorage.types';
import type { JsonValue } from '../dditree.types';

export type LoadedCodebookStorageFile = {
    codebook: JsonValue;
    name: string;
    handle?: unknown;
};

export const openCodebookXmlFromStorage = async (opts: {
    backend: Backend;
    storage: FileStorage;
    openOptions?: OpenReadableFileOptions;
    loadCodebookXmlStream: (
        backend: Backend,
        stream: ReadableStream<Uint8Array>
    ) => Promise<JsonValue | null>;
    invalidCodebookMessage: string;
}): Promise<FileStorageResult<LoadedCodebookStorageFile>> => {
    const opened = await opts.storage.openReadableFile(opts.openOptions);
    if (!opened.ok) {
        return opened;
    }

    const codebook = await opts.loadCodebookXmlStream(opts.backend, opened.stream);
    if (!codebook) {
        return {
            ok: false,
            error: opts.invalidCodebookMessage,
        };
    }

    return {
        ok: true,
        codebook,
        name: opened.name,
        handle: opened.handle,
    };
};
