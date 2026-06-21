/** Splices regenerated DDI sections into an existing XML document without full reserialization. */

import { prefixXmlFragment } from '../fragments/shadowXml';

const detectNewline = (s: string): string => (s.includes('\r\n') ? '\r\n' : '\n');

const findPrefix = (xml: string, tag: string): string => {
    const re = new RegExp(`<\\s*([A-Za-z0-9_.-]+:)?${tag}\\b`, 'i');
    const m = re.exec(xml);
    return m && typeof m[1] === 'string' ? m[1] : '';
};

type SectionRange = { start: number; end: number; prefix: string };

const findSectionRange = (xml: string, tag: string): SectionRange | null => {
    const reStart = new RegExp(`<\\s*([A-Za-z0-9_.-]+:)?${tag}\\b[^>]*>`, 'i');
    const m = reStart.exec(xml);
    if (!m || typeof m.index !== 'number') return null;

    const start = m.index;
    const prefix = (typeof m[1] === 'string') ? m[1] : '';
    const startTag = m[0];
    const startTagEnd = start + startTag.length;

    // Self-closing tag (<tag ... />)
    if (/\/\s*>$/.test(startTag)) {
        return { start, end: startTagEnd, prefix };
    }

    const reEnd = new RegExp(`</\\s*(?:[A-Za-z0-9_.-]+:)?${tag}\\s*>`, 'i');
    const mEnd = reEnd.exec(xml.slice(startTagEnd));
    if (!mEnd || typeof mEnd.index !== 'number') return null;

    const end = startTagEnd + mEnd.index + mEnd[0].length;
    return { start, end, prefix };
};

const insertAt = (xml: string, pos: number, fragment: string): string => {
    return xml.slice(0, pos) + fragment + xml.slice(pos);
};

export const spliceTopLevelSection = (params: {
    xml: string;
    section: string;
    sectionXml: string;
    order: string[];
}): string => {
    const { section, order } = params;
    const xml = params.xml ?? '';
    const nl = detectNewline(xml);

    const range = findSectionRange(xml, section);
    const rootPrefix = findPrefix(xml, 'codeBook');
    const prefix = range?.prefix || rootPrefix || '';
    const content = prefixXmlFragment(String(params.sectionXml || '').trimEnd(), prefix);

    if (range) {
        return xml.slice(0, range.start) + content + xml.slice(range.end);
    }

    // Insert before the next section that should come after this one, or before </codeBook>.
    const idx = order.indexOf(section);
    const later = idx >= 0 ? order.slice(idx + 1) : [];

    for (const next of later) {
        const reNext = new RegExp(`<\\s*(?:[A-Za-z0-9_.-]+:)?${next}\\b`, 'i');
        const m = reNext.exec(xml);
        if (m && typeof m.index === 'number') {
            const pos = m.index;
            const hasNlBefore = pos > 0 && (xml[pos - 1] === '\n');
            const hasNlAfter = pos < xml.length && (xml[pos] === '\n');
            const fragment = `${hasNlBefore ? '' : nl}${content}${hasNlAfter ? '' : nl}`;
            return insertAt(xml, pos, fragment);
        }
    }

    const reClose = new RegExp(`</\\s*(?:[A-Za-z0-9_.-]+:)?codeBook\\s*>`, 'i');
    const mClose = reClose.exec(xml);
    if (mClose && typeof mClose.index === 'number') {
        const pos = mClose.index;
        const hasNlBefore = pos > 0 && (xml[pos - 1] === '\n');
        const hasNlAfter = pos < xml.length && (xml[pos] === '\n');
        const fragment = `${hasNlBefore ? '' : nl}${content}${hasNlAfter ? '' : nl}`;
        return insertAt(xml, pos, fragment);
    }

    // Fallback: append.
    return xml + nl + content + nl;
};
