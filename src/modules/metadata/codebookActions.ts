import { app, BrowserWindow, dialog } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { i18n } from '../../i18n';
import * as utils from '../../library/utils';
import { getBackend } from '../backend';
import type { Backend } from '../backend';
import { ensureBackendReady, runOrThrow } from '../backend/helpers';
import { escapeForR } from '../backend/rUtils';
import { SUPPORTED_CODEBOOK_EXTENSIONS } from './codebook.constants';
import type { DDIBundle, JsonValue } from './dditree.types';
import { getDDIElement, getLoadedCodebook, getLoadedCodebookExportHintPath, getLoadedCodebookImportSource, getLoadedCodebookSavePath, getMonolang, isCodebookDirty, isDataDscrTouched, setCodebookDirty, setDataDscrTouched, setLoadedCodebook, setLoadedCodebookExportHintPath, setLoadedCodebookImportSource, setLoadedCodebookSavePath } from './codebook';
import {
    clearVarFragmentStore,
    clearVarXmlOverrides,
    clearVarXmlFragments,
    getAllVarXmlFragments,
    getAllVarXmlOverrides,
    getVarFragmentOrder,
    getVarFragmentStoreDir,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarXmlIndex,
    setVarFragmentOrder,
    setVarFragmentStoreDir,
    setVarXmlFragment,
    setLoadedCodebookSourcePath,
    setShadowXmlPath,
    setVarXmlIndex,
} from './codebook';
import { startVarXmlIndex } from './varXmlIndex';
import { isUserActive } from './codebook';
import * as Types from './codebook.types';
import { rebuildShadowXml } from './shadowXml';
import { spliceTopLevelSection } from './ddiXmlSplice';
import { parseCodebookXmlJs } from './xmlLoad';
import { deriveVarSignalsFromVarXmlJs, type VarSignalPayload } from './codebookMutations';
import { writeDataDscrXmlFromPayload } from './dataDscrWriter';

const TIMING_LOGS = false; // process.env.MP_TIMING_LOGS === '1' || process.env.NODE_ENV === 'development';
const ENABLE_FOREIGN_DATADSCR_PREBUILD = process.env.MP_ENABLE_FOREIGN_DATADSCR_PREBUILD === '1';
const tnow = () => Date.now();
const timingLog = (label: string, details?: Record<string, unknown>) => {
    if (!TIMING_LOGS) return;
    try {
        // if (details) console.log(`[Timing] ${label}`, details);
        // else console.log(`[Timing] ${label}`);
    } catch {}
};
const exportTimingLog = (label: string, details?: Record<string, unknown>) => {
    try {
        if (details) console.log(`[ExportTiming] ${label}`, details);
        else console.log(`[ExportTiming] ${label}`);
    } catch {}
};

const escapeRegex = (s: string) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');


const extractEmbeddedDatasetBase64FromXml = async (xmlPath: string): Promise<string | null> => {
    try {
        const xml = await fs.promises.readFile(xmlPath, 'utf8');
        const notesBlocks = xml.match(/<notes\b[\s\S]*?<\/notes>/gi) || [];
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
    } catch {}
    return null;
};

const upsertEmbeddedDatasetNoteInXml = (xml: string, b64: string): string => {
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
    if (!m || !m[0]) return xml;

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

const inferCodebookPrefix = (xml: string): string => {
    const m = xml.match(/<([A-Za-z0-9_.-]+:)?codeBook\b/i);
    return m?.[1] || '';
};

const mapFileTypeFromPath = (sourcePath: string): string => {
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

const upsertDocAndFileDescriptors = (
    xml: string,
    opts: { sourcePath: string; caseQnty?: number | null; varQnty?: number | null }
): string => {
    const pfx = inferCodebookPrefix(xml);
    const eol = xml.includes('\r\n') ? '\r\n' : '\n';
    const childIndent = '  ';
    const inner = `${childIndent}  `;
    const inner2 = `${inner}  `;
    let out = xml;

    // Ensure docDscr exists (DDIwR-like default block).
    const hasDocDscr = new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}docDscr\\b`, 'i').test(out);
    if (!hasDocDscr) {
        const stamp = nowStamp();
        const softwareVersion = app.getVersion ? app.getVersion() : 'unknown';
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

    // Ensure fileDscr exists with a basic fileTxt shell.
    const hasFileDscr = new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileDscr\\b`, 'i').test(out);
    if (!hasFileDscr) {
        const base = path.basename(opts.sourcePath || '', path.extname(opts.sourcePath || '')) || 'data';
        const fileType = mapFileTypeFromPath(opts.sourcePath);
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
        // Continue, fileDscr now exists and will be enriched below.
        void fileType;
    }

    // Patch fileDscr/fileTxt children without replacing full fileDscr content.
    const fileDscrRx = new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileDscr\\b[\\s\\S]*?<\\/${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileDscr\\s*>`, 'i');
    const m = out.match(fileDscrRx);
    if (!m || !m[0]) return out;
    let block = m[0];
    const fileType = mapFileTypeFromPath(opts.sourcePath);
    const base = path.basename(opts.sourcePath || '', path.extname(opts.sourcePath || '')) || 'data';
    const caseQnty = Number.isFinite(Number(opts.caseQnty)) ? String(Number(opts.caseQnty)) : '';
    const varQnty = Number.isFinite(Number(opts.varQnty)) ? String(Number(opts.varQnty)) : '';

    // Ensure fileTxt exists.
    const fileTxtRx = new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileTxt\\b[\\s\\S]*?<\\/${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileTxt\\s*>`, 'i');
    if (!fileTxtRx.test(block)) {
        block = block.replace(
            new RegExp(`<\\/${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileDscr\\s*>`, 'i'),
            `${inner}<${pfx}fileTxt>${eol}${inner2}<${pfx}fileName>${base}</${pfx}fileName>${eol}${inner}</${pfx}fileTxt>${eol}${childIndent}</${pfx}fileDscr>`
        );
    }

    const txtMatch = block.match(fileTxtRx);
    if (txtMatch && txtMatch[0]) {
        let txt = txtMatch[0];
        if (!new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileName\\b`, 'i').test(txt)) {
            txt = txt.replace(
                new RegExp(`^<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileTxt\\b[^>]*>`, 'i'),
                `$&${eol}${inner2}<${pfx}fileName>${base}</${pfx}fileName>`
            );
        }
        if (!new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileType\\b`, 'i').test(txt)) {
            txt = txt.replace(
                new RegExp(`<\\/${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileTxt\\s*>`, 'i'),
                `${eol}${inner2}<${pfx}fileType>${fileType}</${pfx}fileType>${eol}${inner}</${pfx}fileTxt>`
            );
        }
        if (!new RegExp(`<${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}dimensns\\b`, 'i').test(txt) && (caseQnty || varQnty)) {
            const dim = [
                `${inner2}<${pfx}dimensns>`,
                caseQnty ? `${inner2}  <${pfx}caseQnty>${caseQnty}</${pfx}caseQnty>` : '',
                varQnty ? `${inner2}  <${pfx}varQnty>${varQnty}</${pfx}varQnty>` : '',
                `${inner2}</${pfx}dimensns>`,
            ].filter(Boolean).join(eol);
            txt = txt.replace(
                new RegExp(`<\\/${pfx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}fileTxt\\s*>`, 'i'),
                `${eol}${dim}${eol}${inner}</${pfx}fileTxt>`
            );
        }
        block = block.replace(fileTxtRx, txt);
    }

    return out.replace(m[0], block);
};

const sortAttrsByDdi = (nodeName: string, attrs?: Record<string, unknown>): Record<string, unknown> | undefined => {
    if (!attrs || !Object.keys(attrs).length) return undefined;
    const known = (getDDIElement(nodeName)?.attributes || []).map((a) => String(a.name || ''));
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
    name: string,
    value?: string,
    attrs?: Record<string, unknown>,
    children?: Array<Record<string, unknown>>
): Record<string, unknown> => {
    const node: Record<string, unknown> = { name };
    const orderedAttrs = sortAttrsByDdi(name, attrs);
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

const ensureJsonChild = (parent: Record<string, unknown>, name: string): Record<string, unknown> => {
    const existing = findJsonChild(parent, name);
    if (existing) return existing;
    const node = createJsonNode(name);
    ensureJsonChildren(parent).push(node);
    return node;
};

const reorderChildrenByDdi = (parent: Record<string, unknown>) => {
    const parentName = String(parent.name || '');
    if (!parentName) return;
    const kids = ensureJsonChildren(parent);
    if (!kids.length) return;
    const known = (getDDIElement(parentName)?.children || []).map((x) => String(x || ''));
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

const ensureForeignDescriptorsInCodebookTree = (
    codebook: JsonValue,
    opts: { sourcePath: string; caseQnty?: number | null; varQnty?: number | null }
): JsonValue => {
    const root = (codebook && typeof codebook === 'object') ? (codebook as Record<string, unknown>) : null;
    if (!root) return codebook;
    if (String(root.name || '') !== 'codeBook') return codebook;

    const fileType = mapFileTypeFromPath(opts.sourcePath);
    const base = path.basename(opts.sourcePath || '', path.extname(opts.sourcePath || '')) || 'data';
    const softwareVersion = app.getVersion ? app.getVersion() : 'unknown';
    const stamp = nowStamp();

    const touched = new Set<Record<string, unknown>>();
    const mark = (n: Record<string, unknown>) => { touched.add(n); return n; };

    const docDscr = mark(ensureJsonChild(root, 'docDscr'));
    const citation = mark(ensureJsonChild(docDscr, 'citation'));
    const titlStmt = mark(ensureJsonChild(citation, 'titlStmt'));
    if (!findJsonChild(titlStmt, 'titl')) ensureJsonChildren(titlStmt).push(createJsonNode('titl', 'Generic title'));
    if (!findJsonChild(titlStmt, 'IDNo')) ensureJsonChildren(titlStmt).push(createJsonNode('IDNo', 'S0000', { agency: 'default' }));
    const prodStmt = mark(ensureJsonChild(citation, 'prodStmt'));
    if (!findJsonChild(prodStmt, 'prodDate')) {
        ensureJsonChildren(prodStmt).push(createJsonNode('prodDate', stamp.text, { date: stamp.attr }));
    }
    if (!findJsonChild(prodStmt, 'software')) {
        ensureJsonChildren(prodStmt).push(createJsonNode('software', 'Metadata Publisher', { version: softwareVersion }));
    }

    const fileDscr = mark(ensureJsonChild(root, 'fileDscr'));
    const fileTxt = mark(ensureJsonChild(fileDscr, 'fileTxt'));
    if (!findJsonChild(fileTxt, 'fileName')) ensureJsonChildren(fileTxt).push(createJsonNode('fileName', base));
    if (!findJsonChild(fileTxt, 'fileType')) ensureJsonChildren(fileTxt).push(createJsonNode('fileType', fileType));

    if (Number.isFinite(Number(opts.caseQnty)) || Number.isFinite(Number(opts.varQnty))) {
        const dimensns = mark(ensureJsonChild(fileTxt, 'dimensns'));
        if (!findJsonChild(dimensns, 'caseQnty') && Number.isFinite(Number(opts.caseQnty))) {
            ensureJsonChildren(dimensns).push(createJsonNode('caseQnty', String(Number(opts.caseQnty))));
        }
        if (!findJsonChild(dimensns, 'varQnty') && Number.isFinite(Number(opts.varQnty))) {
            ensureJsonChildren(dimensns).push(createJsonNode('varQnty', String(Number(opts.varQnty))));
        }
    }

    // Canonical DDI order for every touched level.
    mark(root);
    for (const n of touched) reorderChildrenByDdi(n);

    return codebook;
};

const createMinimalCodebookRoot = (): JsonValue => {
    return createJsonNode('codeBook', undefined, {
        source: 'producer',
        'xsi:schemaLocation': 'ddi:codebook:2_6 codebook.xsd',
        'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema',
        xmlns: 'ddi:codebook:2_6',
    }) as unknown as JsonValue;
};

const upsertVarNatureAttributesInXml = (
    xml: string,
    measures: Array<{ name: string; measure: string }>
): string => {
    if (!Array.isArray(measures) || !measures.length) return xml;
    const escapeRegex = (s: string) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const normalizeMeasure = (s: unknown): string => {
        const v = String(s ?? '').trim().toLowerCase();
        if (!v) return '';
        if (v === 'nominal' || v === 'ordinal' || v === 'interval' || v === 'ratio' || v === 'percent' || v === 'other') return v;
        return '';
    };

    let out = xml;
    for (const row of measures) {
        const name = String((row as any)?.name ?? '').trim();
        const measure = normalizeMeasure((row as any)?.measure);
        if (!name || !measure) continue;

        const rx = new RegExp(`(<(?:[A-Za-z0-9_.-]+:)?var\\b[^>]*\\bname\\s*=\\s*"${escapeRegex(name)}"[^>]*)(>)`, 'g');
        out = out.replace(rx, (_m, openTag: string, close: string) => {
            if (/\bnature\s*=\s*"/i.test(openTag)) {
                return `${openTag.replace(/\bnature\s*=\s*"[^"]*"/i, `nature="${measure}"`)}${close}`;
            }
            return `${openTag} nature="${measure}"${close}`;
        });
    }
    return out;
};

const sendEmbeddedDatasetB64ToR = async (backend: any, b64: string): Promise<void> => {
    const payload = (b64 || '').replace(/\s+/g, '');
    if (!payload) {
        await runOrThrow(backend, 'load_embedded_dataset_b64("")', { returnValue: false });
        return;
    }
    // We intentionally hand off via a temp .b64 file instead of passing raw base64
    // directly in the command string: this avoids large IPC/escaping overhead and
    // command-size edge cases in Electron for bigger embedded payloads.
    // (R still supports direct load_embedded_dataset_b64(); file handoff is the fast/stable path.)
    const tmpDir = os.tmpdir();
    const prepStart = tnow();
    const fileName = `mp-rawdata-${Date.now()}-${Math.random().toString(36).slice(2)}.b64`;
    const hostPath = path.join(tmpDir, fileName);
    await fs.promises.writeFile(hostPath, payload, 'utf8');
    timingLog('dataset-b64:write-temp', { ms: tnow() - prepStart, bytes: payload.length });
    try {
        if (backend?.capabilities?.supportsHostMounts && typeof backend.mount === 'function') {
            const mountStart = tnow();
            await backend.mount({ what: tmpDir, where: '/hosttmpb64' });
            timingLog('dataset-b64:mount-tempdir', { ms: tnow() - mountStart });
            const loadStart = tnow();
            await runOrThrow(
                backend,
                `load_embedded_dataset_b64_file("/hosttmpb64/${escapeForR(fileName)}")`,
                { returnValue: false }
            );
            timingLog('dataset-b64:run-load-file', { ms: tnow() - loadStart });
            return;
        }
        const loadStart = tnow();
        await runOrThrow(
            backend,
            `load_embedded_dataset_b64_file("${escapeForR(hostPath)}")`,
            { returnValue: false }
        );
        timingLog('dataset-b64:run-load-file', { ms: tnow() - loadStart });
    } finally {
        try { await fs.promises.unlink(hostPath); } catch {}
    }
};

const decodeDDIBundle: Types.DecodeDDIBundle = (value) => {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    if (!('tree' in obj) || !('elements' in obj)) return null;
    return value as DDIBundle;
};

const decodeStringArray: Types.DecodeStringArray = (value) => {
    return Array.isArray(value) ? (value as string[]) : [];
};

export const loadCodebook: Types.LoadCodebook = async (backend, hostFilePath, opts) => {
    const totalStart = tnow();
    timingLog('loadCodebook:start', { backend: backend.mode, hostFilePath });
    const readyStart = tnow();
    const ready = await ensureBackendReady(backend);
    timingLog('loadCodebook:ensureBackendReady', { ms: tnow() - readyStart, ready });
    if (!ready) {
        timingLog('loadCodebook:not-ready', { ms: tnow() - totalStart });
        return null;
    }

    try {
        let filePath = hostFilePath;
        const ext = path.extname(hostFilePath || '').toLowerCase();
        const isXmlInput = ext === '.xml';

        if (backend.capabilities.supportsHostMounts) {
            if (!backend.mount) {
                throw new Error('Backend does not support host mounts');
            }
            const dirname = path.dirname(hostFilePath);
            const filename = path.basename(hostFilePath);
            const mountStart = tnow();
            await backend.mount({ what: dirname, where: '/hostfile' });
            filePath = `/hostfile/${filename}`;
            timingLog('loadCodebook:mount', { ms: tnow() - mountStart });
        }

        let parsedFromJs: JsonValue | null = null;
        let embeddedB64: string | null = null;
        try {
            await runOrThrow(backend, `set_dataset_origin("${isXmlInput ? 'xml' : 'foreign'}")`, { returnValue: false });
        } catch {}
        if (isXmlInput) {
            const jsParseStart = tnow();
            const parsed = await parseCodebookXmlJs(hostFilePath);
            parsedFromJs = parsed.tree;
            embeddedB64 = parsed.embeddedB64;
            timingLog('loadCodebook:parseCodebookXmlJs', { ms: tnow() - jsParseStart, ok: !!parsedFromJs });
            if (!parsedFromJs) return null;
        } else {
            // Foreign inputs: dataset-only load via DDIwR::convert(file).
            // We intentionally avoid building an in-memory codeBook in R.
            const initCmd = `dataset <- DDIwR::convert("${escapeForR(filePath)}")`;
            const parseStart = tnow();
            await runOrThrow(backend, initCmd, { returnValue: false });
            // exportTimingLog('loadCodebook:convert(foreign->dataset)', { ms: tnow() - parseStart });
        }
        // XML-only fast-path dataset load: extract embedded payload in JS,
        // then hand only the base64 blob to R for decode/unserialize.
        if (isXmlInput) {
            const datasetStart = tnow();
            if (!embeddedB64) {
                embeddedB64 = await extractEmbeddedDatasetBase64FromXml(hostFilePath);
            }
            if (embeddedB64 && embeddedB64.length) await sendEmbeddedDatasetB64ToR(backend, embeddedB64);
            else await runOrThrow(backend, 'load_embedded_dataset_b64("")', { returnValue: false });
            timingLog('loadCodebook:load_embedded_dataset_b64', {
                ms: tnow() - datasetStart,
                found: !!embeddedB64,
                b64_len: embeddedB64 ? embeddedB64.length : 0,
            });
        }
        let normalized: JsonValue | null = parsedFromJs;
        if (!normalized) {
            if (!isXmlInput) {
                normalized = createMinimalCodebookRoot();
            } else {
                const normalizeStart = tnow();
                normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)') as JsonValue;
                timingLog('loadCodebook:normalize_codebook', { ms: tnow() - normalizeStart });
            }
        }
        if (!isXmlInput && normalized) {
            let caseQnty: number | null = null;
            let varQnty: number | null = null;
            try {
                const dims = await runOrThrow(
                    backend,
                    'if (exists("dataset", envir = .GlobalEnv)) list(caseQnty = nrow(dataset), varQnty = ncol(dataset)) else list(caseQnty = NA_integer_, varQnty = NA_integer_)'
                );
                if (dims && typeof dims === 'object') {
                    const d = dims as Record<string, unknown>;
                    const cq = Number((d as any).caseQnty);
                    const vq = Number((d as any).varQnty);
                    caseQnty = Number.isFinite(cq) ? cq : null;
                    varQnty = Number.isFinite(vq) ? vq : null;
                }
            } catch {}
            normalized = ensureForeignDescriptorsInCodebookTree(normalized, {
                sourcePath: hostFilePath,
                caseQnty,
                varQnty,
            });
        }
        timingLog('loadCodebook:done', { ms: tnow() - totalStart });
        return normalized as JsonValue;
    } catch (err) {
        timingLog('loadCodebook:failed', {
            ms: tnow() - totalStart,
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
};

export const loadDDIBundle: Types.LoadDDIBundle = async (backend) => {
    if (backend.mode !== 'nativer') return null;
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const bundle = await runOrThrow(backend, 'ddi_tree_elements()');
        return decodeDDIBundle(bundle);
    } catch {
        return null;
    }
};

export const listVariableNames: Types.ListVariableNames = async (backend) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return [];

    try {
        const result = await runOrRecoverLoadedDataset(backend, 'variable_names()');
        return decodeStringArray(result);
    } catch {
        return [];
    }
};

export const listVariableMetadata: Types.ListVariableMetadata = async (backend) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return [];

    try {
        // JS/renderer hydrates visible rows in batches; return names fast here.
        const names = await runOrRecoverLoadedDataset(backend, 'variable_names()');
        const arr = decodeStringArray(names);
        return arr.map((name) => ({ name }));
    } catch {
        return [];
    }
};

export const getVariableMetadataBatch: Types.GetVariableMetadataBatch = async (backend, names) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return [];
    const list = Array.isArray(names) ? names.map((x) => String(x ?? '').trim()).filter(Boolean) : [];
    if (!list.length) return [];

    try {
        const json = escapeForR(JSON.stringify(list));
        const payload = await runOrRecoverLoadedDataset(backend, `get_dataDscr_payload_batch("${json}")`) as Record<string, unknown> | null;
        const vars = Array.isArray((payload as any)?.vars) ? ((payload as any).vars as any[]) : [];
        return vars.map((v) => ({
            name: String(v?.name ?? ''),
            label: String(v?.label ?? ''),
            type: String(v?.type ?? ''),
            measure: String(v?.measure ?? ''),
            width: v?.width,
            decimals: v?.decimals,
            possible_weight: !!v?.possible_weight,
            id: v?.id,
            var_xml: typeof v?.var_xml === 'string' ? v.var_xml : '',
        })).filter((v) => !!v.name);
    } catch {
        return [];
    }
};

export const getVariableMetadataOne: Types.GetVariableMetadataOne = async (backend, name) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const result = await runOrRecoverLoadedDataset(backend, `get_variable_meta("${escapeForR(name)}")`);
        return (result && typeof result === 'object') ? result : null;
    } catch {
        return null;
    }
};

export const describeVariable: Types.DescribeVariable = async (
    backend,
    name,
    weightVariableName
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const wt = weightVariableName ? ('"' + escapeForR(weightVariableName) + '"') : 'NULL';
        const command = `describe_variable("${escapeForR(name)}", wt = ${wt})`;
        const result = await runOrRecoverLoadedDataset(backend, command);
        return result ?? null;
    } catch {
        return null;
    }
};

export const describeVariableStats: Types.DescribeVariableStats = async (
    backend,
    name,
    weightVariableName
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const wt = weightVariableName ? ('"' + escapeForR(weightVariableName) + '"') : 'NULL';
        const command = `describe_variable_stats("${escapeForR(name)}", wt = ${wt})`;
        const result = await runOrRecoverLoadedDataset(backend, command);
        return result ?? null;
    } catch {
        return null;
    }
};

export const updateVariableMeta: Types.UpdateVariableMeta = async (backend, name, patch) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const patchJson = escapeForR(JSON.stringify(patch ?? {}));
        const command = `update_variable_meta("${escapeForR(name)}", "${patchJson}")`;
        const result = await runOrRecoverLoadedDataset(backend, command);
        if (result && typeof result === 'object' && (result as any).ok === true) {
            const nextName = (result as any).name;
            return { ok: true, name: typeof nextName === 'string' ? nextName : undefined };
        }
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const updateVariableCategories: Types.UpdateVariableCategories = async (backend, name, payload) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const json = escapeForR(JSON.stringify(payload ?? {}));
        const command = `update_variable_categories("${escapeForR(name)}", "${json}")`;
        const result = await runOrRecoverLoadedDataset(backend, command);
        if (result && typeof result === 'object' && (result as any).ok === true) return { ok: true };
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const updateVariableDocState: Types.UpdateVariableDocState = async (backend, name, docState) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const json = escapeForR(JSON.stringify(docState ?? {}));
        const command = `update_variable_doc_state("${escapeForR(name)}", "${json}")`;
        const result = await runOrRecoverLoadedDataset(backend, command);
        if (result && typeof result === 'object' && (result as any).ok === true) return { ok: true };
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const applyCodebookCommand: Types.ApplyCodebookCommand = async (backend, cmdJson) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready', updated: null };

    try {
        const payload = escapeForR(cmdJson);
        await runOrThrow(backend, `apply_cmd("${payload}")`, { returnValue: false });
        const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');
        return { ok: true, updated: normalized as JsonValue };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message, updated: null };
    }
};

export const applyVariableDocCommand = async (backend: any, name: string, cmdJson: string) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready', updated: null };

    try {
        const payload = escapeForR(cmdJson);
        const v = escapeForR(name);
        await runOrThrow(backend, `apply_variable_doc_cmd("${v}", "${payload}")`, { returnValue: false });
        const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');
        return { ok: true, updated: normalized as JsonValue };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message, updated: null };
    }
};

export const applyVariableDocCommandToFragmentB64 = async (
    backend: any,
    name: string,
    varB64: string,
    xmlns: string,
    cmdJson: string
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const n = escapeForR(name || '');
        const v = escapeForR(varB64 || '');
        const ns = escapeForR(xmlns || '');
        const c = escapeForR(cmdJson || '');
        const result = await runOrThrow(
            backend,
            `apply_variable_doc_cmd_to_fragment_b64("${n}", "${v}", "${ns}", "${c}")`
        );
        if (!result || typeof result !== 'object') return { ok: false, error: 'invalid-response' };
        const obj = result as any;
        const out = typeof obj.var_b64 === 'string' ? obj.var_b64 : '';
        if (!out) return { ok: false, error: 'missing-var' };
        return { ok: true, varB64: out };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};


export const persistVarHashesJsonVoid = async (backend: any, hashesJson: string) => {
    // Deprecated: previous approach persisted internal hashes into fileDscr/notes[@type="mp_var_hashes"].
    // Kept as a stub for compatibility; no-op by design.
    return { ok: true };
};

type CodebookActionsDeps = {
    getMainWindow: () => BrowserWindow | null;
    dropTempDir: string;
};

let bgIndexAbort: { aborted: boolean } | null = null;
let bgIndexStartTimer: ReturnType<typeof setTimeout> | null = null;
let shadowRebuildInFlight: Promise<void> | null = null;
let shadowRebuildPending = false;
let varFragWriteQueue: Promise<void> = Promise.resolve();
let foreignDataDscrCache: { sourcePath: string; sectionXml: string; builtAt: number } | null = null;
let foreignDataDscrBuildPromise: Promise<string | null> | null = null;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const readFragment = async (filePath: string, start: number, end: number): Promise<string> => {
    const len = Math.max(0, end - start);
    const fh = await fs.promises.open(filePath, 'r');
    try {
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, start);
        return buf.toString('utf8');
    } finally {
        await fh.close();
    }
};

const varFragFileName = (varName: string): string => `${encodeURIComponent(String(varName || ''))}.xml`;

const enqueueVarFragWrite = (task: () => Promise<void>) => {
    varFragWriteQueue = varFragWriteQueue.then(task).catch(() => {});
    return varFragWriteQueue;
};

const persistVarFragmentAndOrder = async (varName: string, xml: string) => {
    const dir = getVarFragmentStoreDir();
    const name = String(varName || '');
    if (!dir || !name) return;
    await enqueueVarFragWrite(async () => {
        await fs.promises.mkdir(dir, { recursive: true });
        const filePath = path.join(dir, varFragFileName(name));
        await fs.promises.writeFile(filePath, String(xml ?? ''), 'utf8');
        const current = getVarFragmentOrder();
        if (!current.includes(name)) {
            const next = [...current, name];
            setVarFragmentOrder(next);
            await fs.promises.writeFile(path.join(dir, 'vars.index.json'), JSON.stringify(next), 'utf8');
        }
    });
};

export const persistVarFragmentShadowVoid = async (varName: string, xml: string) => {
    try { await persistVarFragmentAndOrder(varName, xml); } catch {}
};

export const setVarFragmentOrderAndPersistVoid = async (order: string[]) => {
    const dir = getVarFragmentStoreDir();
    const next = Array.isArray(order) ? order.map((x) => String(x || '').trim()).filter(Boolean) : [];
    if (!next.length) return;
    setVarFragmentOrder(next);
    if (!dir) return;
    await enqueueVarFragWrite(async () => {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(path.join(dir, 'vars.index.json'), JSON.stringify(next), 'utf8');
    });
};

const ensureVarFragmentStoreComplete = async (opts?: {
    onProgress?: (done: number, total: number) => void;
}) => {
    const sourcePath = getLoadedCodebookSourcePath();
    const index = getVarXmlIndex();
    const dir = getVarFragmentStoreDir();
    if (!sourcePath || !index || !dir) return { ok: false as const, error: 'fragment-store-not-ready' };

    const ordered = Array.from(index.vars.entries())
        .map(([name, e]) => ({ name: String(name || ''), entry: e }))
        .filter((x) => !!x.name)
        .sort((a, b) => a.entry.start - b.entry.start);
    const total = ordered.length;
    let done = 0;
    const overrides = getAllVarXmlOverrides();
    const mem = getAllVarXmlFragments();

    const emit = () => {
        try { opts?.onProgress?.(done, total); } catch {}
    };
    emit();

    for (const item of ordered) {
        const nm = item.name;
        const ov = overrides.get(nm);
        if (ov?.xml) {
            try { setVarXmlFragment(nm, String(ov.xml), String(ov.prefix ?? item.entry.prefix ?? '')); } catch {}
            await persistVarFragmentAndOrder(nm, String(ov.xml));
            done += 1;
            emit();
            continue;
        }

        let hasDisk = false;
        try {
            await fs.promises.access(path.join(dir, varFragFileName(nm)), fs.constants.R_OK);
            hasDisk = true;
        } catch {}
        if (hasDisk) {
            done += 1;
            emit();
            continue;
        }

        const cached = mem.get(nm);
        if (cached?.xml) {
            await persistVarFragmentAndOrder(nm, String(cached.xml));
            done += 1;
            emit();
            continue;
        }

        const frag = await readFragment(sourcePath, item.entry.start, item.entry.end);
        try { setVarXmlFragment(nm, frag, item.entry.prefix || ''); } catch {}
        await persistVarFragmentAndOrder(nm, frag);
        done += 1;
        emit();
    }

    try {
        const names = ordered.map((x) => x.name);
        await setVarFragmentOrderAndPersistVoid(names);
    } catch {}

    return { ok: true as const, total };
};

const invalidateForeignDataDscrCache = (sourcePath?: string) => {
    if (!foreignDataDscrCache) return;
    if (!sourcePath || foreignDataDscrCache.sourcePath === String(sourcePath || '')) {
        foreignDataDscrCache = null;
    }
};

const reconnectBackend = async (backend: Backend): Promise<boolean> => {
    try {
        if (typeof backend.restart === 'function') {
            return await backend.restart() === 'ready';
        }
        return await ensureBackendReady(backend);
    } catch {
        return false;
    }
};

const reloadCurrentDatasetIntoBackend = async (backend: Backend): Promise<boolean> => {
    const sourcePath = getLoadedCodebookSourcePath();
    if (!sourcePath) return false;
    try {
        await fs.promises.access(sourcePath, fs.constants.R_OK);
    } catch {
        return false;
    }
    try {
        const reloaded = await loadCodebook(backend, sourcePath);
        return !!reloaded;
    } catch {
        return false;
    }
};

const isRecoverableBackendError = (error: unknown): boolean => {
    const message = String(error instanceof Error ? error.message : error).toLowerCase();
    return [
        'backend not ready',
        'session terminated',
        'session stopped',
        'session is not initialized',
        'failed to send expression',
        'data processing component',
        'object \'dataset\' not found',
        'object "dataset" not found',
        'dataset not found',
    ].some((part) => message.includes(part));
};

const runOrRecoverLoadedDataset = async (
    backend: Backend,
    cmd: string,
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    try {
        return await runOrThrow(backend, cmd, { ...opts, silent: true });
    } catch (firstError) {
        if (!isRecoverableBackendError(firstError)) throw firstError;
        const reconnected = await reconnectBackend(backend);
        if (!reconnected) throw firstError;
        const reloaded = await reloadCurrentDatasetIntoBackend(backend);
        if (!reloaded) throw firstError;
        return runOrThrow(backend, cmd, opts);
    }
};

const buildForeignDataDscrSectionXml = async (backend: any, sourcePath: string): Promise<string | null> => {
    const t0 = tnow();
    const payload = await runOrRecoverLoadedDataset(backend, 'get_dataDscr_payload()') as Record<string, unknown> | null;
    const varsRaw = (payload && Array.isArray((payload as any).vars)) ? ((payload as any).vars as Array<Record<string, unknown>>) : [];
    const vars = varsRaw.map((v) => ({
        ...v,
        preserve_xml: typeof (v as any)?.var_xml === 'string' && !!String((v as any).var_xml).trim(),
    }));
    const tmpDataDscrPath = path.join(os.tmpdir(), `mp-dataDscr-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`);
    try {
        await writeDataDscrXmlFromPayload({ vars }, tmpDataDscrPath);
        const dataDscrXml = await fs.promises.readFile(tmpDataDscrPath, 'utf8');
        foreignDataDscrCache = { sourcePath: String(sourcePath || ''), sectionXml: dataDscrXml || '', builtAt: Date.now() };
        // exportTimingLog('foreign-dataDscr-build', { ms: tnow() - t0, vars: vars.length, len: dataDscrXml?.length ?? 0 });
        return dataDscrXml || null;
    } finally {
        try { await fs.promises.unlink(tmpDataDscrPath); } catch {}
    }
};

const scheduleForeignDataDscrPrebuild = (backend: any, sourcePath: string) => {
    const src = String(sourcePath || '');
    if (!src) return;
    setTimeout(() => {
        if (foreignDataDscrBuildPromise) return;
        if (isUserActive(1500)) {
            setTimeout(() => scheduleForeignDataDscrPrebuild(backend, src), 1000);
            return;
        }
        foreignDataDscrBuildPromise = (async () => {
            try {
                // exportTimingLog('foreign-dataDscr-prebuild-start', { sourcePath: src });
                const out = await buildForeignDataDscrSectionXml(backend, src);
                // exportTimingLog('foreign-dataDscr-prebuild-done', { sourcePath: src, len: out?.length ?? 0 });
                return out;
            } catch (err) {
                // exportTimingLog('foreign-dataDscr-prebuild-failed', { error: err instanceof Error ? err.message : String(err) });
                return null;
            } finally {
                foreignDataDscrBuildPromise = null;
            }
        })();
    }, 700);
};

const makeShadowPathForSource = (sourcePath: string): string => {
    const base = path.basename(sourcePath || 'codebook.xml').replace(/[^\w.-]+/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(app.getPath('userData'), 'shadowXml');
    return path.join(dir, `${base}.${stamp}.shadow.xml`);
};

const makeStableImportCopyPath = (sourcePath: string): string => {
    const base = path.basename(sourcePath || 'codebook.xml').replace(/[^\w.-]+/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(app.getPath('userData'), 'imports');
    return path.join(dir, `${base}.${stamp}.import.xml`);
};

const escapeXmlText = (s: string): string => {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
};

const escapeXmlAttr = (s: string): string => {
    return escapeXmlText(s).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
};

const toNodeRecord = (v: unknown): Record<string, unknown> | null => {
    return (v && typeof v === 'object') ? (v as Record<string, unknown>) : null;
};

const localName = (name: unknown): string => {
    const s = String(name ?? '');
    const i = s.indexOf(':');
    return (i >= 0 ? s.slice(i + 1) : s).toLowerCase();
};

const serializeJsonNodeToXml = (node: unknown, level = 0): string => {
    const obj = toNodeRecord(node);
    if (!obj) return '';
    const name = typeof obj.name === 'string' ? obj.name : '';
    if (!name) return '';
    const indent = '  '.repeat(level);
    const attrsObj = toNodeRecord(obj.attributes) || toNodeRecord(obj.attrs);
    const attrs = attrsObj
        ? Object.entries(attrsObj).map(([k, v]) => ` ${String(k)}="${escapeXmlAttr(String(v ?? ''))}"`).join('')
        : '';
    const kidsRaw = Array.isArray(obj.children) ? obj.children : [];
    const kids = kidsRaw.map((k) => serializeJsonNodeToXml(k, level + 1)).filter((s) => !!s);
    const hasValue = Object.prototype.hasOwnProperty.call(obj, 'value');
    const value = hasValue ? String(obj.value ?? '') : '';

    if (!kids.length && !hasValue) return `${indent}<${name}${attrs}/>`;
    if (!kids.length) return `${indent}<${name}${attrs}>${escapeXmlText(value)}</${name}>`;
    const body = kids.join('\n');
    if (!hasValue || !value) return `${indent}<${name}${attrs}>\n${body}\n${indent}</${name}>`;
    return `${indent}<${name}${attrs}>${escapeXmlText(value)}\n${body}\n${indent}</${name}>`;
};

const findCodebookRoot = (book: unknown): Record<string, unknown> | null => {
    const root = toNodeRecord(book);
    if (!root) return null;
    if (localName(root.name) === 'codebook') return root;
    // Sometimes normalized payload can be wrapped one level deeper.
    for (const v of Object.values(root)) {
        const r = toNodeRecord(v);
        if (r && localName(r.name) === 'codebook') return r;
    }
    return null;
};

const getTopSectionXmlFromCodebook = (book: unknown, section: string): string | null => {
    const root = findCodebookRoot(book);
    if (!root) return null;
    const sectionLocal = localName(section);
    const kids = Array.isArray(root.children) ? root.children : [];
    const sec = kids.find((k) => {
        const o = toNodeRecord(k);
        return !!o && localName(o.name) === sectionLocal;
    });
    if (!sec) return null;
    // Keep top-level sections indented one level under <codeBook>.
    // Do not trim leading spaces, otherwise children lose one indentation level.
    const xml = serializeJsonNodeToXml(sec, 1).trimEnd();
    return xml || null;
};

const getTopSectionXmlFromLoadedCodebook = (section: string): string | null => {
    return getTopSectionXmlFromCodebook(getLoadedCodebook(), section);
};

export type VarSignalsBatchItem = { name: string; signal: VarSignalPayload };

export const updateDatasetVarSignalsBatchVoid = async (
    backend: any,
    items: VarSignalsBatchItem[]
) => {
    if (!items.length) return;
    try {
        const payload = escapeForR(JSON.stringify({ vars: items }));
        await runOrThrow(
            backend,
            `update_dataset_var_signals_batch("${payload}")`,
            { returnValue: false }
        );
    } catch {
        // ignore; best-effort background task
    }
};

const startBackgroundIndexAndSignals = (hostFilePath: string) => {
    // Abort previous run if any
    if (bgIndexAbort) bgIndexAbort.aborted = true;
    const token = { aborted: false };
    bgIndexAbort = token;

    const index = ((): ReturnType<typeof startVarXmlIndex> | null => {
        try { return startVarXmlIndex(hostFilePath); } catch { return null; }
    })();
    if (!index) return;
    setVarXmlIndex(index);

    const backend = getBackend();
    const names: string[] = [];

    const run = async () => {
        const eagerCount = 60; // hydrate top rows quickly even while user is active
        let eagerProcessed = 0;
        // Wait for some entries to appear; index is filled incrementally.
        for (let tries = 0; tries < 50 && !token.aborted; tries += 1) {
            const current = Array.from(index.vars.keys());
            if (current.length) {
                names.push(...current);
                break;
            }
            await sleep(100);
        }

        const batch: VarSignalsBatchItem[] = [];
        let lastFlushAt = Date.now();
        const flush = async (force = false) => {
            if (!batch.length) return;
            const now = Date.now();
            if (!force) {
                // Keep the UI responsive: do small batches during idle gaps.
                if (eagerProcessed < eagerCount) {
                    if (now - lastFlushAt < 250 && batch.length < 8) return;
                } else {
                    if (now - lastFlushAt < 1800 && batch.length < 20) return;
                }
            }
            const items = batch.splice(0, batch.length);
            lastFlushAt = now;
            await updateDatasetVarSignalsBatchVoid(backend, items);
        };

        // Iterate until the index finishes and we've processed everything discovered.
        let cursor = 0;
        while (!token.aborted) {
            // Pull new names discovered by the stream.
            const current = Array.from(index.vars.keys());
            if (current.length > names.length) {
                names.push(...current.slice(names.length));
            }

            if (cursor >= names.length) {
                if (index.ready) break;
                await sleep(150);
                continue;
            }

            if (eagerProcessed >= eagerCount && isUserActive(1200)) {
                await sleep(200);
                continue;
            }

            const varName = names[cursor++];
            const entry = index.vars.get(varName);
            if (!entry) continue;

            try {
                const xml = await readFragment(index.filePath, entry.start, entry.end);
                try { setVarXmlFragment(varName, xml, entry.prefix || ''); } catch {}
                try { await persistVarFragmentAndOrder(varName, xml); } catch {}
                const signal = deriveVarSignalsFromVarXmlJs(xml);
                if (!signal) continue;
                batch.push({ name: varName, signal });
                eagerProcessed += 1;
                await flush(false);
            } catch {
                // ignore; continue
            }
        }

        if (!token.aborted) await flush(true);
    };

    void run();
};

const scheduleBackgroundIndexAndSignals = (hostFilePath: string, delayMs = 250) => {
    if (bgIndexStartTimer) {
        clearTimeout(bgIndexStartTimer);
        bgIndexStartTimer = null;
    }
    const filePath = String(hostFilePath || '');
    if (!filePath) return;
    bgIndexStartTimer = setTimeout(() => {
        bgIndexStartTimer = null;
        startBackgroundIndexAndSignals(filePath);
    }, Math.max(0, Number(delayMs) || 0));
};

export const rebuildShadowXmlFromState = async () => {
    const sourcePath = getLoadedCodebookSourcePath();
    const shadowPath = getShadowXmlPath();
    const index = getVarXmlIndex();
    const overrides = getAllVarXmlOverrides();
    if (!sourcePath || !shadowPath || !index) {
        return { ok: false, error: 'missing-state' as const };
    }
    try {
        await rebuildShadowXml({
            sourcePath,
            outPath: shadowPath,
            index,
            overrides,
            shouldPause: () => isUserActive(1200),
        });
        return { ok: true as const };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: message };
    }
};

export const exportDdiXmlToPath = async (backend: any, outPath: string) => {
    const tExport = Date.now();
    const sourcePath = getLoadedCodebookSourcePath();
    const shadowPath = getShadowXmlPath();
    const index = getVarXmlIndex();
    const overrides = getAllVarXmlOverrides();
    if (!outPath) return { ok: false as const, error: 'no-target' };
    const sourceExt = path.extname(sourcePath || '').toLowerCase();
    const isForeignSource = !!sourcePath && sourceExt !== '.xml';
    let xml = '';
    // exportTimingLog('start', { outPath, sourcePath, sourceExt, isForeignSource });

    const tBuildXml = Date.now();
    if ((!sourcePath && !shadowPath) || (isForeignSource && !shadowPath)) {
        // Untitled/new codebook without a shadow yet.
        // Also used as a safety fallback for foreign sources when shadow generation failed.
        try {
            const book = getLoadedCodebook();
            xml = serializeJsonNodeToXml(book, 0);
            if (!xml) return { ok: false as const, error: 'missing-xml' };
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false as const, error: message };
        }
    } else {
        // Prefer shadow XML whenever available (XML and foreign flows).
        if (!isForeignSource && shadowPath && index) {
            try {
                const sourceForRebuild = sourcePath || shadowPath;
                if (!sourceForRebuild) return { ok: false as const, error: 'missing-source' };
                await rebuildShadowXml({
                    sourcePath: sourceForRebuild,
                    outPath: shadowPath,
                    index,
                    overrides,
                    shouldPause: () => false,
                });
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                return { ok: false as const, error: message };
            }
        } else if (!isForeignSource) {
            // If we have var overrides but no index/shadow, exporting would lose edits.
            if (overrides.size > 0) return { ok: false as const, error: 'shadow-not-ready' };
        }

        // Never fall back to copying foreign binaries.
        const basePath: string | null = isForeignSource ? shadowPath : (shadowPath || sourcePath);
        if (!basePath) return { ok: false as const, error: 'missing-source' };
        xml = await fs.promises.readFile(basePath, 'utf8');
    }
    // Patch non-dataDscr sections from the JS loaded codebook state.
    const order = ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'];
    const sections = ['docDscr', 'stdyDscr', 'fileDscr', 'otherMat'];

    for (const section of sections) {
        const sectionXml = getTopSectionXmlFromLoadedCodebook(section);
        if (!sectionXml || !sectionXml.trim()) continue;
        xml = spliceTopLevelSection({ xml, section, sectionXml, order });
    }

    // Rebuild dataDscr from current variable XML fragments using a streaming writer.
    // This keeps arbitrary per-variable metadata (qstn/preQTxt/concept/etc.) while avoiding
    // in-memory XML tree serialization in the export path.
    try {
        if (sourcePath && index) {
            const tData = tnow();
            const ordered = Array.from(index.vars.entries())
                .map(([name, e]) => ({ name, entry: e }))
                .sort((a, b) => a.entry.start - b.entry.start);
            const preferredOrder = getVarFragmentOrder();
            const orderedByName = new Map<string, { name: string; entry: { start: number; end: number; prefix: string } }>(
                ordered.map((x) => [String(x.name), x as any])
            );
            const finalOrder = preferredOrder.length
                ? [
                    ...preferredOrder
                        .map((n) => orderedByName.get(String(n)))
                        .filter((x): x is { name: string; entry: { start: number; end: number; prefix: string } } => !!x),
                    ...ordered.filter((x) => !preferredOrder.includes(String(x.name))),
                ]
                : ordered;

            const rows: Array<{ name: string; var_xml: string; preserve_xml?: boolean }> = [];
            const fragmentCache = getAllVarXmlFragments();
            const seen = new Set<string>();
            for (const item of finalOrder) {
                const nm = String(item.name || '');
                if (!nm) continue;
                seen.add(nm);
                const ov = overrides.get(nm);
                if (ov && ov.xml) {
                    rows.push({ name: nm, var_xml: String(ov.xml), preserve_xml: false });
                    try { setVarXmlFragment(nm, String(ov.xml), String(ov.prefix ?? item.entry.prefix ?? '')); } catch {}
                    try { await persistVarFragmentAndOrder(nm, String(ov.xml)); } catch {}
                    continue;
                }
                const dir = getVarFragmentStoreDir();
                if (dir) {
                    try {
                        const filePath = path.join(dir, varFragFileName(nm));
                        const fromDisk = await fs.promises.readFile(filePath, 'utf8');
                        if (fromDisk && fromDisk.trim()) {
                            rows.push({ name: nm, var_xml: fromDisk, preserve_xml: !ov });
                            try { setVarXmlFragment(nm, fromDisk, item.entry.prefix || ''); } catch {}
                            continue;
                        }
                    } catch {}
                }
                const cached = fragmentCache.get(nm);
                if (cached?.xml) {
                    rows.push({ name: nm, var_xml: String(cached.xml), preserve_xml: !ov });
                    try { await persistVarFragmentAndOrder(nm, String(cached.xml)); } catch {}
                } else {
                    return { ok: false as const, error: `fragment-store-incomplete:${nm}` };
                }
            }
            // Include overrides for newly introduced variables that are not part of the original index.
            for (const [nm, ov] of overrides.entries()) {
                const key = String(nm || '');
                if (!key || seen.has(key)) continue;
                if (ov && ov.xml) {
                    rows.push({ name: key, var_xml: String(ov.xml), preserve_xml: false });
                    try { setVarXmlFragment(key, String(ov.xml), String(ov.prefix ?? '')); } catch {}
                    try { await persistVarFragmentAndOrder(key, String(ov.xml)); } catch {}
                }
            }
            // Persist/export order should include all seen rows in current final order.
            try {
                const names = rows.map((r) => String(r.name || '')).filter(Boolean);
                await setVarFragmentOrderAndPersistVoid(names);
            } catch {}

            const tmpDataDscrPath = path.join(os.tmpdir(), `mp-dataDscr-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`);
            try {
                await writeDataDscrXmlFromPayload({ vars: rows }, tmpDataDscrPath);
                const dataDscrXml = await fs.promises.readFile(tmpDataDscrPath, 'utf8');
                if (dataDscrXml && dataDscrXml.trim()) {
                    xml = spliceTopLevelSection({ xml, section: 'dataDscr', sectionXml: dataDscrXml, order });
                }
            } finally {
                try { await fs.promises.unlink(tmpDataDscrPath); } catch {}
            }
            // exportTimingLog('dataDscr-from-fragments', { ms: tnow() - tData, rows: rows.length });
        } else if (isForeignSource) {
            const tData = tnow();
            let dataDscrXml: string | null = null;
            const canUseConvertFastPath = !isDataDscrTouched() && overrides.size === 0;

            if (canUseConvertFastPath) {
                try {
                    const fromConvert = await runOrRecoverLoadedDataset(backend, 'get_dataDscr_from_convert()');
                    if (typeof fromConvert === 'string' && fromConvert.trim()) {
                        dataDscrXml = fromConvert;
                        // exportTimingLog('dataDscr-foreign-convert-hit', { len: dataDscrXml.length });
                    }
                } catch {}
            }

            // Prefer per-variable fragment stitching first (fast path after 20-row priming).
            try {
                if (dataDscrXml) {
                    // Skip fragment/cache paths when direct convert fast path succeeded.
                } else {
                const varNames = await listVariableNames(backend);
                const rows: Array<{ name: string; var_xml: string; preserve_xml?: boolean }> = [];
                const fragmentCache = getAllVarXmlFragments();
                const dir = getVarFragmentStoreDir();
                let complete = varNames.length > 0;
                const missing: string[] = [];

                const findLocalFragment = async (nm: string): Promise<{ xml: string; preserve: boolean } | null> => {
                    const ov = overrides.get(nm);
                    if (ov?.xml) {
                        return { xml: String(ov.xml), preserve: false };
                    }
                    const mem = fragmentCache.get(nm);
                    if (mem?.xml) {
                        return { xml: String(mem.xml), preserve: true };
                    }
                    if (dir) {
                        try {
                            const fp = path.join(dir, varFragFileName(nm));
                            const fromDisk = await fs.promises.readFile(fp, 'utf8');
                            if (fromDisk && fromDisk.trim()) {
                                return { xml: fromDisk, preserve: true };
                            }
                        } catch {}
                    }
                    return null;
                };

                for (const nmRaw of varNames) {
                    const nm = String(nmRaw || '').trim();
                    if (!nm) continue;
                    const found = await findLocalFragment(nm);
                    if (found?.xml) {
                        rows.push({ name: nm, var_xml: found.xml, preserve_xml: found.preserve });
                    } else {
                        missing.push(nm);
                    }
                }

                if (missing.length) {
                    try {
                        const batch = await getVariableMetadataBatch(backend, missing);
                        const byName = new Map<string, { var_xml: string }>();
                        for (const row of batch) {
                            if (!row || typeof row !== 'object') continue;
                            const nm = String((row as any).name ?? '').trim();
                            const vx = String((row as any).var_xml ?? '');
                            if (!nm || !vx.trim()) continue;
                            byName.set(nm, { var_xml: vx });
                        }
                        for (const nm of missing) {
                            const hit = byName.get(nm);
                            if (!hit?.var_xml) continue;
                            rows.push({ name: nm, var_xml: hit.var_xml, preserve_xml: true });
                            try { setVarXmlFragment(nm, hit.var_xml, ''); } catch {}
                            try { await persistVarFragmentAndOrder(nm, hit.var_xml); } catch {}
                        }
                    } catch {}
                }

                if (rows.length !== varNames.filter((x) => String(x || '').trim()).length) {
                    complete = false;
                }
                if (complete && rows.length) {
                    const tmpDataDscrPath = path.join(os.tmpdir(), `mp-dataDscr-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`);
                    try {
                        await writeDataDscrXmlFromPayload({ vars: rows }, tmpDataDscrPath);
                        dataDscrXml = await fs.promises.readFile(tmpDataDscrPath, 'utf8');
                        // exportTimingLog('dataDscr-foreign-fragments-hit', { rows: rows.length });
                    } finally {
                        try { await fs.promises.unlink(tmpDataDscrPath); } catch {}
                    }
                }
                }
            } catch {}
            // Fallback: build from dataset payload when fragments are incomplete.
            if (!dataDscrXml) {
                const canUseCache = !isCodebookDirty();
                if (canUseCache && foreignDataDscrCache && foreignDataDscrCache.sourcePath === String(sourcePath || '') && foreignDataDscrCache.sectionXml) {
                    dataDscrXml = foreignDataDscrCache.sectionXml;
                    // exportTimingLog('dataDscr-foreign-cache-hit', { ageMs: Date.now() - foreignDataDscrCache.builtAt });
                } else {
                    if (canUseCache && foreignDataDscrBuildPromise) {
                        try { await foreignDataDscrBuildPromise; } catch {}
                        if (foreignDataDscrCache && foreignDataDscrCache.sourcePath === String(sourcePath || '') && foreignDataDscrCache.sectionXml) {
                            dataDscrXml = foreignDataDscrCache.sectionXml;
                            // exportTimingLog('dataDscr-foreign-await-hit', { ageMs: Date.now() - foreignDataDscrCache.builtAt });
                        }
                    }
                    if (!dataDscrXml) dataDscrXml = await buildForeignDataDscrSectionXml(backend, String(sourcePath || ''));
                }
            }
            if (dataDscrXml && dataDscrXml.trim()) {
                xml = spliceTopLevelSection({ xml, section: 'dataDscr', sectionXml: dataDscrXml, order });
            }
            // exportTimingLog('dataDscr-foreign-done', { ms: tnow() - tData, len: dataDscrXml?.length ?? 0 });
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: `export-dataDscr-build-failed: ${message}` };
    }

    // Foreign import exports: ensure standard descriptor scaffolding is present.
    try {
        if (sourceExt && sourceExt !== '.xml' && sourcePath) {
            let caseQnty: number | null = null;
            let varQnty: number | null = null;
            try {
                const dims = await runOrThrow(
                    backend,
                    'if (exists("dataset", envir = .GlobalEnv)) list(caseQnty = nrow(dataset), varQnty = ncol(dataset)) else list(caseQnty = NA_integer_, varQnty = NA_integer_)'
                );
                if (dims && typeof dims === 'object') {
                    const d = dims as Record<string, unknown>;
                    const cq = Number((d as any).caseQnty);
                    const vq = Number((d as any).varQnty);
                    caseQnty = Number.isFinite(cq) ? cq : null;
                    varQnty = Number.isFinite(vq) ? vq : null;
                }
            } catch {}
            xml = upsertDocAndFileDescriptors(xml, {
                sourcePath: sourcePath || '',
                caseQnty,
                varQnty,
            });
        }
    } catch {}

    // Measurement is now persisted directly into variable XML (var@nature)
    // when edited, so export should not require an R-side reconciliation pass.

    try {
        const embedded = await runOrRecoverLoadedDataset(backend, 'get_embedded_dataset_b64()');
        if (typeof embedded === 'string' && embedded.trim()) {
            xml = upsertEmbeddedDatasetNoteInXml(xml, embedded);
        }
    } catch {}

    const nulCount = (xml.match(/\u0000/g) || []).length;
    if (nulCount > 0) {
        xml = xml.replace(/\u0000/g, '');
    }
    const firstNonWs = (xml.match(/\S/)?.[0] || '');
    if (firstNonWs !== '<') {
        return { ok: false as const, error: 'export-generated-non-xml-content' };
    }
    await fs.promises.writeFile(outPath, xml, 'utf8');
    // exportTimingLog('done', { totalMs: tnow() - tExport, len: xml.length, outPath });
    return { ok: true as const };
};

export const scheduleShadowRebuild = () => {
    shadowRebuildPending = true;
    if (shadowRebuildInFlight) return;
    shadowRebuildInFlight = (async () => {
        try {
            while (shadowRebuildPending) {
                shadowRebuildPending = false;
                await rebuildShadowXmlFromState();
            }
        } finally {
            shadowRebuildInFlight = null;
        }
    })();
};

export const createCodebookActions = (deps: CodebookActionsDeps) => {
    const getWindow = () => {
        const win = deps.getMainWindow();
        if (win && !win.isDestroyed()) return win;
        return null;
    };

    const broadcastMonolang = () => {
        try {
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    win.webContents.send('monolangChanged', getMonolang());
                }
            });
        } catch {}
    };

    const dumpLoadedCodebook = async (label = 'loaded-codebook'): Promise<string | null> => {
        const current = getLoadedCodebook();
        if (!current) return null;
        try {
            const json = JSON.stringify(current, null, 2);
            const p = await utils.writeDiagnosticFile(label, json, deps.dropTempDir);
            const win = getWindow();
            win?.webContents.send('consolog', '[codebookActions] dumped loaded codebook to: ' + p);
            return p;
        } catch (err) {
            try { console.error('[codebookActions] failed to dump loaded codebook', err); } catch {}
            return null;
        }
    };

    const loadCodebookFile = async (hostFilePath: string) => {
        const totalStart = tnow();
        timingLog('loadCodebookFile:start', { hostFilePath });
        if (!utils.isSupportedFile(hostFilePath, SUPPORTED_CODEBOOK_EXTENSIONS)) {
            dialog.showErrorBox(
                i18n.t('messages.load.failed'),
                i18n.t('messages.load.unsupported')
            );
            timingLog('loadCodebookFile:unsupported', { ms: tnow() - totalStart });
            return;
        }

        const backend = getBackend();
        const win = getWindow();
        const ext = path.extname(hostFilePath || '').toLowerCase();
        const isXmlInput = ext === '.xml';
        if (win) {
            try {
                const fname = path.basename(hostFilePath || '');
                const msg = isXmlInput
                    ? (fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader'))
                    : (fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader'));
                win.webContents.send('addCover', msg);
            } catch {
                win.webContents.send('addCover', i18n.t('page.main.loader'));
            }
        }

        try {
            // If the caller might delete the file (ex. drop temp dir), create a durable copy and treat it as source.
            let stableSourcePath = hostFilePath;
            try {
                if (hostFilePath.startsWith(deps.dropTempDir)) {
                    const copyStart = tnow();
                    const p = makeStableImportCopyPath(hostFilePath);
                    await fs.promises.mkdir(path.dirname(p), { recursive: true });
                    await fs.promises.copyFile(hostFilePath, p);
                    stableSourcePath = p;
                    timingLog('loadCodebookFile:stable-copy', { ms: tnow() - copyStart });
                }
            } catch {
                stableSourcePath = hostFilePath;
            }

            const effectiveLoadPath = stableSourcePath;

            const loadOnce = async () => loadCodebook(backend, effectiveLoadPath, {
                onStage: (stage) => {
                    if (!win || win.isDestroyed()) return;
                    try {
                        const fname = path.basename(effectiveLoadPath || '');
                        const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                        win.webContents.send('addCover', msg);
                    } catch {}
                },
            });
            const backendLoadStart = tnow();
            let codebook = await loadOnce();
            timingLog('loadCodebookFile:loadCodebook-call', { ms: tnow() - backendLoadStart });
            if (!codebook) {
                try { win?.webContents.send('addCover', i18n.t('messages.native.reconnecting')); } catch {}
                const reconnected = await reconnectBackend(backend);
                if (reconnected) {
                    const retryStart = tnow();
                    codebook = await loadOnce();
                    timingLog('loadCodebookFile:retry-loadCodebook-call', { ms: tnow() - retryStart });
                }
                if (!codebook) {
                    dialog.showErrorBox(i18n.t('messages.load.failed'), i18n.t('messages.native.connectionLost'));
                    timingLog('loadCodebookFile:no-codebook', { ms: tnow() - totalStart });
                    return;
                }
            }
            setLoadedCodebook(codebook);
            setLoadedCodebookSourcePath(effectiveLoadPath);
            setLoadedCodebookExportHintPath(stableSourcePath);
            setLoadedCodebookSavePath(isXmlInput ? stableSourcePath : null);
            setCodebookDirty(false);
            setDataDscrTouched(false);
            invalidateForeignDataDscrCache(effectiveLoadPath);
            // Reset shadow/override state for the newly loaded codebook.
            clearVarXmlOverrides();
            clearVarXmlFragments();
            clearVarFragmentStore();
            const shadowPath = makeShadowPathForSource(effectiveLoadPath);
            setShadowXmlPath(shadowPath);
            const fragDir = `${shadowPath}.vars`;
            setVarFragmentStoreDir(fragDir);
            setVarFragmentOrder([]);
            try {
                await fs.promises.rm(fragDir, { recursive: true, force: true });
                await fs.promises.mkdir(fragDir, { recursive: true });
            } catch {}
            // Keep a shadow XML file ready for export.
            try {
                const shadowStart = tnow();
                await fs.promises.mkdir(path.dirname(shadowPath), { recursive: true });
                if (isXmlInput) {
                    await fs.promises.copyFile(effectiveLoadPath, shadowPath);
                } else {
                    const book = getLoadedCodebook();
                    const xml = serializeJsonNodeToXml(book, 0);
                    await fs.promises.writeFile(shadowPath, xml, 'utf8');
                }
                timingLog('loadCodebookFile:shadow-copy', { ms: tnow() - shadowStart });
            } catch {
                setShadowXmlPath(null);
            }
            // Background: delay var index/signals so early variable metadata prefetch
            // gets backend priority right after load.
            if (isXmlInput) scheduleBackgroundIndexAndSignals(effectiveLoadPath, 250);
            else if (ENABLE_FOREIGN_DATADSCR_PREBUILD) {
                // Optional prebuild for profiling. Disabled by default because the
                // single native-R backend queue would otherwise block on-demand
                // variable stats behind a full dataDscr rebuild for large files.
                scheduleForeignDataDscrPrebuild(backend, effectiveLoadPath);
            }
            broadcastMonolang();
            if (win && !win.isDestroyed()) {
                win.webContents.send('xmlcodebook', getLoadedCodebook());
            }
            timingLog('loadCodebookFile:done', { ms: tnow() - totalStart });
        } finally {
            if (win && !win.isDestroyed()) {
                win.webContents.send('removeCover');
            }
        }
    };

    const promptLoadCodebook = async (): Promise<void> => {
        const win = getWindow();
        if (!win) return;
        const { canceled, filePaths } = await dialog.showOpenDialog(win, {
            title: i18n.t('menu.file.loadtitle'),
            filters: [
                {
                    name: i18n.t('menu.file.loadfilter'),
                    extensions: SUPPORTED_CODEBOOK_EXTENSIONS,
                },
            ],
            properties: ['openFile']
        });
        if (canceled || !filePaths || filePaths.length === 0) return;
        const filePath = filePaths[0];
        // Remember load source so export default directory can follow UX expectations.
        try { setLoadedCodebookImportSource('menu'); } catch {}
        await loadCodebookFile(filePath);
    };

    const doSaveToPath = async (filePath: string): Promise<boolean> => {
        const win = getWindow();
        if (!win) return false;
        // Commit any in-progress inline edit before export (change+blur), so
        // Documentation/Variables drafts are materialized to backend state.
        try {
            await win.webContents.executeJavaScript(
                `(() => {
                    try {
                        const a = document.activeElement;
                        if (!a) return true;
                        try { a.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
                        try { a.blur(); } catch {}
                        return true;
                    } catch { return false; }
                })()`,
                true
            );
        } catch {}
        const sourcePath = getLoadedCodebookExportHintPath() || getLoadedCodebookSourcePath();
        const codebook = getLoadedCodebook();
        if (!codebook) {
            dialog.showErrorBox(i18n.t('messages.export.failed'), i18n.t('messages.export.nocodebook'));
            return false;
        }

        try {
            try {
                const fname = path.basename(filePath || '');
                const msg = fname ? `Exporting ${fname}...` : i18n.t('page.main.loader');
                win.webContents.send('addCover', msg);
            } catch {
                win.webContents.send('addCover', i18n.t('page.main.loader'));
            }
            // Guarantee fragment-store completeness before stitch-only export (XML sources only).
            try {
                const src = getLoadedCodebookSourcePath();
                const srcExt = path.extname(src || '').toLowerCase();
                const hasXmlIndex = !!getVarXmlIndex();
                const requireFragments = !!src && srcExt === '.xml' && hasXmlIndex;
                if (requireFragments) {
                    const prep = await ensureVarFragmentStoreComplete({
                        onProgress: (done, total) => {
                            try {
                                if (total > 0) {
                                    win.webContents.send('addCover', `Preparing variable XML ${done}/${total}...`);
                                }
                            } catch {}
                        },
                    });
                    if (!prep.ok) {
                        const msg = typeof (prep as any).error === 'string' ? (prep as any).error : 'fragment-store-not-ready';
                        dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
                        return false;
                    }
                }
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                dialog.showErrorBox(i18n.t('messages.export.failed'), `fragment-hydration-failed: ${msg}`);
                return false;
            }
            try {
                const fname = path.basename(filePath || '');
                const msg = fname ? `Exporting ${fname}...` : i18n.t('page.main.loader');
                win.webContents.send('addCover', msg);
            } catch {}
            const res = await exportDdiXmlToPath(getBackend(), filePath);
            if (!res.ok) {
                const msg = typeof (res as any).error === 'string' ? (res as any).error : i18n.t('messages.export.failed');
                dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
                return false;
            }
            setLoadedCodebookSavePath(filePath);
            setCodebookDirty(false);
            return true;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
            return false;
        } finally {
            try { win.webContents.send('removeCover'); } catch {}
        }
    };

    const promptSaveAsDDIXml = async (): Promise<boolean> => {
        const win = getWindow();
        if (!win) return false;
        const sourcePath = getLoadedCodebookExportHintPath() || getLoadedCodebookSourcePath();
        const defaultBase = path.basename(sourcePath || 'codeBook.xml');
        const baseNoExt = defaultBase.replace(/\.[^.]+$/i, '');
        const defaultName = `${baseNoExt || 'codeBook'}.xml`;
        const importSource = getLoadedCodebookImportSource();
        const defaultDir = (importSource === 'menu' && sourcePath)
            ? path.dirname(sourcePath)
            : os.homedir();
        const currentSave = getLoadedCodebookSavePath();
        const { canceled, filePath } = await dialog.showSaveDialog(win, {
            title: i18n.t('menu.file.saveastitle'),
            defaultPath: currentSave || path.join(defaultDir, defaultName),
            filters: [{ name: i18n.t('menu.file.savefilter'), extensions: ['xml'] }],
        });
        if (canceled || !filePath) return false;
        return await doSaveToPath(filePath);
    };

    const promptSaveDDIXml = async (): Promise<boolean> => {
        const currentSave = getLoadedCodebookSavePath();
        if (!currentSave) return await promptSaveAsDDIXml();
        return await doSaveToPath(currentSave);
    };

    const newCodebook = async (): Promise<void> => {
        const win = getWindow();
        if (win) {
            try { win.webContents.send('addCover', i18n.t('menu.file.new')); } catch {}
        }

        try {
            if (bgIndexStartTimer) {
                clearTimeout(bgIndexStartTimer);
                bgIndexStartTimer = null;
            }
            if (bgIndexAbort) bgIndexAbort.aborted = true;
            setLoadedCodebook({ name: 'codeBook', children: [] } as JsonValue);
            setLoadedCodebookSourcePath(null);
            setLoadedCodebookExportHintPath(null);
            setLoadedCodebookSavePath(null);
            setLoadedCodebookImportSource('unknown');
            setCodebookDirty(false);
            setDataDscrTouched(false);
            clearVarXmlOverrides();
            clearVarXmlFragments();
            clearVarFragmentStore();
            setShadowXmlPath(null);
            setVarXmlIndex(null);

            broadcastMonolang();

            try {
                BrowserWindow.getAllWindows().forEach((w) => {
                    if (!w.isDestroyed()) w.webContents.send('xmlcodebook', getLoadedCodebook());
                });
            } catch {}
        } finally {
            if (win && !win.isDestroyed()) {
                try { win.webContents.send('removeCover'); } catch {}
            }
        }
    };

    return {
        broadcastMonolang,
        dumpLoadedCodebook,
        invalidateForeignDataDscrCache,
        loadCodebookFile,
        newCodebook,
        persistVarFragmentShadowVoid,
        setVarFragmentOrderAndPersistVoid,
        promptLoadCodebook,
        promptSaveDDIXml,
        promptSaveAsDDIXml,
        // backward-compatible alias (to be removed)
        promptExportDDIXml: promptSaveAsDDIXml,
    };
};
