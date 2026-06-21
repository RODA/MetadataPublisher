/** Defines the host-neutral text and stream storage contract used by codebook I/O. */

export type StoredTextFile = {
    name: string;
    text: string;
    handle?: unknown;
};

export type StoredReadableFile = {
    name: string;
    stream: ReadableStream<Uint8Array>;
    handle?: unknown;
};

export type OpenTextFileOptions = {
    description?: string;
    accept?: Record<string, string[]>;
};

export type OpenReadableFileOptions = OpenTextFileOptions;

export type SaveTextFileOptions = {
    suggestedName: string;
    text: string;
    mimeType?: string;
    description?: string;
    accept?: Record<string, string[]>;
    handle?: unknown;
};

export type SaveStreamFileOptions = Omit<SaveTextFileOptions, 'text'> & {
    stream: ReadableStream<BlobPart>;
};

export type FileStorageResult<T = void> =
    | ({ ok: true } & T)
    | { ok: false; canceled?: boolean; error: string };

export type FileStorageCapabilities = {
    openPicker: boolean;
    savePicker: boolean;
    download: boolean;
};

export type FileStorage = {
    kind: 'browser' | 'workspace-blob' | 'portal';
    capabilities?: FileStorageCapabilities;
    openReadableFile(opts?: OpenReadableFileOptions): Promise<FileStorageResult<StoredReadableFile>>;
    openTextFile(opts?: OpenTextFileOptions): Promise<FileStorageResult<StoredTextFile>>;
    saveStreamFile(opts: SaveStreamFileOptions): Promise<FileStorageResult<{ handle?: unknown }>>;
    saveTextFile(opts: SaveTextFileOptions): Promise<FileStorageResult<{ handle?: unknown }>>;
};
