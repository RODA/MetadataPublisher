import { EventEmitter } from '../../renderer/main/browserEvents';

const files = new Map<string, string | Uint8Array>();
const directories = new Set<string>(['/', '/tmp', '/virtual', '/home']);

type WriteHook = (path: string, data: string | Uint8Array) => void;
const writeHooks = new Set<WriteHook>();

const notifyWrite = (path: string, data: string | Uint8Array): void => {
    for (const hook of writeHooks) {
        try { hook(path, data); }
        catch (error) { console.error('fsMock write hook failed', error); }
    }
};

export const registerWriteHook = (hook: WriteHook): void => {
    writeHooks.add(hook);
};

export const existsSync = (p: string): boolean => {
    const normalized = normalizePath(p);
    return files.has(normalized) || directories.has(normalized);
};

const normalizePath = (p: string): string => {
    if (!p || p === '.') return '/';
    const parts: string[] = [];
    for (const part of String(p).replace(/\\/g, '/').split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            parts.pop();
            continue;
        }
        parts.push(part);
    }
    return `/${parts.join('/')}`;
};

const dirname = (p: string): string => {
    const normalized = normalizePath(p);
    if (normalized === '/') return '/';
    const index = normalized.lastIndexOf('/');
    return index <= 0 ? '/' : normalized.slice(0, index);
};

const ensureParentDirectories = (p: string): void => {
    let current = dirname(p);
    const pending: string[] = [];
    while (current && !directories.has(current)) {
        pending.push(current);
        current = dirname(current);
    }
    pending.reverse().forEach((dir) => directories.add(dir));
};

export const readFileSync = (p: string, options?: any): string | Uint8Array => {
    const normalized = normalizePath(p);
    const data = files.get(normalized);
    if (data === undefined) {
        const err = new Error(`ENOENT: no such file or directory, open '${p}'`);
        (err as any).code = 'ENOENT';
        throw err;
    }
    const encoding = typeof options === 'string' ? options : options?.encoding;
    if (encoding === 'utf8') {
        return typeof data === 'string' ? data : new TextDecoder().decode(data);
    }
    return typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
};

export const writeFileSync = (p: string, data: any): void => {
    const normalized = normalizePath(p);
    ensureParentDirectories(normalized);
    const owned = typeof data === 'string' ? data : new Uint8Array(data);
    files.set(normalized, owned);
    notifyWrite(normalized, owned);
};

export const mkdirSync = (p: string, options?: any): void => {
    const normalized = normalizePath(p);
    if (options?.recursive) {
        ensureParentDirectories(`${normalized}/.keep`);
    }
    directories.add(normalized);
};

export const renameSync = (src: string, dest: string): void => {
    const source = normalizePath(src);
    const target = normalizePath(dest);
    const val = files.get(source);
    if (val !== undefined) {
        ensureParentDirectories(target);
        files.set(target, val);
        files.delete(source);
        notifyWrite(target, val);
    } else {
        const err = new Error(`ENOENT: no such file or directory, rename '${src}' -> '${dest}'`);
        (err as any).code = 'ENOENT';
        throw err;
    }
};

export const unlinkSync = (p: string): void => {
    const normalized = normalizePath(p);
    if (!files.has(normalized)) {
        const err = new Error(`ENOENT: no such file or directory, unlink '${p}'`);
        (err as any).code = 'ENOENT';
        throw err;
    }
    files.delete(normalized);
};

export const statSync = (p: string): { size: number; isFile(): boolean; isDirectory(): boolean } => {
    const normalized = normalizePath(p);
    if (!files.has(normalized) && !directories.has(normalized)) {
        const err = new Error(`ENOENT: no such file or directory, stat '${p}'`);
        (err as any).code = 'ENOENT';
        throw err;
    }
    return {
        size: files.has(normalized) ? (typeof files.get(normalized) === 'string'
            ? new TextEncoder().encode(files.get(normalized) as string).byteLength
            : (files.get(normalized) as Uint8Array).byteLength) : 0,
        isFile() {
            return files.has(normalized);
        },
        isDirectory() {
            return directories.has(normalized);
        },
    };
};

export const constants = {
    R_OK: 4,
    W_OK: 2,
    F_OK: 0,
    X_OK: 1,
};

export const createReadStream = (p: string, options?: any) => {
    const emitter = new EventEmitter();
    const stream = emitter as any;
    stream.destroyed = false;
    stream.closed = false;
    stream.destroy = stream.close = () => {
        if (!stream.closed) {
            stream.destroyed = stream.closed = true;
            emitter.emit('close');
        }
        return stream;
    };
    const chunks = function* () {
        const raw = readFileSync(p);
        const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
        const size = Math.max(1, Number(options?.highWaterMark) || 64 * 1024);
        for (let start = 0; start < bytes.length && !stream.destroyed; start += size) {
            yield bytes.slice(start, start + size);
        }
    };
    stream[Symbol.asyncIterator] = async function* () {
        try { yield* chunks(); } finally { stream.destroy(); }
    };
    // Event consumers (the shared variable index) and async consumers (XML
    // loading/export) use the same byte chunks. Start after listeners attach.
    setTimeout(() => {
        if (!emitter.listenerCount('data') || stream.destroyed) return;
        try {
            const iterator = chunks();
            const pump = () => {
                if (stream.destroyed) return;
                try {
                    const next = iterator.next();
                    if (next.done) { emitter.emit('end'); stream.destroy(); }
                    else { emitter.emit('data', next.value); setTimeout(pump, 0); }
                } catch (error) { emitter.emit('error', error); stream.destroy(); }
            };
            pump();
        } catch (error) { emitter.emit('error', error); stream.destroy(); }
    }, 0);
    return emitter;
};

export const createWriteStream = (p: string, options?: any) => {
    const emitter = new EventEmitter();
    const chunks: Uint8Array[] = [];
    const stream = emitter as any;
    stream.destroyed = false;
    stream.closed = false;
    let ended = false;
    const encode = (chunk: any): Uint8Array => typeof chunk === 'string'
        ? new TextEncoder().encode(chunk) : new Uint8Array(chunk);

    stream.write = (chunk: any, encodingOrCallback?: any, callback?: (error?: Error) => void) => {
        const done = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback;
        if (ended || stream.destroyed) {
            const error = new Error('write after end');
            queueMicrotask(() => { done?.(error); emitter.emit('error', error); });
            return false;
        }
        chunks.push(encode(chunk));
        queueMicrotask(() => done?.());
        return true;
    };

    stream.end = (chunkOrCallback?: any, encodingOrCallback?: any, callback?: (error?: Error) => void) => {
        const done = typeof chunkOrCallback === 'function' ? chunkOrCallback
            : typeof encodingOrCallback === 'function' ? encodingOrCallback : callback;
        if (typeof chunkOrCallback !== 'function' && chunkOrCallback != null) chunks.push(encode(chunkOrCallback));
        ended = true;
        queueMicrotask(() => {
            if (stream.destroyed) { done?.(new Error('stream destroyed')); return; }
            try {
                if (options?.flags === 'wx' && existsSync(p)) throw new Error(`EEXIST: file already exists, open '${p}'`);
                const len = chunks.reduce((acc, c) => acc + c.length, 0);
                const buf = new Uint8Array(len);
                let offset = 0;
                for (const c of chunks) {
                    buf.set(c, offset);
                    offset += c.length;
                }
                writeFileSync(p, buf);
                done?.();
                emitter.emit('finish');
            } catch (error) {
                done?.(error);
                emitter.emit('error', error);
            } finally {
                stream.closed = true;
                stream.destroyed = true;
                emitter.emit('close');
            }
        });
        return stream;
    };

    stream.destroy = () => {
        if (stream.destroyed) return stream;
        stream.destroyed = true;
        stream.closed = true;
        chunks.length = 0;
        emitter.emit('close');
        return stream;
    };

    return emitter;
};

// Promises implementation
export const promises = {
    async stat(p: string) {
        return statSync(p);
    },
    async writeFile(p: string, data: any): Promise<void> {
        writeFileSync(p, data);
    },
    async readFile(p: string, options?: any): Promise<string | Uint8Array> {
        return readFileSync(p, options);
    },
    async mkdir(p: string, options?: any): Promise<void> {
        mkdirSync(p, options);
    },
    async copyFile(src: string, dest: string): Promise<void> {
        const data = readFileSync(src);
        writeFileSync(dest, data);
    },
    async rename(src: string, dest: string): Promise<void> {
        renameSync(src, dest);
    },
    async unlink(p: string): Promise<void> {
        unlinkSync(p);
    },
    async rm(p: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> {
        const normalized = normalizePath(p);
        if (files.has(normalized)) {
            files.delete(normalized);
            return;
        }
        if (!directories.has(normalized)) {
            if (options?.force) return;
            const err = new Error(`ENOENT: no such file or directory, rm '${p}'`);
            (err as any).code = 'ENOENT';
            throw err;
        }
        const prefix = `${normalized.replace(/\/$/, '')}/`;
        for (const filePath of Array.from(files.keys())) {
            if (filePath.startsWith(prefix)) files.delete(filePath);
        }
        for (const dirPath of Array.from(directories.keys())) {
            if (dirPath !== '/' && (dirPath === normalized || dirPath.startsWith(prefix))) {
                directories.delete(dirPath);
            }
        }
    },
    async access(p: string, mode?: number): Promise<void> {
        void mode;
        if (!existsSync(p)) {
            const err = new Error(`ENOENT: no such file or directory, access '${p}'`);
            (err as any).code = 'ENOENT';
            throw err;
        }
    },
    async open(p: string, flags: string) {
        if (flags !== 'r') throw new Error(`Unsupported virtual open flags: ${flags}`);
        // Open must fail immediately, before a writer starts a replacement.
        const raw = readFileSync(p);
        const data = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
        let closed = false;
        return {
            async read(buffer: Uint8Array, offset: number, length: number, position: number) {
                if (closed) throw new Error('File handle is closed');
                const chunk = data.subarray(position, position + length);
                buffer.set(chunk, offset);
                return { bytesRead: chunk.length, buffer };
            },
            async close() { closed = true; },
        };
    },
};
