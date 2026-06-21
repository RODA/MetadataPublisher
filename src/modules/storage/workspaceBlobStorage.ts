/** Adapts opaque workspace blob handles and streams to the shared storage contract. */

import type {
    FileStorage,
    FileStorageResult,
    OpenReadableFileOptions,
    OpenTextFileOptions,
    SaveStreamFileOptions,
    SaveTextFileOptions,
    StoredReadableFile,
    StoredTextFile,
} from './fileStorage.types';

export type WorkspaceBlobHandle = {
    kind: 'workspace-blob';
    id: string;
    name: string;
};

export type WorkspaceBlobGateway = {
    openBlob(opts: OpenReadableFileOptions): Promise<FileStorageResult<{
        handle: WorkspaceBlobHandle;
        stream: ReadableStream<Uint8Array>;
    }>>;
    saveBlob(opts: {
        suggestedName: string;
        mimeType?: string;
        description?: string;
        accept?: Record<string, string[]>;
        handle?: WorkspaceBlobHandle;
        stream: ReadableStream<BlobPart>;
    }): Promise<FileStorageResult<{ handle: WorkspaceBlobHandle }>>;
};

export const isWorkspaceBlobHandle = (value: unknown): value is WorkspaceBlobHandle => {
    if (!value || typeof value !== 'object') {
        return false;
    }

    const handle = value as Partial<WorkspaceBlobHandle>;
    return handle.kind === 'workspace-blob'
        && typeof handle.id === 'string'
        && typeof handle.name === 'string';
};

const textStream = (text: string): ReadableStream<BlobPart> => {
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream<BlobPart>({
        start(controller) {
            controller.enqueue(bytes);
            controller.close();
        },
    });
};

export const createWorkspaceBlobStorage = (gateway: WorkspaceBlobGateway): FileStorage => {
    return {
        kind: 'workspace-blob',
        capabilities: {
            openPicker: true,
            savePicker: true,
            download: false,
        },

        async openReadableFile(
            opts: OpenReadableFileOptions = {}
        ): Promise<FileStorageResult<StoredReadableFile>> {
            const opened = await gateway.openBlob(opts);
            if (!opened.ok) {
                return opened;
            }

            return {
                ok: true,
                name: opened.handle.name,
                stream: opened.stream,
                handle: opened.handle,
            };
        },

        async openTextFile(opts: OpenTextFileOptions = {}): Promise<FileStorageResult<StoredTextFile>> {
            const opened = await gateway.openBlob(opts);
            if (!opened.ok) {
                return opened;
            }

            return {
                ok: true,
                name: opened.handle.name,
                text: await new Response(opened.stream).text(),
                handle: opened.handle,
            };
        },

        async saveStreamFile(
            opts: SaveStreamFileOptions
        ): Promise<FileStorageResult<{ handle?: unknown }>> {
            return gateway.saveBlob({
                ...opts,
                handle: isWorkspaceBlobHandle(opts.handle) ? opts.handle : undefined,
            });
        },

        async saveTextFile(
            opts: SaveTextFileOptions
        ): Promise<FileStorageResult<{ handle?: unknown }>> {
            return gateway.saveBlob({
                suggestedName: opts.suggestedName,
                mimeType: opts.mimeType,
                description: opts.description,
                accept: opts.accept,
                handle: isWorkspaceBlobHandle(opts.handle) ? opts.handle : undefined,
                stream: textStream(opts.text),
            });
        },
    };
};
