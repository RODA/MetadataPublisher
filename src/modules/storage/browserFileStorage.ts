import type {
    FileStorage,
    FileStorageResult,
    OpenTextFileOptions,
    SaveTextFileOptions,
    StoredTextFile,
} from './fileStorage.types';

type FilePickerAccept = {
    description?: string;
    accept?: Record<string, string[]>;
};

type WritableFileStreamLike = {
    write(data: Blob | string): Promise<void>;
    close(): Promise<void>;
};

type FileSystemFileHandleLike = {
    name?: string;
    getFile(): Promise<File>;
    createWritable(): Promise<WritableFileStreamLike>;
};

type BrowserDocumentLike = {
    createElement(tagName: 'a'): HTMLAnchorElement;
    body?: Pick<HTMLElement, 'appendChild' | 'removeChild'>;
};

type BrowserUrlLike = {
    createObjectURL(blob: Blob): string;
    revokeObjectURL(url: string): void;
};

type BrowserFileStorageDeps = {
    document?: BrowserDocumentLike;
    url?: BrowserUrlLike;
    showOpenFilePicker?: (options?: {
        multiple?: boolean;
        types?: FilePickerAccept[];
    }) => Promise<FileSystemFileHandleLike[]>;
    showSaveFilePicker?: (options?: {
        suggestedName?: string;
        types?: FilePickerAccept[];
    }) => Promise<FileSystemFileHandleLike>;
};

const defaultDeps = (): BrowserFileStorageDeps => {
    const globalValue = globalThis as any;
    return {
        document: typeof document !== 'undefined' ? document : undefined,
        url: typeof URL !== 'undefined' ? URL : undefined,
        showOpenFilePicker: typeof globalValue.showOpenFilePicker === 'function'
            ? globalValue.showOpenFilePicker.bind(globalValue)
            : undefined,
        showSaveFilePicker: typeof globalValue.showSaveFilePicker === 'function'
            ? globalValue.showSaveFilePicker.bind(globalValue)
            : undefined,
    };
};

const pickerTypes = (opts?: OpenTextFileOptions | SaveTextFileOptions): FilePickerAccept[] | undefined => {
    if (!opts?.accept) return undefined;
    return [
        {
            description: opts.description,
            accept: opts.accept,
        },
    ];
};

const isCanceled = (error: unknown): boolean => {
    return error instanceof DOMException && error.name === 'AbortError';
};

const toErrorResult = (error: unknown): FileStorageResult => {
    if (isCanceled(error)) {
        return {
            ok: false,
            canceled: true,
            error: 'canceled',
        };
    }

    return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
    };
};

const saveViaAnchorDownload = (
    deps: BrowserFileStorageDeps,
    opts: SaveTextFileOptions
): FileStorageResult<{ handle?: unknown }> => {
    const doc = deps.document;
    const urlApi = deps.url;
    if (!doc || !urlApi) {
        return {
            ok: false,
            error: 'Browser download APIs are not available',
        };
    }

    const blob = new Blob([opts.text], {
        type: opts.mimeType || 'text/plain;charset=utf-8',
    });
    const url = urlApi.createObjectURL(blob);
    const anchor = doc.createElement('a');
    anchor.href = url;
    anchor.download = opts.suggestedName || 'download.txt';
    anchor.style.display = 'none';

    try {
        doc.body?.appendChild(anchor);
        anchor.click();
        return { ok: true };
    } finally {
        try { doc.body?.removeChild(anchor); } catch {}
        urlApi.revokeObjectURL(url);
    }
};

export const createBrowserFileStorage = (deps: BrowserFileStorageDeps = defaultDeps()): FileStorage => {
    return {
        kind: 'browser',

        async openTextFile(opts: OpenTextFileOptions = {}): Promise<FileStorageResult<StoredTextFile>> {
            if (!deps.showOpenFilePicker) {
                return {
                    ok: false,
                    error: 'Browser file open picker is not available',
                };
            }

            try {
                const handles = await deps.showOpenFilePicker({
                    multiple: false,
                    types: pickerTypes(opts),
                });
                const handle = handles[0];
                if (!handle) {
                    return {
                        ok: false,
                        canceled: true,
                        error: 'canceled',
                    };
                }
                const file = await handle.getFile();

                return {
                    ok: true,
                    name: file.name || handle.name || 'untitled',
                    text: await file.text(),
                    handle,
                };
            } catch (error) {
                return toErrorResult(error) as FileStorageResult<StoredTextFile>;
            }
        },

        async saveTextFile(opts: SaveTextFileOptions): Promise<FileStorageResult<{ handle?: unknown }>> {
            try {
                const existingHandle = opts.handle as FileSystemFileHandleLike | undefined;
                const handle = existingHandle ?? (deps.showSaveFilePicker
                    ? await deps.showSaveFilePicker({
                        suggestedName: opts.suggestedName,
                        types: pickerTypes(opts),
                    })
                    : null);

                if (!handle) {
                    return saveViaAnchorDownload(deps, opts);
                }

                const writable = await handle.createWritable();
                await writable.write(new Blob([opts.text], {
                    type: opts.mimeType || 'text/plain;charset=utf-8',
                }));
                await writable.close();

                return {
                    ok: true,
                    handle,
                };
            } catch (error) {
                return toErrorResult(error);
            }
        },
    };
};

export const browserFileStorage = createBrowserFileStorage();
