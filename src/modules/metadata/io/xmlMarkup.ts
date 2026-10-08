/** Shared XML entity, attribute and markup boundary rules for load, index and export. */
export const decodeXml = (value: string): string => {
    return String(value || '').replace(/&([^;\s<&]*);?/g, (entity, name) => {
        const predefined: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
        if (!entity.endsWith(';')) throw new Error('Unterminated XML entity');
        if (Object.hasOwn(predefined, name)) return predefined[name];
        if (!/^#(?:[0-9]+|x[0-9a-fA-F]+)$/.test(name)) throw new Error('Unknown XML entity');
        const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        if (!(code === 9 || code === 10 || code === 13 ||
            (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) ||
            (code >= 0x10000 && code <= 0x10ffff))) throw new Error('Invalid XML character reference');
        return String.fromCodePoint(code);
    });
};

export const parseXmlAttributes = (openTag: string): Record<string, string> => {
    const out: Record<string, string> = Object.create(null);
    const pattern = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let cursor = 0;
    let match: RegExpExecArray | null = null;
    while ((match = pattern.exec(openTag)) !== null) {
        const key = String(match[1] || '');
        if (openTag.slice(cursor, match.index).trim() || (cursor && match.index === cursor) || Object.hasOwn(out, key)) {
            throw new Error('Invalid or duplicate XML attribute');
        }
        if ((match[3] ?? match[4] ?? '').includes('<')) throw new Error('Invalid XML attribute');
        const value = decodeXml((match[3] ?? match[4] ?? '').trim());
        out[key] = value;
        cursor = pattern.lastIndex;
    }
    if (openTag.slice(cursor).trim()) throw new Error('Invalid XML attribute');
    return out;
};

export const findXmlMarkupEnd = (buffer: string): number => {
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

