/** Publishes an interrupted replacement snapshot only after its XML is complete. */
export type RecoveryDocumentInfo = {
    checkpointId?: string | null;
    savePath: string | null;
    exportHint: string | null;
    importSource: 'menu' | 'dragdrop' | 'unknown';
    origin: 'xml' | 'foreign' | 'unknown';
    dirty: boolean;
};
export type RecoveryFiles = {
    write(name: string, stream: ReadableStream<BlobPart>): Promise<void>;
    read(name: string): Promise<ReadableStream<Uint8Array> | null>;
    remove(name: string): Promise<void>;
};
export type DocumentRecoveryStorage = ReturnType<typeof createDocumentRecoveryStorage>;

const parseRecord = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let json = '', size = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > 16384) throw new Error('Document recovery record is oversized.');
            json += decoder.decode(next.value, { stream: true });
        }
        json += decoder.decode();
    } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
    const record = JSON.parse(json);
    const info = record?.info;
    const nullablePath = (value: unknown) => value === null || typeof value === 'string';
    const origin = (value: unknown) => ['xml', 'foreign', 'unknown'].includes(String(value));
    if (record?.version !== 1 || typeof record.id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(record.id)
        || !info || !nullablePath(info.savePath) || !nullablePath(info.exportHint)
        || !['menu', 'dragdrop', 'unknown'].includes(String(info.importSource))
        || !origin(info.origin) || typeof info.dirty !== 'boolean') {
        throw new Error('Document recovery record is invalid.');
    }
    if (info.checkpointId != null && (typeof info.checkpointId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(info.checkpointId))) {
        throw new Error('Document recovery checkpoint identity is invalid.');
    }
    if (record.committed != null && typeof record.committed !== 'boolean') throw new Error('Document recovery status is invalid.');
    return record as { version: 1; id: string; info: RecoveryDocumentInfo; committed?: boolean };
};

export const createDocumentRecoveryStorage = (files: RecoveryFiles) => {
    const readRecord = async () => {
        const stream = await files.read('pending.json');
        return stream ? parseRecord(stream) : null;
    };
    return {
        async capture(stream: ReadableStream<BlobPart>, info: RecoveryDocumentInfo) {
            let previous;
            try { previous = await readRecord(); }
            catch (error) { try { await stream.cancel(); } catch {} throw error; }
            const id = globalThis.crypto.randomUUID();
            let published = false;
            try {
                await files.write(`${id}.xml`, stream);
                const record = JSON.stringify({ version: 1, id, info });
                await files.write('pending.json', new ReadableStream({ start(c) { c.enqueue(record); c.close(); } }));
                published = true;
            } finally {
                if (!published) { try { await stream.cancel(); } catch {} try { await files.remove(`${id}.xml`); } catch {} }
            }
            if (previous) { try { await files.remove(`${previous.id}.xml`); } catch {} }
        },
        async load() {
            const record = await readRecord();
            if (!record || record.committed) return null;
            const stream = await files.read(`${record.id}.xml`);
            if (!stream) throw new Error('The interrupted document snapshot is missing.');
            return { stream, info: record.info };
        },
        async clear() {
            const record = await readRecord();
            if (!record) return;
            // A completed replacement must never resurrect an old document just
            // because deleting a temporary file failed. Commit the marker first.
            const completed = JSON.stringify({ ...record, committed: true });
            await files.write('pending.json', new ReadableStream({ start(c) { c.enqueue(completed); c.close(); } }));
            try { await files.remove('pending.json'); } catch {}
            try { await files.remove(`${record.id}.xml`); } catch {}
        },
    };
};
