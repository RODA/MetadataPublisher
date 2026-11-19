/** Builds the initial DDI document scaffold and fills descriptor-level metadata. */

import * as path from 'path';
import type { Backend } from '../../backend';
import type { ElementIndexEntry } from '../codebook.types';
import type { JsonValue } from '../dditree.types';
import { runMetadataCommandOrThrowNoUi } from '../runtime/rBackend';
import {
    readDatasetDimensionsCommand,
    readDatasetDimensionsRequest,
} from '../runtime/rCommands';
import { spliceTopLevelSection } from './ddiXmlSplice';

type GetDdiElement = (name: string) => ElementIndexEntry | null;

type DescriptorOptions = {
    sourcePath: string;
    caseQnty?: number | null;
    varQnty?: number | null;
    softwareVersion?: string;
    getDdiElement?: GetDdiElement;
};

type DescriptorBackendDeps = {
    runCommand: (
        backend: Backend,
        cmd: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
};

const datasetCount = (value: unknown): number | null => {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

const inferCodebookPrefix = (xml: string): string => {
    const m = xml.match(/<([A-Za-z0-9_.-]+:)?codeBook\b/i);
    return m?.[1] || '';
};

export const mapFileTypeFromPath = (sourcePath: string): string => {
    const ext = path.extname(sourcePath || '').toLowerCase();
    if (ext === '.sav') return 'SPSS';
    if (ext === '.por') return 'SPSS Portable';
    if (ext === '.dta') return 'Stata';
    if (ext === '.sas7bdat') return 'SAS';
    if (ext === '.xpt') return 'SAS Transport';
    if (ext === '.rds') return 'R';
    if (ext === '.xls' || ext === '.xlsx') return 'Excel';
    if (ext === '.csv') return 'CSV';
    if (ext === '.xml') return 'DDI XML';
    return ext ? ext.replace(/^\./, '').toUpperCase() : 'Data file';
};

const nowStamp = (): { attr: string; text: string } => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const attr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const tz = (() => {
        try {
            const p = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
                .formatToParts(d)
                .find((x) => x.type === 'timeZoneName')?.value;
            return p ? ` ${p}` : '';
        } catch {
            return '';
        }
    })();
    return { attr, text: `${attr}${tz}` };
};

export const upsertDocAndFileDescriptors = (
    xml: string,
    opts: DescriptorOptions
): string => {
    const pfx = inferCodebookPrefix(xml);
    const eol = xml.includes('\r\n') ? '\r\n' : '\n';
    const childIndent = '  ';
    const inner = `${childIndent}  `;
    const inner2 = `${inner}  `;
    let out = xml;

    const pfxRx = pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hasDocDscr = new RegExp(`<${pfxRx}docDscr\\b`, 'i').test(out);
    if (!hasDocDscr) {
        const stamp = nowStamp();
        const softwareVersion = opts.softwareVersion || 'unknown';
        const doc = [
            `${childIndent}<${pfx}docDscr>`,
            `${inner}<${pfx}citation>`,
            `${inner2}<${pfx}titlStmt>`,
            `${inner2}  <${pfx}titl>Generic title</${pfx}titl>`,
            `${inner2}  <${pfx}IDNo agency="default">S0000</${pfx}IDNo>`,
            `${inner2}</${pfx}titlStmt>`,
            `${inner2}<${pfx}prodStmt>`,
            `${inner2}  <${pfx}prodDate date="${stamp.attr}">${stamp.text}</${pfx}prodDate>`,
            `${inner2}  <${pfx}software version="${softwareVersion}">Metadata Publisher</${pfx}software>`,
            `${inner2}</${pfx}prodStmt>`,
            `${inner}</${pfx}citation>`,
            `${childIndent}</${pfx}docDscr>`,
        ].join(eol);
        out = spliceTopLevelSection({
            xml: out,
            section: 'docDscr',
            sectionXml: doc,
            order: ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'],
        });
    }

    const hasFileDscr = new RegExp(`<${pfxRx}fileDscr\\b`, 'i').test(out);
    if (!hasFileDscr) {
        const base = path.basename(opts.sourcePath || '', path.extname(opts.sourcePath || '')) || 'data';
        const file = [
            `${childIndent}<${pfx}fileDscr>`,
            `${inner}<${pfx}fileTxt>`,
            `${inner2}<${pfx}fileName>${base}</${pfx}fileName>`,
            `${inner}</${pfx}fileTxt>`,
            `${childIndent}</${pfx}fileDscr>`,
        ].join(eol);
        out = spliceTopLevelSection({
            xml: out,
            section: 'fileDscr',
            sectionXml: file,
            order: ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'],
        });
    }

    const fileDscrRx = new RegExp(`<${pfxRx}fileDscr\\b[\\s\\S]*?<\\/${pfxRx}fileDscr\\s*>`, 'i');
    const m = out.match(fileDscrRx);
    if (!m || !m[0]) return out;
    let block = m[0];
    const fileType = mapFileTypeFromPath(opts.sourcePath);
    const base = path.basename(opts.sourcePath || '', path.extname(opts.sourcePath || '')) || 'data';
    const caseQnty = String(datasetCount(opts.caseQnty) ?? '');
    const varQnty = String(datasetCount(opts.varQnty) ?? '');

    const fileTxtRx = new RegExp(`<${pfxRx}fileTxt\\b[\\s\\S]*?<\\/${pfxRx}fileTxt\\s*>`, 'i');
    if (!fileTxtRx.test(block)) {
        block = block.replace(
            new RegExp(`<\\/${pfxRx}fileDscr\\s*>`, 'i'),
            `${inner}<${pfx}fileTxt>${eol}${inner2}<${pfx}fileName>${base}</${pfx}fileName>${eol}${inner}</${pfx}fileTxt>${eol}${childIndent}</${pfx}fileDscr>`
        );
    }

    const txtMatch = block.match(fileTxtRx);
    if (txtMatch && txtMatch[0]) {
        let txt = txtMatch[0];
        if (!new RegExp(`<${pfxRx}fileName\\b`, 'i').test(txt)) {
            txt = txt.replace(
                new RegExp(`^<${pfxRx}fileTxt\\b[^>]*>`, 'i'),
                `$&${eol}${inner2}<${pfx}fileName>${base}</${pfx}fileName>`
            );
        }
        if (!new RegExp(`<${pfxRx}fileType\\b`, 'i').test(txt)) {
            txt = txt.replace(
                new RegExp(`<\\/${pfxRx}fileTxt\\s*>`, 'i'),
                `${eol}${inner2}<${pfx}fileType>${fileType}</${pfx}fileType>${eol}${inner}</${pfx}fileTxt>`
            );
        }
        if (!new RegExp(`<${pfxRx}dimensns\\b`, 'i').test(txt) && (caseQnty || varQnty)) {
            const dim = [
                `${inner2}<${pfx}dimensns>`,
                caseQnty ? `${inner2}  <${pfx}caseQnty>${caseQnty}</${pfx}caseQnty>` : '',
                varQnty ? `${inner2}  <${pfx}varQnty>${varQnty}</${pfx}varQnty>` : '',
                `${inner2}</${pfx}dimensns>`,
            ].filter(Boolean).join(eol);
            txt = txt.replace(
                new RegExp(`<\\/${pfxRx}fileTxt\\s*>`, 'i'),
                `${eol}${dim}${eol}${inner}</${pfx}fileTxt>`
            );
        }
        block = block.replace(fileTxtRx, txt);
    }

    return out.replace(m[0], block);
};

export const readDatasetDimensions = async (
    backend: Backend,
    deps: DescriptorBackendDeps
): Promise<{ caseQnty: number | null; varQnty: number | null }> => {
    let caseQnty: number | null = null;
    let varQnty: number | null = null;
    try {
        const dims = await runMetadataCommandOrThrowNoUi(
            backend,
            readDatasetDimensionsRequest(),
            readDatasetDimensionsCommand()
        ).catch(() => deps.runCommand(
            backend,
            readDatasetDimensionsCommand()
        ));
        if (dims && typeof dims === 'object') {
            const d = dims as Record<string, unknown>;
            caseQnty = datasetCount(d.caseQnty);
            varQnty = datasetCount(d.varQnty);
        }
    } catch {}

    return { caseQnty, varQnty };
};

export const upsertForeignDocAndFileDescriptors = async (
    xml: string,
    backend: Backend,
    opts: DescriptorOptions & DescriptorBackendDeps
): Promise<string> => {
    const { caseQnty, varQnty } = await readDatasetDimensions(backend, {
        runCommand: opts.runCommand,
    });

    return upsertDocAndFileDescriptors(xml, {
        sourcePath: opts.sourcePath,
        caseQnty,
        varQnty,
        softwareVersion: opts.softwareVersion,
        getDdiElement: opts.getDdiElement,
    });
};

const sortAttrsByDdi = (
    getDdiElement: GetDdiElement | undefined,
    nodeName: string,
    attrs?: Record<string, unknown>
): Record<string, unknown> | undefined => {
    if (!attrs || !Object.keys(attrs).length) return undefined;
    const known = (getDdiElement?.(nodeName)?.attributes || []).map((a) => String(a.name || ''));
    const keys = Object.keys(attrs);
    const sorted = [...keys].sort((a, b) => {
        const ia = known.indexOf(a);
        const ib = known.indexOf(b);
        const ka = ia >= 0 ? ia : Number.MAX_SAFE_INTEGER;
        const kb = ib >= 0 ? ib : Number.MAX_SAFE_INTEGER;
        if (ka !== kb) return ka - kb;
        return a.localeCompare(b);
    });
    const out: Record<string, unknown> = {};
    for (const k of sorted) out[k] = attrs[k];
    return out;
};

const createJsonNode = (
    getDdiElement: GetDdiElement | undefined,
    name: string,
    value?: string,
    attrs?: Record<string, unknown>,
    children?: Array<Record<string, unknown>>
): Record<string, unknown> => {
    const node: Record<string, unknown> = { name };
    const orderedAttrs = sortAttrsByDdi(getDdiElement, name, attrs);
    if (orderedAttrs && Object.keys(orderedAttrs).length) node.attributes = orderedAttrs;
    if (typeof value === 'string') node.value = value;
    if (Array.isArray(children) && children.length) node.children = children;
    return node;
};

const ensureJsonChildren = (parent: Record<string, unknown>): Array<Record<string, unknown>> => {
    const raw = parent.children;
    if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
    const arr: Array<Record<string, unknown>> = [];
    parent.children = arr;
    return arr;
};

const findJsonChild = (parent: Record<string, unknown>, name: string): Record<string, unknown> | null => {
    const kids = ensureJsonChildren(parent);
    for (const k of kids) {
        if (k && typeof k === 'object' && String((k as any).name || '') === name) return k;
    }
    return null;
};

const ensureJsonChild = (
    getDdiElement: GetDdiElement | undefined,
    parent: Record<string, unknown>,
    name: string
): Record<string, unknown> => {
    const existing = findJsonChild(parent, name);
    if (existing) return existing;
    const node = createJsonNode(getDdiElement, name);
    ensureJsonChildren(parent).push(node);
    return node;
};

const reorderChildrenByDdi = (
    getDdiElement: GetDdiElement | undefined,
    parent: Record<string, unknown>
) => {
    const parentName = String(parent.name || '');
    if (!parentName) return;
    const kids = ensureJsonChildren(parent);
    if (!kids.length) return;
    const known = (getDdiElement?.(parentName)?.children || []).map((x) => String(x || ''));
    if (!known.length) return;
    const withPos = kids.map((k, i) => ({ k, i }));
    withPos.sort((a, b) => {
        const na = String((a.k as any)?.name || '');
        const nb = String((b.k as any)?.name || '');
        const ia = known.indexOf(na);
        const ib = known.indexOf(nb);
        const ka = ia >= 0 ? ia : Number.MAX_SAFE_INTEGER;
        const kb = ib >= 0 ? ib : Number.MAX_SAFE_INTEGER;
        if (ka !== kb) return ka - kb;
        return a.i - b.i;
    });
    parent.children = withPos.map((x) => x.k);
};

export const ensureForeignDescriptorsInCodebookTree = (
    codebook: JsonValue,
    opts: DescriptorOptions
): JsonValue => {
    const root = (codebook && typeof codebook === 'object') ? (codebook as Record<string, unknown>) : null;
    if (!root) return codebook;
    if (String(root.name || '') !== 'codeBook') return codebook;

    const getDdiElement = opts.getDdiElement;
    const fileType = mapFileTypeFromPath(opts.sourcePath);
    const base = path.basename(opts.sourcePath || '', path.extname(opts.sourcePath || '')) || 'data';
    const softwareVersion = opts.softwareVersion || 'unknown';
    const stamp = nowStamp();

    const touched = new Set<Record<string, unknown>>();
    const mark = (n: Record<string, unknown>) => { touched.add(n); return n; };

    const docDscr = mark(ensureJsonChild(getDdiElement, root, 'docDscr'));
    const citation = mark(ensureJsonChild(getDdiElement, docDscr, 'citation'));
    const titlStmt = mark(ensureJsonChild(getDdiElement, citation, 'titlStmt'));
    if (!findJsonChild(titlStmt, 'titl')) ensureJsonChildren(titlStmt).push(createJsonNode(getDdiElement, 'titl', 'Generic title'));
    if (!findJsonChild(titlStmt, 'IDNo')) ensureJsonChildren(titlStmt).push(createJsonNode(getDdiElement, 'IDNo', 'S0000', { agency: 'default' }));
    const prodStmt = mark(ensureJsonChild(getDdiElement, citation, 'prodStmt'));
    if (!findJsonChild(prodStmt, 'prodDate')) {
        ensureJsonChildren(prodStmt).push(createJsonNode(getDdiElement, 'prodDate', stamp.text, { date: stamp.attr }));
    }
    if (!findJsonChild(prodStmt, 'software')) {
        ensureJsonChildren(prodStmt).push(createJsonNode(getDdiElement, 'software', 'Metadata Publisher', { version: softwareVersion }));
    }

    const fileDscr = mark(ensureJsonChild(getDdiElement, root, 'fileDscr'));
    const fileTxt = mark(ensureJsonChild(getDdiElement, fileDscr, 'fileTxt'));
    if (!findJsonChild(fileTxt, 'fileName')) ensureJsonChildren(fileTxt).push(createJsonNode(getDdiElement, 'fileName', base));
    if (!findJsonChild(fileTxt, 'fileType')) ensureJsonChildren(fileTxt).push(createJsonNode(getDdiElement, 'fileType', fileType));

    const caseQnty = datasetCount(opts.caseQnty);
    const varQnty = datasetCount(opts.varQnty);
    if (caseQnty !== null || varQnty !== null) {
        const dimensns = mark(ensureJsonChild(getDdiElement, fileTxt, 'dimensns'));
        if (!findJsonChild(dimensns, 'caseQnty') && caseQnty !== null) {
            ensureJsonChildren(dimensns).push(createJsonNode(getDdiElement, 'caseQnty', String(caseQnty)));
        }
        if (!findJsonChild(dimensns, 'varQnty') && varQnty !== null) {
            ensureJsonChildren(dimensns).push(createJsonNode(getDdiElement, 'varQnty', String(varQnty)));
        }
    }

    mark(root);
    for (const n of touched) reorderChildrenByDdi(getDdiElement, n);

    return codebook;
};

export const createMinimalCodebookRoot = (
    getDdiElement?: GetDdiElement
): JsonValue => {
    return createJsonNode(getDdiElement, 'codeBook', undefined, {
        source: 'producer',
        'xsi:schemaLocation': 'ddi:codebook:2_6 codebook.xsd',
        'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema',
        xmlns: 'ddi:codebook:2_6',
    }) as unknown as JsonValue;
};
