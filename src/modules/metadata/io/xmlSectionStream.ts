/** Streams selected DDI sections and variable fragments without materializing the full XML. */

import { streamFromChunks } from '../../storage/chunkStream';
import { findXmlMarkupEnd as findMarkupEnd, parseXmlAttributes } from './xmlMarkup';
import { serializeXmlAttributes } from './exportPipeline';
import { prefixXmlFragment } from '../fragments/shadowXml';

export type XmlChunkSource = Iterable<string> | AsyncIterable<string>;
export type XmlSectionReplacement = (prefix: string) => XmlChunkSource;

const xmlTokens = async function* (chunks: AsyncIterable<string>): AsyncGenerator<string> {
    let buffer = '';
    for await (const chunk of chunks) {
        buffer += chunk;
        while (buffer) {
            const openIndex = buffer.indexOf('<');
            if (openIndex < 0) {
                yield buffer;
                buffer = '';
                break;
            }
            if (openIndex > 0) {
                yield buffer.slice(0, openIndex);
                buffer = buffer.slice(openIndex);
                continue;
            }
            const end = findMarkupEnd(buffer);
            if (end < 0) break;
            yield buffer.slice(0, end);
            buffer = buffer.slice(end);
        }
    }
    if (buffer) yield buffer;
};

const markupName = (markup: string): { name: string; prefix: string } | null => {
    const match = markup.match(/^<\s*\/?\s*([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)/);
    if (!match) return null;
    return {
        prefix: match[1] || '',
        name: String(match[2] || '').toLowerCase(),
    };
};

const isOpeningMarkup = (markup: string): boolean => {
    return markup.startsWith('<')
        && !markup.startsWith('</')
        && !markup.startsWith('<!')
        && !markup.startsWith('<?');
};

const prefixedReplacement = async function* (
    replacement: XmlSectionReplacement,
    prefix: string
): AsyncGenerator<string> {
    for await (const chunk of replacement(prefix)) {
        const clean = String(chunk || '').replace(/\u0000/g, '');
        if (clean) yield prefixXmlFragment(clean, prefix);
    }
};

export const spliceTopLevelXmlSections = async function* (opts: {
    chunks: AsyncIterable<string>;
    replacements: Map<string, XmlSectionReplacement | XmlSectionReplacement[]>;
    rootAttributes?: Record<string, unknown>;
    indexedVariables?: { retainedNames: Set<string>; fragments: Iterable<{ xml: string; added: boolean }> };
    order: string[];
}): AsyncGenerator<string> {
    const order = opts.order.map((name) => name.toLowerCase());
    const replacements = new Map<string, XmlSectionReplacement[]>();
    for (const [name, replacement] of opts.replacements) {
        replacements.set(name.toLowerCase(), Array.isArray(replacement) ? [...replacement] : [replacement]);
    }

    const variables = opts.indexedVariables?.fragments[Symbol.iterator]();
    let sourceVariablesLeft = opts.indexedVariables?.retainedNames.size ?? 0;
    let inDataDscr = false;
    let dataPrefix = '';

    function* emitVariables(prefix: string, all: boolean) {
        if (!variables) return;
        do {
            const next = variables.next();
            if (next.done) break;
            yield prefixXmlFragment(next.value.xml.replace(/\u0000/g, ''), prefix);
            if (!all && !next.value.added) break;
        } while (true);
    }
    let depth = 0;
    let skipDepth = 0;
    let rootPrefix = '';
    let sawXmlContent = false;

    const emitPendingBefore = async function* (name?: string): AsyncGenerator<string> {
        const limit = name ? order.indexOf(name) : order.length;
        const end = Math.max(0, limit);
        for (let index = 0; index < end; index += 1) {
            const section = order[index];
            const replacement = replacements.get(section);
            if (!replacement) continue;
            for (const item of replacement) {
                yield* prefixedReplacement(item, rootPrefix);
                yield '\n';
            }
            replacement.length = 0;
        }
    };

    for await (let token of xmlTokens(opts.chunks)) {
        if (!token.startsWith('<')) {
            if (skipDepth === 0) {
                const clean = token.replace(/\u0000/g, '');
                if (!sawXmlContent && /\S/.test(clean)) {
                    throw new Error('export-generated-non-xml-content');
                }
                yield clean;
            }
            continue;
        }

        const named = markupName(token);
        const closing = token.startsWith('</');
        const opening = isOpeningMarkup(token);
        const selfClosing = opening && /\/\s*>$/.test(token);

        if (skipDepth > 0) {
            if (opening && !selfClosing) skipDepth += 1;
            if (closing) skipDepth -= 1;
            continue;
        }

        if (variables && inDataDscr && depth === 2) {
            if (opening && named?.name === 'var') {
                const attributes = token.replace(/^<[^\s/>]+/, '').replace(/\/?\s*>$/, '');
                const name = parseXmlAttributes(attributes).name;
                if (name) {
                    if (opts.indexedVariables?.retainedNames.has(name)) {
                        sourceVariablesLeft--;
                        yield* emitVariables(dataPrefix, sourceVariablesLeft === 0);
                    }
                    if (!selfClosing) skipDepth = 1;
                    continue;
                }
            }
            if (sourceVariablesLeft === 0 && (closing || named?.name === 'ncube' || named?.name === 'notes')) {
                yield* emitVariables(dataPrefix, true);
            }
        }

        if (closing && named?.name === 'codebook' && depth === 1) {
            yield* emitPendingBefore();
        }

        if (opening && depth === 0 && named?.name === 'codebook' && opts.rootAttributes) {
            const original = parseXmlAttributes(token.replace(/^<[^\s/>]+/, '').replace(/\/?\s*>$/, ''));
            const edited = opts.rootAttributes;
            if (Object.keys(original).length !== Object.keys(edited).length ||
                Object.entries(edited).some(([key, value]) => original[key] !== String(value))) {
                token = `<${named.prefix}codeBook${serializeXmlAttributes(edited)}${selfClosing ? '/>' : '>'}`;
            }
        }

        if (opening && depth === 0 && named?.name === 'codebook' && selfClosing &&
            [...replacements.values()].some(items => items.length)) {
            rootPrefix = named.prefix;
            sawXmlContent = true;
            yield token.replace(/\/\s*>$/, '>');
            yield* emitPendingBefore();
            yield `</${named.prefix}codeBook>`;
            continue;
        }

        if (opening && depth === 1 && named) {
            yield* emitPendingBefore(named.name);
            const replacement = replacements.get(named.name);
            inDataDscr = named.name === 'datadscr';
            if (inDataDscr && variables) {
                dataPrefix = named.prefix;
                // A missing data description gets a generated section at the
                // root. An existing one retains its attributes and non-var children.
                if (replacement) replacement.length = 0;
                if (selfClosing && sourceVariablesLeft === 0) {
                    yield token.replace(/\/\s*>$/, '>');
                    yield* emitVariables(dataPrefix, true);
                    yield `</${dataPrefix}dataDscr>`;
                    continue;
                }
            } else if (replacement) {
                const next = replacement.shift();
                if (next) yield* prefixedReplacement(next, named.prefix);
                if (!selfClosing) skipDepth = 1;
                continue;
            }
        }

        const clean = token.replace(/\u0000/g, '');
        if (!sawXmlContent && /\S/.test(clean)) {
            if (!clean.trimStart().startsWith('<')) {
                throw new Error('export-generated-non-xml-content');
            }
            sawXmlContent = true;
        }
        yield clean;

        if (opening && !selfClosing) {
            if (depth === 0 && named?.name === 'codebook') rootPrefix = named.prefix;
            depth += 1;
        } else if (closing && depth > 0) {
            depth -= 1;
        }
    }
    if (!sawXmlContent) {
        throw new Error('export-generated-non-xml-content');
    }
};

export const asyncXmlChunksToReadableStream = (
    chunks: AsyncGenerator<string>
): ReadableStream<BlobPart> => {
    return streamFromChunks(chunks);
};
