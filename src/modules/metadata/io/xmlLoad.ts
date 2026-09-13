/** Loads DDI XML through indexed, shadow, and backend-assisted paths. */

import * as fs from 'fs';
import type { JsonValue } from '../dditree.types';
import {
    classifyDdiLanguageEvidence,
    type DdiLanguageEvidence,
    type DdiLanguageProfile,
} from '../language/ddiLanguageProfile';
import {
    scopeForDdiPath,
    translationGroupPathForDdiText,
    translationPolicyForDdiText,
} from '../language/ddiLanguageEvidenceFromTree';

type NodeLike = {
    name: string;
    attributes?: Record<string, string>;
    children?: NodeLike[];
    value?: string;
    dataset_missing?: boolean;
};

export type ParsedCodebookXml = {
    tree: JsonValue | null;
    embeddedB64: string | null;
    languages: string[];
    languageProfile?: DdiLanguageProfile;
};

export type ParseCodebookXmlOptions = {
    onEmbeddedBase64Chunk?: (chunk: string) => Promise<void> | void;
};

const localName = (name: string): string => {
    const value = String(name || '').trim();
    const index = value.indexOf(':');
    return index >= 0 ? value.slice(index + 1) : value;
};

const decodeXml = (value: string): string => {
    return String(value || '')
        .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#([0-9]+);/g, (_match, decimal) => String.fromCodePoint(parseInt(decimal, 10)))
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
};

const parseAttrs = (openTag: string): Record<string, string> => {
    const out: Record<string, string> = {};
    const pattern = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let match: RegExpExecArray | null = null;
    while ((match = pattern.exec(openTag)) !== null) {
        const key = String(match[1] || '');
        const value = decodeXml((match[3] ?? match[4] ?? '').trim());
        out[key] = value;
    }
    return out;
};

const findMarkupEnd = (buffer: string): number => {
    if (buffer.startsWith('<!--')) {
        const index = buffer.indexOf('-->');
        return index >= 0 ? index + 3 : -1;
    }
    if (buffer.startsWith('<![CDATA[')) {
        const index = buffer.indexOf(']]>');
        return index >= 0 ? index + 3 : -1;
    }
    if (buffer.startsWith('<?')) {
        const index = buffer.indexOf('?>');
        return index >= 0 ? index + 2 : -1;
    }

    let quote = '';
    let subsetDepth = 0;
    for (let index = 1; index < buffer.length; index += 1) {
        const char = buffer[index];
        if (quote) {
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === '[') {
            subsetDepth += 1;
            continue;
        }
        if (char === ']' && subsetDepth > 0) {
            subsetDepth -= 1;
            continue;
        }
        if (char === '>' && subsetDepth === 0) {
            return index + 1;
        }
    }
    return -1;
};

class IncrementalCodebookParser {
    private buffer = '';
    private stack: NodeLike[] = [];
    private root: NodeLike | null = null;
    private skipDepth = 0;
    private captureEmbedded = false;
    private embeddedChunks: string[] = [];
    private sawEmbedded = false;
    private failed = false;
    private languages: string[] = [];
    private languageKeys = new Set<string>();
    private evidence: DdiLanguageEvidence[] = [];
    private evidenceStack: Array<{
        name: string;
        path: string;
        effectiveLanguage: string | null;
        explicitLanguage: boolean;
        anchor: string | null;
        directText: string[];
        categoryValue: string;
        payload: boolean;
        isTranslated?: boolean;
        isTranslatable?: boolean;
        translationSourceLanguages: string[];
        translationDate: string | null;
    }> = [];
    private evidenceOccurrences = new Map<string, number>();
    private declaredRootLanguage: string | null = null;

    constructor(private options: ParseCodebookXmlOptions = {}) {}

    async write(chunk: string): Promise<void> {
        if (this.failed || !chunk) return;
        this.buffer += chunk;
        await this.consume(false);
    }

    async finish(): Promise<ParsedCodebookXml> {
        if (!this.failed) {
            await this.consume(true);
        }
        if (this.failed || !this.root) {
            return { tree: null, embeddedB64: null, languages: [] };
        }

        const embeddedB64 = !this.options.onEmbeddedBase64Chunk && this.embeddedChunks.length
            ? this.embeddedChunks.join('')
            : null;
        this.root.name = 'codeBook';
        this.root.dataset_missing = !this.sawEmbedded;
        return {
            tree: this.root as unknown as JsonValue,
            embeddedB64,
            languages: [...this.languages],
            languageProfile: classifyDdiLanguageEvidence(this.evidence, {
                declaredRootLanguage: this.declaredRootLanguage,
            }),
        };
    }

    private async consume(final: boolean): Promise<void> {
        while (this.buffer) {
            const openIndex = this.buffer.indexOf('<');
            if (openIndex < 0) {
                if (final) {
                    await this.handleText(this.buffer);
                    this.buffer = '';
                }
                return;
            }

            if (openIndex > 0) {
                await this.handleText(this.buffer.slice(0, openIndex));
                this.buffer = this.buffer.slice(openIndex);
                continue;
            }

            const end = findMarkupEnd(this.buffer);
            if (end < 0) {
                if (final) this.failed = true;
                return;
            }

            const markup = this.buffer.slice(0, end);
            this.buffer = this.buffer.slice(end);
            await this.handleMarkup(markup);
            if (this.failed) return;
        }
    }

    private async handleText(text: string): Promise<void> {
        if (!text) return;
        const evidenceFrame = this.evidenceStack[this.evidenceStack.length - 1];
        if (evidenceFrame && !evidenceFrame.payload) {
            const decoded = decodeXml(text);
            if (decoded) evidenceFrame.directText.push(decoded);
        }
        if (this.skipDepth > 0) {
            if (this.captureEmbedded) {
                const compact = text.replace(/\s+/g, '');
                if (compact) {
                    this.sawEmbedded = true;
                    if (this.options.onEmbeddedBase64Chunk) {
                        await this.options.onEmbeddedBase64Chunk(compact);
                    } else {
                        this.embeddedChunks.push(compact);
                    }
                }
            }
            return;
        }

        const current = this.stack[this.stack.length - 1];
        if (!current) return;
        const value = decodeXml(text).trim();
        if (!value) return;
        current.value = current.value ? `${current.value}${value}` : value;
    }

    private async handleMarkup(markup: string): Promise<void> {
        if (markup.startsWith('<!--') || markup.startsWith('<?') || /^<!DOCTYPE/i.test(markup)) {
            return;
        }
        if (markup.startsWith('<![CDATA[')) {
            await this.handleText(markup.slice(9, -3));
            return;
        }
        if (markup.startsWith('</')) {
            this.closeEvidenceFrame();
            this.handleCloseTag();
            return;
        }
        if (markup.startsWith('<!')) return;

        const selfClosing = /\/\s*>$/.test(markup);
        const inner = markup.slice(1, markup.length - (selfClosing ? 2 : 1)).trim();
        if (!inner) return;
        const separator = inner.search(/\s/);
        const rawName = separator >= 0 ? inner.slice(0, separator) : inner;
        const attrsRaw = separator >= 0 ? inner.slice(separator + 1) : '';
        const name = localName(rawName);

        const attrs = parseAttrs(attrsRaw);
        const attrValue = (expected: string): string | undefined => {
            const key = Object.keys(attrs).find((candidate) => (
                candidate.toLowerCase() === expected.toLowerCase()
            ));
            return key === undefined ? undefined : attrs[key];
        };
        const booleanAttr = (expected: string): boolean | undefined => {
            const value = attrValue(expected);
            if (value === undefined || !value.trim()) return undefined;
            return /^(?:true|1)$/iu.test(value.trim());
        };
        const languageEntry = Object.entries(attrs).find(([key]) => key.toLowerCase() === 'xml:lang');
        const language = String(languageEntry?.[1] ?? '').trim();
        const languageKey = language.toLowerCase();
        if (language && !this.languageKeys.has(languageKey)) {
            this.languageKeys.add(languageKey);
            this.languages.push(language);
        }

        const parentEvidence = this.evidenceStack[this.evidenceStack.length - 1];
        const declarationEntry = Object.entries(attrs).find(([key]) => {
            const normalized = key.toLowerCase();
            return normalized === 'xml:lang' || normalized === 'xml-lang' || normalized.endsWith('}lang');
        });
        const declarationPresent = !!declarationEntry;
        const declarationValue = String(declarationEntry?.[1] ?? '').trim();
        const effectiveLanguage = declarationPresent
            ? (declarationValue || null)
            : (parentEvidence?.effectiveLanguage ?? null);
        const normalizedElement = name.toLowerCase();
        const nodeId = String(attrs.ID ?? attrs.id ?? '').trim();
        const nodeName = String(attrs.name ?? '').trim();
        const anchor = nodeId
            || (normalizedElement === 'var' && nodeName ? `var:${nodeName}` : null)
            || parentEvidence?.anchor
            || null;
        const path = parentEvidence ? `${parentEvidence.path}/${name}` : name;
        const evidenceFrame = {
            name,
            path,
            effectiveLanguage,
            explicitLanguage: declarationPresent && !!declarationValue,
            anchor,
            directText: [] as string[],
            categoryValue: '',
            isTranslated: booleanAttr('isTranslated'),
            isTranslatable: booleanAttr('isTranslatable'),
            translationSourceLanguages: String(attrValue('translationSourceLanguage') ?? '')
                .trim()
                .split(/\s+/u)
                .filter(Boolean),
            translationDate: String(attrValue('translationDate') ?? '').trim() || null,
            payload: normalizedElement === 'notes'
                && String(attrs.ID ?? attrs.id ?? '').trim().toLowerCase() === 'rawdata'
                && String(attrs.subject ?? '').trim().toLowerCase().includes('serialized gzip'),
        };
        if (!parentEvidence && declarationValue) this.declaredRootLanguage = declarationValue;
        this.evidenceStack.push(evidenceFrame);
        if (selfClosing) this.closeEvidenceFrame();

        if (this.skipDepth > 0) {
            if (!selfClosing) this.skipDepth += 1;
            return;
        }

        const normalizedName = name.toLowerCase();
        const id = String(attrs.ID ?? attrs.id ?? '').trim().toLowerCase();
        const subject = String(attrs.subject ?? '').trim().toLowerCase();
        const rawDataNote = normalizedName === 'notes'
            && id === 'rawdata'
            && subject.includes('serialized gzip');

        if (normalizedName === 'datadscr' || rawDataNote) {
            if (!selfClosing) {
                this.skipDepth = 1;
                this.captureEmbedded = rawDataNote;
            }
            return;
        }

        const node: NodeLike = { name };
        if (Object.keys(attrs).length) node.attributes = attrs;
        if (!this.root) this.root = node;
        const parent = this.stack[this.stack.length - 1];
        if (parent) {
            if (!parent.children) parent.children = [];
            parent.children.push(node);
        }
        if (!selfClosing) this.stack.push(node);
    }

    private handleCloseTag(): void {
        if (this.skipDepth > 0) {
            this.skipDepth -= 1;
            if (this.skipDepth === 0) this.captureEmbedded = false;
            return;
        }
        if (this.stack.length) this.stack.pop();
    }

    private closeEvidenceFrame(): void {
        const frame = this.evidenceStack.pop();
        if (!frame) return;
        const text = frame.directText.join(' ').replace(/\s+/gu, ' ').trim();
        const element = frame.name;
        const policy = text && !frame.payload
            ? translationPolicyForDdiText(element, frame.path)
            : null;
        const parent = this.evidenceStack[this.evidenceStack.length - 1];
        if (text && element.toLowerCase() === 'catvalu' && parent?.name.toLowerCase() === 'catgry') {
            parent.categoryValue = text;
        }
        if (!text || !policy) return;
        const parentName = parent?.name.toLowerCase() ?? '';
        const discriminator = element.toLowerCase() === 'labl' && parentName === 'catgry'
            ? `category=${parent?.categoryValue ?? ''}`
            : '';
        const groupPath = translationGroupPathForDdiText(element, frame.path);
        const base = [groupPath, frame.anchor ?? '', discriminator].join('|');
        const occurrenceKey = `${base}|${frame.effectiveLanguage ?? ''}`;
        const occurrence = (this.evidenceOccurrences.get(occurrenceKey) ?? 0) + 1;
        this.evidenceOccurrences.set(occurrenceKey, occurrence);
        this.evidence.push({
            groupKey: `${base}|${occurrence}`,
            path: frame.path,
            scope: scopeForDdiPath(frame.path),
            language: frame.effectiveLanguage,
            text,
            policy,
            explicitLanguage: frame.explicitLanguage,
            likelyLocalizedFragment: element.toLowerCase() === 'labl' && parentName === 'catgry',
            isTranslated: frame.isTranslated,
            isTranslatable: frame.isTranslatable,
            translationSourceLanguages: frame.translationSourceLanguages,
            translationDate: frame.translationDate,
        });
    }
}

const parseDecodedChunks = async (
    chunks: AsyncIterable<string>,
    options: ParseCodebookXmlOptions = {}
): Promise<ParsedCodebookXml> => {
    const parser = new IncrementalCodebookParser(options);
    for await (const chunk of chunks) {
        await parser.write(chunk);
    }
    return await parser.finish();
};

const webStreamTextChunks = async function* (
    stream: ReadableStream<Uint8Array | string>
): AsyncGenerator<string> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            yield typeof next.value === 'string'
                ? next.value
                : decoder.decode(next.value, { stream: true });
        }
        const tail = decoder.decode();
        if (tail) yield tail;
    } finally {
        reader.releaseLock();
    }
};

const nodeStreamTextChunks = async function* (
    stream: fs.ReadStream
): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
        yield decoder.decode(chunk as Uint8Array, { stream: true });
    }
    const tail = decoder.decode();
    if (tail) yield tail;
};

export const readTextFromStream = async (
    stream: ReadableStream<Uint8Array | string>
): Promise<string> => {
    const chunks: string[] = [];
    for await (const chunk of webStreamTextChunks(stream)) {
        chunks.push(chunk);
    }
    return chunks.join('');
};

export const parseCodebookXmlJsFromText = async (
    xmlText: string,
    options: ParseCodebookXmlOptions = {}
): Promise<ParsedCodebookXml> => {
    try {
        const parser = new IncrementalCodebookParser(options);
        await parser.write(xmlText.charCodeAt(0) === 0xfeff ? xmlText.slice(1) : xmlText);
        return await parser.finish();
    } catch {
        return { tree: null, embeddedB64: null, languages: [] };
    }
};

export const parseCodebookXmlJsFromStream = async (
    stream: ReadableStream<Uint8Array | string>,
    options: ParseCodebookXmlOptions = {}
): Promise<ParsedCodebookXml> => {
    try {
        return await parseDecodedChunks(webStreamTextChunks(stream), options);
    } catch {
        return { tree: null, embeddedB64: null, languages: [] };
    }
};

export const parseCodebookXmlJs = async (
    xmlPath: string,
    options: ParseCodebookXmlOptions = {}
): Promise<ParsedCodebookXml> => {
    try {
        const stream = fs.createReadStream(xmlPath);
        return await parseDecodedChunks(nodeStreamTextChunks(stream), options);
    } catch {
        return { tree: null, embeddedB64: null, languages: [] };
    }
};
