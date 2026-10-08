/** Commits a selected browser file only after every source chunk is written. */
export type BrowserWritableFile = {
    write(data: BlobPart): Promise<void>;
    close(): Promise<void>;
    abort?: () => Promise<void>;
};
export type BrowserWritableHandle = { createWritable(): Promise<BrowserWritableFile> };

export const writeBrowserFile = async (
    handle: BrowserWritableHandle, source: ReadableStream<BlobPart>,
): Promise<void> => {
    const reader = source.getReader();
    let writable: BrowserWritableFile | undefined;
    let completed = false;
    try {
        writable = await handle.createWritable();
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            await writable.write(next.value);
        }
        await writable.close();
        completed = true;
    } catch (error) {
        // Closing after a source/write failure would commit the partial file.
        try { await writable?.abort?.(); } catch {}
        throw error;
    } finally {
        if (!completed) { try { await reader.cancel(); } catch {} }
        reader.releaseLock();
    }
};
