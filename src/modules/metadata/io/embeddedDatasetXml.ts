/** Locates and decodes datasets embedded as Base64 content inside DDI XML. */

import * as fs from 'fs';

export const extractEmbeddedDatasetBase64FromXmlText = (xml: string): string | null => {
    const notesBlocks = String(xml || '').match(/<notes\b[\s\S]*?<\/notes>/gi) || [];
    for (const block of notesBlocks) {
        const open = block.match(/<notes\b[\s\S]*?>/i)?.[0];
        if (!open) continue;
        const attrs: Record<string, string> = {};
        const attrRx = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let m: RegExpExecArray | null = null;
        while ((m = attrRx.exec(open)) !== null) {
            const key = String(m[1] || '').toLowerCase();
            const value = (m[3] ?? m[4] ?? '').trim();
            attrs[key] = value;
        }
        const id = (attrs.id || '').toLowerCase();
        const subject = (attrs.subject || '').toLowerCase();
        if (id !== 'rawdata') continue;
        if (!subject.includes('serialized gzip')) continue;

        const body = block
            .replace(/^[\s\S]*?<notes\b[\s\S]*?>/i, '')
            .replace(/<\/notes>[\s\S]*$/i, '')
            .replace(/\s+/g, '');
        return body || null;
    }
    return null;
};

export const readEmbeddedDatasetBase64FromXmlFile = async (xmlPath: string): Promise<string | null> => {
    try {
        const xml = await fs.promises.readFile(xmlPath, 'utf8');
        return extractEmbeddedDatasetBase64FromXmlText(xml);
    } catch {}
    return null;
};

export const upsertEmbeddedDatasetNoteInXml = (xml: string, b64: string): string => {
    const payload = String(b64 || '').replace(/\s+/g, '');
    if (!payload) return xml;
    const eol = xml.includes('\r\n') ? '\r\n' : '\n';

    const cleanRawdataNotes = (block: string): string => {
        const notesRx = /<(?:[A-Za-z0-9_.-]+:)?notes\b[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?notes\s*>/gi;
        return block.replace(notesRx, (noteBlock) => {
            const open = noteBlock.match(/<(?:[A-Za-z0-9_.-]+:)?notes\b[\s\S]*?>/i)?.[0] || '';
            const attrs: Record<string, string> = {};
            const attrRx = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
            let m: RegExpExecArray | null = null;
            while ((m = attrRx.exec(open)) !== null) {
                const key = String(m[1] || '').toLowerCase();
                const value = (m[3] ?? m[4] ?? '').trim();
                attrs[key] = value;
            }
            const id = (attrs.id || '').toLowerCase();
            const subject = (attrs.subject || '').toLowerCase();
            if (id === 'rawdata' && subject.includes('serialized gzip')) return '';
            return noteBlock;
        });
    };

    const fileDscrRx = /<([A-Za-z0-9_.-]+:)?fileDscr\b[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?fileDscr\s*>/i;
    const m = fileDscrRx.exec(xml);
    if (!m || !m[0]) {
        const selfClosingRx = /<([A-Za-z0-9_.-]+:)?fileDscr\b([^>]*)\/\s*>/i;
        const selfClosing = selfClosingRx.exec(xml);
        if (!selfClosing || typeof selfClosing.index !== 'number') return xml;

        const matchIndex = selfClosing.index;
        const fullTag = selfClosing[0];
        const pfx = selfClosing[1] || '';
        const attrs = selfClosing[2] || '';
        const lineStart = xml.lastIndexOf('\n', Math.max(0, matchIndex - 1)) + 1;
        const fileIndent = xml.slice(lineStart, Math.max(lineStart, matchIndex)).replace(/\r/g, '');
        const noteIndent = `${fileIndent}  `;
        const payloadIndent = `${noteIndent}  `;
        const noteTag = [
            `<${pfx}fileDscr${attrs}>`,
            `${noteIndent}<${pfx}notes ID="rawdata" subject="R dataset, serialized gzip" level="file">`,
            `${payloadIndent}${payload}`,
            `${noteIndent}</${pfx}notes>`,
            `${fileIndent}</${pfx}fileDscr>`,
        ].join(eol);

        return xml.slice(0, matchIndex) + noteTag + xml.slice(matchIndex + fullTag.length);
    }

    const fileDscrBlock = m[0];
    const matchIndex = typeof m.index === 'number' ? m.index : xml.indexOf(fileDscrBlock);
    const open = fileDscrBlock.match(/^<([A-Za-z0-9_.-]+:)?fileDscr\b[\s\S]*?>/i)?.[0];
    const pfx = open?.match(/^<([A-Za-z0-9_.-]+:)?fileDscr\b/i)?.[1] || '';
    const lineStart = matchIndex >= 0 ? (xml.lastIndexOf('\n', Math.max(0, matchIndex - 1)) + 1) : 0;
    const fileIndent = xml.slice(lineStart, Math.max(lineStart, matchIndex)).replace(/\r/g, '');
    const noteIndent = `${fileIndent}  `;
    const payloadIndent = `${noteIndent}  `;
    const closeTag = `${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileDscr`;
    const closeLineRx = new RegExp(`(?:\\r?\\n)[ \\t]*</${closeTag}\\s*>`, 'i');
    const closeTagRx = new RegExp(`</${closeTag}\\s*>`, 'i');
    const cleaned = cleanRawdataNotes(fileDscrBlock);
    const noteTag = [
        `${noteIndent}<${pfx}notes ID="rawdata" subject="R dataset, serialized gzip" level="file">`,
        `${payloadIndent}${payload}`,
        `${noteIndent}</${pfx}notes>`,
    ].join(eol);
    const patchedBlock = closeLineRx.test(cleaned)
        ? cleaned.replace(closeLineRx, `${eol}${noteTag}${eol}${fileIndent}</${pfx}fileDscr>`)
        : cleaned.replace(closeTagRx, `${noteTag}${eol}${fileIndent}</${pfx}fileDscr>`);
    return xml.slice(0, matchIndex) + patchedBlock + xml.slice(matchIndex + fileDscrBlock.length);
};
