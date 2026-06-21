/** Streams selected DDI sections and variable fragments without materializing the full XML. */

import { prefixXmlFragment } from '../fragments/shadowXml';

export type XmlChunkSource = Iterable<string> | AsyncIterable<string>;
export type XmlSectionReplacement = (prefix: string) => XmlChunkSource;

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
        if (char === '>' && subsetDepth === 0) return index + 1;
    }
    return -1;
};

const xmlTokens = async function* (chunks: AsyncIterable<string>): AsyncGenerator<string> {
    let buffer = '';
    for await (const chunk of chunks) {
        buffer += chunk;
        while (buffer) {
            const openIndex = buffer.indexOf('<');
            if (openIndex < 0) break;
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
    replacements: Map<string, XmlSectionReplacement>;
    order: string[];
}): AsyncGenerator<string> {
    const order = opts.order.map((name) => name.toLowerCase());
    const replacements = new Map<string, XmlSectionReplacement>();
    for (const [name, replacement] of opts.replacements) {
        replacements.set(name.toLowerCase(), replacement);
    }

    const emitted = new Set<string>();
    let depth = 0;
    let skipDepth = 0;
    let rootPrefix = '';
    let sawXmlContent = false;

    const emitPendingBefore = async function* (name?: string): AsyncGenerator<string> {
        const limit = name ? order.indexOf(name) : order.length;
        const end = limit >= 0 ? limit : order.length;
        for (let index = 0; index < end; index += 1) {
            const section = order[index];
            const replacement = replacements.get(section);
            if (!replacement || emitted.has(section)) continue;
            emitted.add(section);
            yield* prefixedReplacement(replacement, rootPrefix);
            yield '\n';
        }
    };

    for await (const token of xmlTokens(opts.chunks)) {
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

        if (closing && named?.name === 'codebook' && depth === 1) {
            yield* emitPendingBefore();
        }

        if (opening && depth === 1 && named) {
            yield* emitPendingBefore(named.name);
            const replacement = replacements.get(named.name);
            if (replacement) {
                emitted.add(named.name);
                yield* prefixedReplacement(replacement, named.prefix || rootPrefix);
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
    return new ReadableStream<BlobPart>({
        async pull(controller) {
            try {
                const next = await chunks.next();
                if (next.done) {
                    controller.close();
                    return;
                }
                controller.enqueue(next.value);
            } catch (error) {
                controller.error(error);
            }
        },
        async cancel() {
            await chunks.return(undefined);
        },
    });
};
