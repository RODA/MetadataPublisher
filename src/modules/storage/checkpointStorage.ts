/** Stores rollback bytes outside the runtime, reopening them for each recovery attempt. */
import { streamFromChunks } from './chunkStream';
import { writeBrowserFile } from './browserFileWriter';

export type CheckpointBytes = {
    id?: string;
    open(): Promise<ReadableStream<Uint8Array>>;
    dispose(): Promise<void>;
};
export type CheckpointStorage = {
    discard?: (id: string) => Promise<void>;
    capture(stream: ReadableStream<Uint8Array>): Promise<CheckpointBytes>;
};

// Used by integrations without durable storage. Refuse an oversized replacement
// before changing the active dataset rather than growing memory without a bound.
export const createMemoryCheckpointStorage = (limit = 8 * 1024 * 1024): CheckpointStorage => ({
    async capture(stream) {
        const chunks: Uint8Array[] = [];
        const reader = stream.getReader();
        let size = 0;
        let completed = false;
        try {
            while (true) {
                const next = await reader.read();
                if (next.done) break;
                size += next.value.byteLength;
                if (size > limit) throw new Error('This dataset requires temporary file storage for safe replacement.');
                chunks.push(next.value.slice());
            }
            completed = true;
        } finally {
            if (!completed) { try { await reader.cancel(); } catch {} }
            reader.releaseLock();
        }
        let disposed = false;
        return {
            async open() {
                if (disposed) throw new Error('Dataset checkpoint has been released.');
                return streamFromChunks((async function* () {
                    for (const chunk of chunks) yield chunk.slice();
                })());
            },
            async dispose() { disposed = true; chunks.length = 0; },
        };
    },
});

export const createBrowserCheckpointStorage = (
    getRoot: (() => Promise<FileSystemDirectoryHandle>) | undefined =
        typeof navigator !== 'undefined' && navigator.storage?.getDirectory
            ? () => navigator.storage.getDirectory() : undefined,
): CheckpointStorage => {
    if (!getRoot) return createMemoryCheckpointStorage();
    const discard = async (id: string) => {
        if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid checkpoint identity.');
        const dir = await (await getRoot()).getDirectoryHandle('metadata-publisher-checkpoints', { create: true });
        try { await dir.removeEntry(id); }
        catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
    };
    return {
        discard,
        async capture(stream) {
            let directory: FileSystemDirectoryHandle | undefined;
            let fileName: string | undefined;
            try {
                directory = await (await getRoot()).getDirectoryHandle('metadata-publisher-checkpoints', { create: true });
                fileName = globalThis.crypto.randomUUID();
                const handle = await directory.getFileHandle(fileName, { create: true });
                await writeBrowserFile(handle, stream.pipeThrough(new TransformStream<Uint8Array, BlobPart>({
                    transform(chunk, controller) { controller.enqueue(chunk.slice()); },
                })));
                const ownedDirectory = directory;
                const ownedName = fileName;
                let disposed = false;
                return {
                    id: ownedName,
                    async open() {
                        if (disposed) throw new Error('Dataset checkpoint has been released.');
                        return (await handle.getFile()).stream();
                    },
                    async dispose() {
                        if (disposed) return;
                        await ownedDirectory.removeEntry(ownedName);
                        disposed = true;
                    },
                };
            } catch (error) {
                try { await stream.cancel(); } catch {}
                if (directory && fileName) { try { await directory.removeEntry(fileName); } catch {} }
                // Never silently fall back to memory after a permission/quota failure.
                throw error;
            }
        },
    };
};
