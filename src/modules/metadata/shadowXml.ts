import * as fs from 'fs';
import * as path from 'path';

import type { VarXmlIndex } from './varXmlIndex';

const writeChunk = (ws: fs.WriteStream, chunk: Buffer | string): Promise<void> => {
    return new Promise((resolve, reject) => {
        const ok = ws.write(chunk, (err) => (err ? reject(err) : resolve()));
        if (!ok) ws.once('drain', resolve);
    });
};

const copyRange = async (
    fh: fs.promises.FileHandle,
    ws: fs.WriteStream,
    start: number,
    end: number,
    chunkSize = 64 * 1024
) => {
    let pos = start;
    const buf = Buffer.alloc(chunkSize);
    while (pos < end) {
        const toRead = Math.min(buf.length, end - pos);
        const { bytesRead } = await fh.read(buf, 0, toRead, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        await writeChunk(ws, buf.subarray(0, bytesRead));
    }
};

export const readFragmentUtf8 = async (filePath: string, start: number, end: number): Promise<string> => {
    const len = Math.max(0, end - start);
    const fh = await fs.promises.open(filePath, 'r');
    try {
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, start);
        return buf.toString('utf8');
    } finally {
        await fh.close();
    }
};

export const prefixXmlFragment = (xml: string, prefix: string): string => {
    const p = String(prefix || '');
    if (!p) return xml;
    // Prefix all element tag names that do not already have a namespace prefix.
    // Avoid touching processing instructions and comments.
    return String(xml || '').replace(/<\s*(\/?)([A-Za-z_][\w.-]*)(?=\b)/g, (m, slash, tag) => {
        if (!tag || typeof tag !== 'string') return m;
        if (tag.includes(':')) return m;
        if (tag === 'xml') return m;
        return `<${slash}${p}${tag}`;
    });
};

export type VarOverride = { xml: string; prefix: string };

export const rebuildShadowXml = async (params: {
    sourcePath: string;
    outPath: string;
    index: VarXmlIndex;
    overrides: Map<string, VarOverride>;
    shouldPause?: () => boolean;
    sleepMs?: (ms: number) => Promise<void>;
}) => {
    const { sourcePath, outPath, index, overrides } = params;
    const shouldPause = params.shouldPause ?? (() => false);
    const sleepMs = params.sleepMs ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));

    const stat = await fs.promises.stat(sourcePath);
    const size = stat.size;

    const entries = Array.from(index.vars.entries())
        .map(([name, e]) => ({ name, ...e }))
        .sort((a, b) => a.start - b.start);

    const tmpPath = `${outPath}.tmp`;
    await fs.promises.mkdir(path.dirname(outPath), { recursive: true });

    const rfh = await fs.promises.open(sourcePath, 'r');
    const ws = fs.createWriteStream(tmpPath, { encoding: 'utf8' });

    try {
        let cursor = 0;
        for (let i = 0; i < entries.length; i += 1) {
            const e = entries[i];
            if (e.start < cursor) continue;

            if (shouldPause()) {
                await sleepMs(200);
                i -= 1;
                continue;
            }

            await copyRange(rfh, ws, cursor, e.start);

            const ov = overrides.get(e.name);
            if (ov && ov.xml) {
                const frag = prefixXmlFragment(ov.xml, ov.prefix || e.prefix || '');
                await writeChunk(ws, frag);
            } else {
                await copyRange(rfh, ws, e.start, e.end);
            }

            cursor = e.end;
        }

        await copyRange(rfh, ws, cursor, size);
    } finally {
        await rfh.close();
        await new Promise<void>((resolve) => ws.end(() => resolve()));
    }

    await fs.promises.rename(tmpPath, outPath);
};
