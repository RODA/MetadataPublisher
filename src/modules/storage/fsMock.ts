import { EventEmitter } from 'events';

const files = new Map<string, string | Uint8Array>();
const directories = new Set<string>(['/', '/tmp', '/virtual', '/home']);

type WriteHook = (path: string, data: string | Uint8Array) => void;
const writeHooks = new Set<WriteHook>();

export const registerWriteHook = (hook: WriteHook): void => {
    writeHooks.add(hook);
};

export const existsSync = (p: string): boolean => {
    return files.has(p) || directories.has(normalizePath(p));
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
    return typeof data === 'string' ? new TextEncoder().encode(data) : data;
};

export const writeFileSync = (p: string, data: any): void => {
    const normalized = normalizePath(p);
    ensureParentDirectories(normalized);
    files.set(normalized, data);
    for (const hook of writeHooks) {
        try {
            hook(normalized, data);
        } catch (e) {
            console.error('fsMock write hook failed', e);
        }
    }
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

export const statSync = (p: string): { isDirectory(): boolean } => {
    const normalized = normalizePath(p);
    if (!files.has(normalized) && !directories.has(normalized)) {
        const err = new Error(`ENOENT: no such file or directory, stat '${p}'`);
        (err as any).code = 'ENOENT';
        throw err;
    }
    return {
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

    // XML loading consumes Node streams through async iteration. Keep the
    // event-emitter surface for legacy callers and expose the same bytes to
    // `for await` consumers used by the incremental parser.
    (emitter as any)[Symbol.asyncIterator] = async function* () {
        yield readFileSync(p);
    };

    // Defer emitting data events until next tick so listeners can register
    setTimeout(() => {
        try {
            const data = readFileSync(p);
            emitter.emit('data', data);
            emitter.emit('end');
        } catch (err) {
            emitter.emit('error', err);
        }
    }, 0);

    return emitter;
};

export const createWriteStream = (p: string, options?: any) => {
    const emitter = new EventEmitter();
    const chunks: any[] = [];

    (emitter as any).write = (chunk: any) => {
        chunks.push(chunk);
        return true;
    };

    (emitter as any).end = (chunk?: any) => {
        if (chunk) chunks.push(chunk);

        let finalData: Uint8Array | string;
        if (chunks.length > 0 && typeof chunks[0] === 'string') {
            finalData = chunks.join('');
        } else {
            const len = chunks.reduce((acc, c) => acc + c.length, 0);
            const buf = new Uint8Array(len);
            let offset = 0;
            for (const c of chunks) {
                buf.set(c, offset);
                offset += c.length;
            }
            finalData = buf;
        }

        writeFileSync(p, finalData);
        emitter.emit('finish');
        emitter.emit('close');
    };

    return emitter;
};

// Promises implementation
export const promises = {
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
        if (!existsSync(p)) {
            const err = new Error(`ENOENT: no such file or directory, access '${p}'`);
            (err as any).code = 'ENOENT';
            throw err;
        }
    },
    async open(p: string, flags: string) {
        return {
            async read(buffer: Uint8Array, offset: number, length: number, position: number) {
                const raw = readFileSync(p);
                const data = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
                const chunk = data.subarray(position, position + length);
                buffer.set(chunk, offset);
                return { bytesRead: chunk.length, buffer };
            },
            async close() {},
        };
    },
};
