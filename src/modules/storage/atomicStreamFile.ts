/** Publishes streamed files atomically through native or virtual filesystem adapters. */
import { createAtomicFileTempPath } from './atomicFilePath';

type FileWriter = {
    closed: boolean;
    destroyed: boolean;
    write(chunk: string | Uint8Array, callback: (error?: Error | null) => void): unknown;
    end(callback: (error?: Error | null) => void): unknown;
    destroy(): unknown;
    on(event: 'error', callback: (error: Error) => void): unknown;
    off(event: 'error', callback: (error: Error) => void): unknown;
    once(event: 'close', callback: () => void): unknown;
};
type AtomicFileSystem = {
    createWriteStream(path: string, options: { flags: string }): FileWriter;
    promises: { rename(source: string, target: string): Promise<void>; unlink(path: string): Promise<void> };
};

const writeStreamChunk = async (writer: FileWriter, value: BlobPart | Uint8Array): Promise<void> => {
    let chunk: string | Uint8Array;
    if (typeof value === 'string') {
        chunk = value;
    } else if (value instanceof Blob) {
        chunk = new Uint8Array(await value.arrayBuffer());
    } else if (value instanceof ArrayBuffer) {
        chunk = new Uint8Array(value).slice();
    } else if (ArrayBuffer.isView(value)) {
        chunk = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    } else {
        chunk = String(value);
    }

    await new Promise<void>((resolve, reject) => {
        writer.write(chunk, (error) => error ? reject(error) : resolve());
    });
};

const destroyWriteStreamAndWait = async (writer: FileWriter): Promise<void> => {
    if (writer.closed) return;

    await new Promise<void>((resolve) => {
        writer.once('close', () => resolve());
        if (!writer.destroyed) {
            writer.destroy();
        }
    });
};

export const writeStreamToPathAtomic = async (
    stream: ReadableStream<BlobPart | Uint8Array>,
    outPath: string,
    fs: AtomicFileSystem,
): Promise<void> => {
    const tmpPath = createAtomicFileTempPath(outPath);
    const reader = stream.getReader();
    const writer = fs.createWriteStream(tmpPath, { flags: 'wx' });
    let writerError: Error | null = null;
    let reportWriteFailure!: (error: Error) => void;
    const writeFailure = new Promise<Error>(resolve => { reportWriteFailure = resolve; });
    const onWriterError = (error: Error) => {
        writerError = error;
        reportWriteFailure(error);
    };
    writer.on('error', onWriterError);
    let completed = false;
    try {
        while (true) {
            if (writerError) throw writerError;
            const next = await Promise.race([
                reader.read(),
                writeFailure.then(error => { throw error; }),
            ]);
            if (next.done) break;
            if (writerError) throw writerError;
            await writeStreamChunk(writer, next.value);
            if (writerError) throw writerError;
        }
        if (writerError) throw writerError;
        await new Promise<void>((resolve, reject) => {
            writer.end((error?: Error | null) => error ? reject(error) : resolve());
        });
        if (!writer.closed) await new Promise<void>(resolve => writer.once('close', resolve));
        if (writerError) throw writerError;
        await fs.promises.rename(tmpPath, outPath);
        completed = true;
    } finally {
        if (!completed) {
            try { await reader.cancel(); } catch {}
            await destroyWriteStreamAndWait(writer);
            try { await fs.promises.unlink(tmpPath); } catch {}
        }
        writer.off('error', onWriterError);
        reader.releaseLock();
    }
};

