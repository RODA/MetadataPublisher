/** Scans DDI XML byte ranges so variable fragments can be read without parsing the full file. */

import * as fs from 'fs';
export type VarXmlIndexEntry = {
    start: number; // byte offset inclusive
    end: number;   // byte offset exclusive
    prefix: string; // "" or "ddi:" etc (includes trailing colon when present)
};

export type VarXmlIndex = {
    filePath: string;
    xmlns: string;
    vars: Map<string, VarXmlIndexEntry>;
    ready: boolean;
    error?: string;
    stop: () => void;
};

const extractXmlnsFromTag = (tag: string): string => {
    // Keep xmlns attributes as-is so the fragment can be parsed standalone later.
    const re = /xmlns(:[A-Za-z0-9_.-]+)?\s*=\s*(['"])(.*?)\2/g;
    const parts: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(tag)) !== null) {
        parts.push(m[0]);
    }
    return parts.join(' ');
};

export const startVarXmlIndex = (filePath: string): VarXmlIndex => {
    const idx: VarXmlIndex = {
        filePath,
        xmlns: '',
        vars: new Map(),
        ready: false,
        stop: () => {
            try { stream?.close(); } catch {}
        },
    };

    let stream: fs.ReadStream | null = null;
    let stopped = false;

    // State machine for scanning <var ...> ... </var> blocks in byte space.
    let fileOffset = 0; // bytes processed so far
    let buf: Uint8Array<ArrayBufferLike> = new Uint8Array(0);

    // Root <codeBook ...> start tag capture (for xmlns).
    let codebookTagBuf = '';
    let haveCodebookTag = false;

    // Current var capture
    let capturing = false;
    let captureName: string | null = null;
    let captureStartOffset = 0;
    let capturePrefix = '';

    const ensureLatin1 = () => {
        // XML markup is ASCII. Decode byte-for-byte so character indexes stay
        // identical to file offsets without depending on Node's global Buffer
        // (which is deliberately absent in the browser portal).
        let text = '';
        const chunkSize = 32 * 1024;
        for (let offset = 0; offset < buf.length; offset += chunkSize) {
            text += String.fromCharCode(...buf.subarray(offset, offset + chunkSize));
        }
        return text;
    };

    const appendBytes = (left: Uint8Array, right: Uint8Array): Uint8Array => {
        const combined = new Uint8Array(left.length + right.length);
        combined.set(left, 0);
        combined.set(right, left.length);
        return combined;
    };

    const consumePrefix = (n: number) => {
        buf = buf.subarray(n);
        fileOffset += n;
    };

    const scan = () => {
        if (stopped) return;
        const s = ensureLatin1();

        // 1) Root <codeBook ...> xmlns capture (best-effort; only once).
        if (!haveCodebookTag) {
            const m = s.match(/<([A-Za-z0-9_.-]+:)?codeBook\b/);
            if (m && typeof m.index === 'number') {
                const start = m.index;
                const gt = s.indexOf('>', start);
                if (gt !== -1) {
                    const tag = s.slice(start, gt + 1);
                    idx.xmlns = extractXmlnsFromTag(tag);
                    haveCodebookTag = true;
                } else {
                    // Buffer more until the end of the start tag.
                    codebookTagBuf = s.slice(start);
                }
            } else if (codebookTagBuf) {
                const gt2 = codebookTagBuf.indexOf('>');
                if (gt2 !== -1) {
                    const tag = codebookTagBuf.slice(0, gt2 + 1);
                    idx.xmlns = extractXmlnsFromTag(tag);
                    haveCodebookTag = true;
                    codebookTagBuf = '';
                }
            }
        }

        // 2) Capture vars
        if (!capturing) {
            const reStart = /<([A-Za-z0-9_.-]+:)?var\b/g;
            const m = reStart.exec(s);
            if (!m || typeof m.index !== 'number') return;

            const startIdx = m.index;
            const gt = s.indexOf('>', startIdx);
            if (gt === -1) return; // need more bytes

            const startTag = s.slice(startIdx, gt + 1);
            const mName = startTag.match(/\bname\s*=\s*(['"])(.*?)\1/);
            if (!mName) {
                // Skip this <var> without a name attribute (unexpected).
                consumePrefix(gt + 1);
                return;
            }

            capturing = true;
            captureName = mName[2];
            captureStartOffset = fileOffset + startIdx;
            capturePrefix = (m[1] && typeof m[1] === 'string') ? m[1] : '';
            // Consume all bytes before startIdx, but keep from startIdx in buffer for end matching.
            // Consume all bytes before startIdx, but keep from startIdx in buffer for end matching.
            consumePrefix(startIdx);
            return;
        }

        // capturing == true
        const reEnd = /<\/([A-Za-z0-9_.-]+:)?var\s*>/g;
        const mEnd = reEnd.exec(s);
        if (!mEnd || typeof mEnd.index !== 'number') return;

        const endIdx = mEnd.index;
        const endLen = mEnd[0].length;
        const endPos = endIdx + endLen;

        // At this point, buf contains bytes starting from the <var ...> tag.
        // We have already hashed everything currently in buf (from start) each time we entered capturing.
        // But as chunks arrived, we haven't been incrementally hashing. So: hash the full buffer now is wrong.
        // Fix: during capturing, hash all new incoming bytes in the stream handler.

        // Record this var entry using byte offsets; end is exclusive.
        const start = captureStartOffset;
        const end = fileOffset + endPos;
        if (captureName) {
            idx.vars.set(captureName, { start, end, prefix: String(capturePrefix || '') });
        }

        // Reset capture state.
        capturing = false;
        captureName = null;
        captureStartOffset = 0;
        capturePrefix = '';

        // Consume through the end tag.
        consumePrefix(endPos);
    };

    stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    stream.on('data', (chunk: Uint8Array | string) => {
        if (stopped) return;
        const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk);
        buf = appendBytes(buf, bytes);
        // Prevent unbounded memory; keep a sliding window.
        if (buf.length > 8 * 1024 * 1024) {
            // If we’re not capturing, we can safely drop the prefix.
            if (!capturing) {
                const drop = buf.length - (2 * 1024 * 1024);
                consumePrefix(drop);
            }
        }
        try {
            // Iterate until no more progress.
            const before = fileOffset;
            for (let i = 0; i < 1000; i += 1) {
                const off0 = fileOffset;
                scan();
                if (fileOffset === off0) break;
            }
            if (fileOffset < before) fileOffset = before;
        } catch (e) {
            idx.error = e instanceof Error ? e.message : String(e);
            try { stream?.close(); } catch {}
        }
    });
    stream.on('error', (err) => {
        idx.error = err instanceof Error ? err.message : String(err);
        idx.ready = true;
    });
    stream.on('close', () => {
        idx.ready = true;
    });
    stream.on('end', () => {
        idx.ready = true;
    });

    idx.stop = () => {
        stopped = true;
        try { stream?.close(); } catch {}
    };

    return idx;
};
