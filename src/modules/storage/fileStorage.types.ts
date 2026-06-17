export type StoredTextFile = {
    name: string;
    text: string;
    handle?: unknown;
};

export type OpenTextFileOptions = {
    description?: string;
    accept?: Record<string, string[]>;
};

export type SaveTextFileOptions = {
    suggestedName: string;
    text: string;
    mimeType?: string;
    description?: string;
    accept?: Record<string, string[]>;
    handle?: unknown;
};

export type FileStorageResult<T = void> =
    | ({ ok: true } & T)
    | { ok: false; canceled?: boolean; error: string };

export type FileStorage = {
    kind: 'browser';
    openTextFile(opts?: OpenTextFileOptions): Promise<FileStorageResult<StoredTextFile>>;
    saveTextFile(opts: SaveTextFileOptions): Promise<FileStorageResult<{ handle?: unknown }>>;
};
