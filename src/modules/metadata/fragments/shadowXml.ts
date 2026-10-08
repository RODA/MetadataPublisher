/** Reconstructs a shadow DDI document from source sections and edited variable fragments. */

import * as fs from 'fs';
import * as path from 'path';
import { writeStreamToPathAtomic } from '../../storage/atomicStreamFile';
import { streamFromChunks } from '../../storage/chunkStream';
import { findXmlMarkupEnd } from '../io/xmlMarkup';

import type { VarXmlIndex } from './varXmlIndex';

const readBytesAt = async (fh: fs.promises.FileHandle, length: number, start: number): Promise<Uint8Array> => {
    const bytes = new Uint8Array(length);
    let read = 0;
    while (read < length) {
        const { bytesRead } = await fh.read(bytes, read, length - read, start + read);
        if (!bytesRead) throw new Error('Unexpected end of source XML');
        read += bytesRead;
    }
    return bytes;
};

const readIndentAtOffset = async (fh: fs.promises.FileHandle, offset: number): Promise<string> => {
    if (offset <= 0) return '';
    const window = 8192;
    const start = Math.max(0, offset - window);
    const len = offset - start;
    if (len <= 0) return '';
    const s = new TextDecoder().decode(await readBytesAt(fh, len, start));
    const nl = s.lastIndexOf('\n');
    const linePrefix = nl >= 0 ? s.slice(nl + 1) : s;
    const m = linePrefix.match(/^[ \t]*/);
    return m ? m[0] : '';
};

const normalizeFragmentIndent = (xml: string, targetIndent: string): string => {
    // Normalize surrounding whitespace first; some transformed fragments may carry
    // extra leading indentation/newlines that would otherwise skew reindentation.
    const src = String(xml || '')
        .replace(/^[\s\r\n]*(?=<)/, '')
        .replace(/(?<=>)[\s\r\n]*$/, '');
    if (!src) return src;
    const hadTrailingNewline = /\r?\n\s*$/.test(src);
    const lines = src.replace(/\r\n/g, '\n').split('\n');
    const nonEmpty = lines.filter((ln) => ln.trim().length > 0);
    if (nonEmpty.length === 0) return src;
    const first = nonEmpty[0] ?? '';
    const firstMatch = first.match(/^[ \t]*/);
    const base = firstMatch ? firstMatch[0].length : 0;
    const out = lines.map((ln) => {
        if (!ln.length) return ln;
        const stripped = ln.startsWith(' '.repeat(base)) ? ln.slice(base) : ln.replace(/^[ \t]*/, '');
        // The leading indentation before <var ...> is already present in the copied source
        // range (cursor..e.start), so avoid re-adding it for line 1.
        if (ln === lines[0]) return stripped;
        return `${targetIndent}${stripped}`;
    });
    const joined = out.join('\n');
    return hadTrailingNewline ? `${joined}\n` : joined;
};

const copyRange = async function* (
    fh: fs.promises.FileHandle,
    start: number,
    end: number,
    chunkSize = 64 * 1024
) {
    let pos = start;
    const buf = new Uint8Array(chunkSize);
    while (pos < end) {
        const toRead = Math.min(buf.length, end - pos);
        const { bytesRead } = await fh.read(buf, 0, toRead, pos);
        if (!bytesRead) throw new Error('Unexpected end of source XML');
        pos += bytesRead;
        yield buf.slice(0, bytesRead);
    }
};

export const readFragmentUtf8 = async (filePath: string, start: number, end: number): Promise<string> => {
    const len = Math.max(0, end - start);
    const fh = await fs.promises.open(filePath, 'r');
    try {
        return new TextDecoder().decode(await readBytesAt(fh, len, start));
    } finally {
        await fh.close();
    }
};

export const prefixXmlFragment = (xml: string, prefix: string): string => {
    const p = String(prefix || '');
    if (!p) return xml;
    let remaining = String(xml || '');
    let result = '';
    while (remaining) {
        const start = remaining.indexOf('<');
        if (start < 0) return result + remaining;
        result += remaining.slice(0, start);
        remaining = remaining.slice(start);
        const end = findXmlMarkupEnd(remaining);
        if (end < 0) throw new Error('Truncated XML fragment');
        const token = remaining.slice(0, end);
        // CDATA, comments and processing instructions contain literal text;
        // apparent element tags inside them must retain their exact bytes.
        result += /^<[!?]/.test(token) ? token : token.replace(/^<\s*(\/?)([A-Za-z_][\w.:-]*)/, (match, slash, tag) =>
            tag.includes(':') ? match : `<${slash}${p}${tag}`);
        remaining = remaining.slice(end);
    }
    return result;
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

    await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
    const rfh = await fs.promises.open(sourcePath, 'r');
    const chunks = async function* (): AsyncGenerator<string | Uint8Array> {
        let cursor = 0;
        for (let i = 0; i < entries.length; i += 1) {
            const e = entries[i];
            if (e.start < cursor) continue;
            if (shouldPause()) {
                await sleepMs(200);
                i -= 1;
                continue;
            }
            yield* copyRange(rfh, cursor, e.start);
            const ov = overrides.get(e.name);
            if (ov && ov.xml) {
                const fragment = prefixXmlFragment(ov.xml, ov.prefix || e.prefix || '');
                const indent = await readIndentAtOffset(rfh, e.start);
                yield normalizeFragmentIndent(fragment, indent);
            } else {
                yield* copyRange(rfh, e.start, e.end);
            }
            cursor = e.end;
        }
        yield* copyRange(rfh, cursor, size);
    };
    try {
        await writeStreamToPathAtomic(streamFromChunks(chunks()), outPath, fs);
    } finally { await rfh.close(); }
};

type ShadowRebuildControllerDeps = {
    getSourcePath: () => string | null;
    getShadowPath: () => string | null;
    getIndex: () => VarXmlIndex | null;
    getOverrides: () => Map<string, VarOverride>;
    shouldPause: () => boolean;
    onResult?: (result: ShadowRebuildResult) => void;
};

export type ShadowRebuildResult = { ok: true } | { ok: false; error: string };

export const createShadowRebuildController = (deps: ShadowRebuildControllerDeps) => {
    let rebuildInFlight: Promise<ShadowRebuildResult> | null = null;
    let rebuildPending = false;
    let lastResult: ShadowRebuildResult | null = null;

    const rebuildFromState = async (): Promise<ShadowRebuildResult> => {
        const sourcePath = deps.getSourcePath();
        const shadowPath = deps.getShadowPath();
        const index = deps.getIndex();
        const overrides = deps.getOverrides();
        if (!sourcePath || !shadowPath || !index) {
            return { ok: false, error: 'missing-state' as const };
        }
        try {
            await rebuildShadowXml({
                sourcePath,
                outPath: shadowPath,
                index,
                overrides,
                shouldPause: deps.shouldPause,
            });
            return { ok: true as const };
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false as const, error: message };
        }
    };

    const schedule = () => {
        rebuildPending = true;
        if (rebuildInFlight) return rebuildInFlight;
        rebuildInFlight = (async () => {
            try {
                let result: ShadowRebuildResult = { ok: true };
                while (rebuildPending) {
                    rebuildPending = false;
                    result = await rebuildFromState();
                    lastResult = result;
                    try { deps.onResult?.(result); } catch {}
                }
                return result;
            } finally {
                rebuildInFlight = null;
            }
        })();
        return rebuildInFlight;
    };

    return {
        getLastResult: () => lastResult,
        rebuildFromState,
        schedule,
        waitForIdle: () => rebuildInFlight ?? Promise.resolve(lastResult ?? { ok: true as const }),
    };
};
