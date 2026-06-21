/** Orchestrates staged XML/data export with cleanup and atomic destination replacement. */

import * as fs from 'fs';
import { spliceTopLevelSection } from './ddiXmlSplice';
import { rebuildShadowXml, type VarOverride } from '../fragments/shadowXml';
import type { VarXmlIndex } from '../fragments/varXmlIndex';

const CODEBOOK_TOP_LEVEL_ORDER = ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'];
const CODEBOOK_PATCHABLE_TOP_SECTIONS = ['docDscr', 'stdyDscr', 'fileDscr', 'otherMat'];

export const escapeXmlText = function(value: string): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
};

export const escapeXmlAttr = function(value: string): string {
    return escapeXmlText(value)
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
};

export const toNodeRecord = function(value: unknown): Record<string, unknown> | null {
    return (value && typeof value === 'object')
        ? value as Record<string, unknown>
        : null;
};

export const localName = function(name: unknown): string {
    const value = String(name ?? '');
    const index = value.indexOf(':');

    return (index >= 0 ? value.slice(index + 1) : value).toLowerCase();
};

export const serializeJsonNodeToXmlChunks = function* (
    node: unknown,
    level = 0
): Generator<string> {
    const obj = toNodeRecord(node);
    if (!obj) return;

    const name = typeof obj.name === 'string' ? obj.name : '';
    if (!name) return;

    const indent = '  '.repeat(level);
    const attrsObj = toNodeRecord(obj.attributes) || toNodeRecord(obj.attrs);
    const attrs = attrsObj
        ? Object.entries(attrsObj).map(([key, value]) => {
            return ` ${String(key)}="${escapeXmlAttr(String(value ?? ''))}"`;
        }).join('')
        : '';
    const kids = (Array.isArray(obj.children) ? obj.children : []).filter((child) => {
        const record = toNodeRecord(child);
        return !!record && typeof record.name === 'string' && !!record.name;
    });
    const hasValue = Object.prototype.hasOwnProperty.call(obj, 'value');
    const value = hasValue ? String(obj.value ?? '') : '';

    if (!kids.length && !hasValue) {
        yield `${indent}<${name}${attrs}/>`;
        return;
    }

    if (!kids.length) {
        yield `${indent}<${name}${attrs}>${escapeXmlText(value)}</${name}>`;
        return;
    }

    yield `${indent}<${name}${attrs}>`;
    if (hasValue && value) {
        yield escapeXmlText(value);
    }
    yield '\n';

    for (let index = 0; index < kids.length; index += 1) {
        yield* serializeJsonNodeToXmlChunks(kids[index], level + 1);
        if (index < kids.length - 1) {
            yield '\n';
        }
    }

    yield `\n${indent}</${name}>`;
};

export const serializeJsonNodeToXml = function(
    node: unknown,
    level = 0
): string {
    return Array.from(serializeJsonNodeToXmlChunks(node, level)).join('');
};

export const serializeJsonNodeToXmlStream = function(
    node: unknown,
    level = 0
): ReadableStream<BlobPart> {
    const chunks = serializeJsonNodeToXmlChunks(node, level);
    return new ReadableStream<BlobPart>({
        pull(controller) {
            const next = chunks.next();
            if (next.done) {
                controller.close();
                return;
            }
            controller.enqueue(next.value);
        },
        cancel() {
            chunks.return(undefined);
        },
    });
};

export const findCodebookRoot = function(book: unknown): Record<string, unknown> | null {
    const root = toNodeRecord(book);
    if (!root) return null;

    if (localName(root.name) === 'codebook') {
        return root;
    }

    for (const value of Object.values(root)) {
        const candidate = toNodeRecord(value);
        if (candidate && localName(candidate.name) === 'codebook') {
            return candidate;
        }
    }

    return null;
};

export const getTopSectionXmlFromCodebook = function(
    book: unknown,
    section: string
): string | null {
    const root = findCodebookRoot(book);
    if (!root) return null;

    const sectionLocal = localName(section);
    const kids = Array.isArray(root.children) ? root.children : [];
    const found = kids.find((child) => {
        const node = toNodeRecord(child);

        return !!node && localName(node.name) === sectionLocal;
    });

    if (!found) return null;

    const xml = serializeJsonNodeToXml(found, 1).trimEnd();

    return xml || null;
};

export const replaceCodebookTopSection = function(
    xml: string,
    section: string,
    sectionXml: string
): string {
    return spliceTopLevelSection({
        xml,
        section,
        sectionXml,
        order: CODEBOOK_TOP_LEVEL_ORDER,
    });
};

export const patchCodebookTopSectionsFromState = function(
    xml: string,
    book: unknown
): string {
    let out = xml;
    for (const section of CODEBOOK_PATCHABLE_TOP_SECTIONS) {
        const sectionXml = getTopSectionXmlFromCodebook(book, section);
        if (!sectionXml || !sectionXml.trim()) continue;
        out = replaceCodebookTopSection(out, section, sectionXml);
    }

    return out;
};

export const sanitizeExportXml = function(
    xml: string
): { ok: true; xml: string } | { ok: false; error: string } {
    let out = xml;
    const nulCount = (out.match(/\u0000/g) || []).length;
    if (nulCount > 0) {
        out = out.replace(/\u0000/g, '');
    }

    const firstNonWs = (out.match(/\S/)?.[0] || '');
    if (firstNonWs !== '<') {
        return { ok: false, error: 'export-generated-non-xml-content' };
    }

    return { ok: true, xml: out };
};

export const readBaseExportXml = async function(params: {
    sourcePath: string | null;
    shadowPath: string | null;
    isForeignSource: boolean;
    loadedCodebook: unknown;
    index: VarXmlIndex | null;
    overrides: Map<string, VarOverride>;
}): Promise<{ ok: true; xml: string } | { ok: false; error: string }> {
    const {
        sourcePath,
        shadowPath,
        isForeignSource,
        loadedCodebook,
        index,
        overrides,
    } = params;

    if ((!sourcePath && !shadowPath) || (isForeignSource && !shadowPath)) {
        // Newly created and foreign documents may have no source XML to preserve;
        // their in-memory tree is therefore the authoritative export base.
        try {
            const xml = serializeJsonNodeToXml(loadedCodebook, 0);
            if (!xml) return { ok: false, error: 'missing-xml' };
            return { ok: true, xml };
        } catch (err) {
            return {
                ok: false,
                error: err instanceof Error ? err.message : String(err),
            };
        }
    }

    const prepared = await prepareBaseExportPath({
        sourcePath,
        shadowPath,
        isForeignSource,
        index,
        overrides,
    });
    if (!prepared.ok) return prepared;
    if (!prepared.path) return { ok: false, error: 'missing-source' };
    const xml = await fs.promises.readFile(prepared.path, 'utf8');

    return { ok: true, xml };
};

export const prepareBaseExportPath = async function(params: {
    sourcePath: string | null;
    shadowPath: string | null;
    isForeignSource: boolean;
    index: VarXmlIndex | null;
    overrides: Map<string, VarOverride>;
}): Promise<{ ok: true; path: string | null } | { ok: false; error: string }> {
    const { sourcePath, shadowPath, isForeignSource, index, overrides } = params;

    if (!isForeignSource && shadowPath && index) {
        if (index.error) {
            return {
                ok: false,
                error: `source-index-error:${index.error}`,
            };
        }

        try {
            // Rebuild immediately before export so late fragment overrides cannot
            // be omitted by a stale background shadow.
            const sourceForRebuild = sourcePath || shadowPath;
            if (!sourceForRebuild) return { ok: false, error: 'missing-source' };
            await rebuildShadowXml({
                sourcePath: sourceForRebuild,
                outPath: shadowPath,
                index,
                overrides,
                shouldPause: () => false,
            });
        } catch (err) {
            return {
                ok: false,
                error: err instanceof Error ? err.message : String(err),
            };
        }
    } else if (!isForeignSource && overrides.size > 0) {
        return { ok: false, error: 'shadow-not-ready' };
    }

    const basePath: string | null = isForeignSource ? shadowPath : (shadowPath || sourcePath);
    return { ok: true, path: basePath };
};
