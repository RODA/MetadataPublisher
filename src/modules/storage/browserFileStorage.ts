/**
 * Uses the browser File System Access API when available, with input and download
 * fallbacks for less capable browsers.
 */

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

type FilePickerAccept = {
    description?: string;
    accept?: Record<string, string[]>;
};

type WritableFileStreamLike = {
    write(data: BlobPart): Promise<void>;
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

const pickerTypes = (
    opts?: OpenTextFileOptions | OpenReadableFileOptions | SaveTextFileOptions | SaveStreamFileOptions
): FilePickerAccept[] | undefined => {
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
    // Downloads cannot return a reusable file handle, so a later save must ask for
    // a destination again rather than silently overwriting this file.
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

const openFileHandle = async (
    deps: BrowserFileStorageDeps,
    opts: OpenTextFileOptions | OpenReadableFileOptions
): Promise<FileStorageResult<{ handle: FileSystemFileHandleLike; file: File }>> => {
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

        return {
            ok: true,
            handle,
            file: await handle.getFile(),
        };
    } catch (error) {
        return toErrorResult(error) as FileStorageResult<{ handle: FileSystemFileHandleLike; file: File }>;
    }
};

const getWritableHandle = async (
    deps: BrowserFileStorageDeps,
    opts: SaveTextFileOptions | SaveStreamFileOptions
): Promise<FileStorageResult<{ handle: FileSystemFileHandleLike }>> => {
    try {
        const existingHandle = opts.handle as FileSystemFileHandleLike | undefined;
        const handle = existingHandle ?? (deps.showSaveFilePicker
            ? await deps.showSaveFilePicker({
                suggestedName: opts.suggestedName,
                types: pickerTypes(opts),
            })
            : null);

        if (!handle) {
            return {
                ok: false,
                error: 'Browser file save picker is not available',
            };
        }

        return {
            ok: true,
            handle,
        };
    } catch (error) {
        return toErrorResult(error) as FileStorageResult<{ handle: FileSystemFileHandleLike }>;
    }
};

const closeQuietly = async (writable: WritableFileStreamLike): Promise<void> => {
    try {
        await writable.close();
    } catch {}
};

export const createBrowserFileStorage = (deps: BrowserFileStorageDeps = defaultDeps()): FileStorage => {
    return {
        kind: 'browser',
        capabilities: {
            openPicker: typeof deps.showOpenFilePicker === 'function',
            savePicker: typeof deps.showSaveFilePicker === 'function',
            download: !!deps.document && !!deps.url,
        },

        async openReadableFile(opts: OpenReadableFileOptions = {}): Promise<FileStorageResult<StoredReadableFile>> {
            const opened = await openFileHandle(deps, opts);
            if (!opened.ok) return opened;

            return {
                ok: true,
                name: opened.file.name || opened.handle.name || 'untitled',
                stream: opened.file.stream(),
                handle: opened.handle,
            };
        },

        async openTextFile(opts: OpenTextFileOptions = {}): Promise<FileStorageResult<StoredTextFile>> {
            const opened = await openFileHandle(deps, opts);
            if (!opened.ok) return opened;

            return {
                ok: true,
                name: opened.file.name || opened.handle.name || 'untitled',
                text: await opened.file.text(),
                handle: opened.handle,
            };
        },

        async saveStreamFile(opts: SaveStreamFileOptions): Promise<FileStorageResult<{ handle?: unknown }>> {
            const picked = await getWritableHandle(deps, opts);
            if (!picked.ok) return picked;

            let writable: WritableFileStreamLike | null = null;
            const reader = opts.stream.getReader();
            try {
                writable = await picked.handle.createWritable();
                while (true) {
                    const next = await reader.read();
                    if (next.done) break;
                    await writable.write(next.value);
                }
                await writable.close();
                return {
                    ok: true,
                    handle: picked.handle,
                };
            } catch (error) {
                if (writable) {
                    await closeQuietly(writable);
                }
                return toErrorResult(error);
            } finally {
                reader.releaseLock();
            }
        },

        async saveTextFile(opts: SaveTextFileOptions): Promise<FileStorageResult<{ handle?: unknown }>> {
            try {
                const picked = await getWritableHandle(deps, opts);
                if (!picked.ok) {
                    if (picked.canceled || picked.error !== 'Browser file save picker is not available') {
                        return picked;
                    }
                    return saveViaAnchorDownload(deps, opts);
                }

                const writable = await picked.handle.createWritable();
                await writable.write(new Blob([opts.text], {
                    type: opts.mimeType || 'text/plain;charset=utf-8',
                }));
                await writable.close();

                return {
                    ok: true,
                    handle: picked.handle,
                };
            } catch (error) {
                return toErrorResult(error);
            }
        },
    };
};

export const browserFileStorage = createBrowserFileStorage();
