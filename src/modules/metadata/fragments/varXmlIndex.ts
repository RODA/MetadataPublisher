/** Scans DDI XML byte ranges using the same markup rules as document loading. */
import * as fs from 'fs';
import { findXmlMarkupEnd, parseXmlAttributes } from '../io/xmlMarkup';

export type VarXmlIndexEntry = { start: number; end: number; prefix: string };
export type VarXmlIndex = {
    filePath: string;
    xmlns: string;
    vars: Map<string, VarXmlIndexEntry>;
    ready: boolean;
    error?: string;
    stop: () => void;
};

export const startVarXmlIndex = (filePath: string): VarXmlIndex => {
    const idx: VarXmlIndex = { filePath, xmlns: '', vars: new Map(), ready: false, stop: () => {} };
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    let stopped = false;
    let offset = 0;
    // Decode markup byte-for-byte to retain byte offsets, then decode complete
    // tags as UTF-8 for Unicode attribute values. Text is discarded immediately.
    let buffer = '';
    const stack: string[] = [];
    let capture: { name: string; start: number; prefix: string; depth: number } | undefined;
    const consume = (count: number) => { offset += count; buffer = buffer.slice(count); };
    const local = (name: string) => name.slice(name.lastIndexOf(':') + 1);
    const scan = () => {
        while (buffer && !stopped) {
            const start = buffer.indexOf('<');
            if (start < 0) { consume(buffer.length); return; }
            if (start > 0) consume(start);
            const end = findXmlMarkupEnd(buffer);
            if (end < 0) return;
            const token = new TextDecoder().decode(Uint8Array.from(buffer.slice(0, end), char => char.charCodeAt(0)));
            if (/^<[!?]/.test(token)) { consume(end); continue; }
            const closing = /^<\//.test(token);
            const name = /^<\/?\s*([^\s/>]+)/.exec(token)?.[1];
            if (!name) throw new Error('Invalid XML markup in variable index');
            if (closing) {
                if (stack.at(-1) !== name) throw new Error('Mismatched XML tag in variable index');
                if (capture && stack.length === capture.depth) {
                    idx.vars.set(capture.name, { start: capture.start, end: offset + end, prefix: capture.prefix });
                    capture = undefined;
                }
                stack.pop();
            } else {
                const selfClosing = /\/\s*>$/.test(token);
                const attrs = parseXmlAttributes(token.slice(token.indexOf(name) + name.length).replace(/\/?\s*>$/, ''));
                if (!stack.length && local(name) === 'codeBook') {
                    idx.xmlns = (token.match(/xmlns(?::[A-Za-z0-9_.-]+)?\s*=\s*(?:"[^"]*"|'[^']*')/g) || []).join(' ');
                }
                if (local(name) === 'var' && local(stack.at(-1) || '') === 'dataDscr' && attrs.name) {
                    const prefix = name.includes(':') ? name.slice(0, name.lastIndexOf(':') + 1) : '';
                    if (selfClosing) idx.vars.set(attrs.name, { start: offset, end: offset + end, prefix });
                    else capture = { name: attrs.name, start: offset, prefix, depth: stack.length + 1 };
                }
                if (!selfClosing) stack.push(name);
            }
            consume(end);
        }
    };
    stream.on('data', (chunk: Uint8Array | string) => {
        if (stopped) return;
        const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
        for (let start = 0; start < bytes.length; start += 32 * 1024) {
            buffer += String.fromCharCode(...bytes.subarray(start, start + 32 * 1024));
        }
        try { scan(); }
        catch (error) {
            idx.error = error instanceof Error ? error.message : String(error);
            stream.destroy();
        }
    });
    stream.on('error', error => { idx.error = error.message; idx.ready = true; });
    stream.on('close', () => { idx.ready = true; });
    stream.on('end', () => {
        if (!stopped && (buffer.includes('<') || stack.length || capture)) idx.error = 'Truncated XML in variable index';
        idx.ready = true;
    });
    idx.stop = () => { stopped = true; stream.destroy(); idx.ready = true; };
    return idx;
};
