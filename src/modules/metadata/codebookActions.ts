import { app, BrowserWindow, dialog } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { i18n } from '../../i18n';
import * as utils from '../../library/utils';
import { getBackend } from '../backend';
import { ensureBackendReady, runOrThrow } from '../backend/helpers';
import { escapeForR } from '../backend/rUtils';
import { SUPPORTED_CODEBOOK_EXTENSIONS } from './codebook.constants';
import type { DDIBundle, JsonValue } from './dditree.types';
import { getDDIElement, getLoadedCodebook, getLoadedCodebookExportHintPath, getLoadedCodebookImportSource, getMonolang, setCodebookDirty, setLoadedCodebook, setLoadedCodebookExportHintPath, setLoadedCodebookImportSource } from './codebook';
import {
    clearVarXmlOverrides,
    getAllVarXmlOverrides,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarXmlIndex,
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

const TIMING_LOGS = false; // process.env.MP_TIMING_LOGS === '1' || process.env.NODE_ENV === 'development';
const tnow = () => Date.now();
const timingLog = (label: string, details?: Record<string, unknown>) => {
    if (!TIMING_LOGS) return;
    try {
        // if (details) console.log(`[Timing] ${label}`, details);
        // else console.log(`[Timing] ${label}`);
    } catch {}
};

let ddiwrPrewarmDone = false;
let ddiwrPrewarmPromise: Promise<void> | null = null;

const ensureDdiwrWarm = async (backend: any): Promise<void> => {
    if (ddiwrPrewarmDone) return;
    if (ddiwrPrewarmPromise) {
        await ddiwrPrewarmPromise;
        return;
    }
    ddiwrPrewarmPromise = (async () => {
        try {
            // Namespace touch only; warms package loading without changing state.
            await runOrThrow(backend, 'invisible(DDIwR::getEnv())', { returnValue: false });
            ddiwrPrewarmDone = true;
        } catch {
            // Keep lazy behavior; foreign load will still attempt and surface errors if needed.
        } finally {
            ddiwrPrewarmPromise = null;
        }
    })();
    await ddiwrPrewarmPromise;
};

const scheduleDdiwrPrewarmWhenIdle = (backend: any) => {
    if (ddiwrPrewarmDone || ddiwrPrewarmPromise) return;
    const attempt = () => {
        if (ddiwrPrewarmDone || ddiwrPrewarmPromise) return;
        // Delay until the user is not actively interacting with the UI.
        if (isUserActive(1800)) {
            setTimeout(attempt, 1200);
            return;
        }
        void ensureDdiwrWarm(backend);
    };
    setTimeout(attempt, 1200);
};

const convertForeignInputToXml = async (
    backend: any,
    hostSourcePath: string
): Promise<string> => {
    const src = String(hostSourcePath || '');
    if (!src) throw new Error('Missing source path.');
    const base = path.basename(src, path.extname(src) || undefined).replace(/[^\w.-]+/g, '_') || 'import';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.join(app.getPath('userData'), 'imports');
    const outHostPath = path.join(outDir, `${base}.${stamp}.converted.xml`);
    await fs.promises.mkdir(outDir, { recursive: true });

    let fromForR = src;
    let toForR = outHostPath;
    if (backend?.capabilities?.supportsHostMounts && typeof backend.mount === 'function') {
        const srcDir = path.dirname(src);
        const srcName = path.basename(src);
        const outDirHost = path.dirname(outHostPath);
        const outName = path.basename(outHostPath);
        await backend.mount({ what: srcDir, where: '/hostin' });
        await backend.mount({ what: outDirHost, where: '/hostout' });
        fromForR = `/hostin/${srcName}`;
        toForR = `/hostout/${outName}`;
    }

    await runOrThrow(
        backend,
        `DDIwR::convert("${escapeForR(fromForR)}", to = "${escapeForR(toForR)}")`,
        { returnValue: false }
    );
    return outHostPath;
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
    // command-size edge cases in Electron/WebR for bigger embedded payloads.
    // (R still supports direct load_embedded_dataset_b64(); file handoff is the fast/stable path.)
    const tmpDir = os.tmpdir();
    const prepStart = tnow();
    const fileName = `mp-rawdata-${Date.now()}-${Math.random().toString(36).slice(2)}.b64`;
    const hostPath = path.join(tmpDir, fileName);
    await fs.promises.writeFile(hostPath, payload, 'utf8');
    timingLog('dataset-b64:write-temp', { ms: tnow() - prepStart, bytes: payload.length });
    try {
        if (backend?.mode === 'webr' && backend?.capabilities?.supportsHostMounts && typeof backend.mount === 'function') {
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
            if (backend?.mode === 'webr') {
                try { opts?.onStage?.('loading-ddiwr'); } catch {}
                await ensureDdiwrWarm(backend);
                try { opts?.onStage?.('loading-file'); } catch {}
            }
            // Foreign inputs should still hydrate dataset for Variables/Statistics,
            // but dataDscr is intentionally hidden in the main tree UI.
            const initCmd = `codeBook <- DDIwR::getCodebook("${escapeForR(filePath)}", ignore = "dataDscr", dataset = TRUE)`;
            const parseStart = tnow();
            await runOrThrow(backend, initCmd, { returnValue: false });
            timingLog('loadCodebook:getCodebook(foreign)', { ms: tnow() - parseStart });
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
            // XML-first flow: prioritize XML + variable prefetch path, then warm DDIwR lazily.
            if (backend?.mode === 'webr') scheduleDdiwrPrewarmWhenIdle(backend);
        }
        let normalized: JsonValue | null = parsedFromJs;
        if (!normalized) {
            const normalizeStart = tnow();
            normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)') as JsonValue;
            timingLog('loadCodebook:normalize_codebook', { ms: tnow() - normalizeStart });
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
        const result = await runOrThrow(backend, 'variable_names()');
        return decodeStringArray(result);
    } catch {
        return [];
    }
};

export const listVariableMetadata: Types.ListVariableMetadata = async (backend) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return [];

    try {
        const result = await runOrThrow(backend, 'list_variables()');
        return Array.isArray(result) ? result : [];
    } catch {
        return [];
    }
};

export const getVariableMetadataOne: Types.GetVariableMetadataOne = async (backend, name) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const result = await runOrThrow(backend, `get_variable_meta("${escapeForR(name)}")`);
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
        const result = await runOrThrow(backend, command);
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
        const result = await runOrThrow(backend, command);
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
        const result = await runOrThrow(backend, command);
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
        const result = await runOrThrow(backend, command);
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

    // Portability: persist measurement in XML var@nature, not only in embedded dataset attrs.
    try {
        const raw = await runOrThrow(backend, 'get_variable_measure_map()');
        let measures: Array<{ name: string; measure: string }> = [];
        if (Array.isArray(raw)) {
            measures = (raw as unknown[])
                .map((x) => (x && typeof x === 'object') ? x as any : null)
                .filter((x): x is { name: string; measure: string } => !!x && typeof x.name === 'string');
        } else if (raw && typeof raw === 'object') {
            const obj = raw as Record<string, unknown>;
            const names = Array.isArray(obj.name) ? obj.name : [];
            const vals = Array.isArray(obj.measure) ? obj.measure : [];
            measures = names.map((n, i) => ({ name: String(n ?? ''), measure: String(vals[i] ?? '') }));
        }
        if (measures.length) {
            xml = upsertVarNatureAttributesInXml(xml, measures);
        }
    } catch {}

    try {
        const embedded = await runOrThrow(backend, 'get_embedded_dataset_b64()');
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
                    : (backend.mode === 'webr'
                        ? 'Loading DDIwR...'
                        : (fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader')));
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

            let effectiveLoadPath = stableSourcePath;
            if (!isXmlInput) {
                if (backend.mode === 'webr') {
                    try { win?.webContents.send('addCover', 'Loading DDIwR...'); } catch {}
                    await ensureDdiwrWarm(backend);
                }
                try {
                    const fname = path.basename(stableSourcePath || hostFilePath || '');
                    const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                    win?.webContents.send('addCover', msg);
                } catch {}
                effectiveLoadPath = await convertForeignInputToXml(backend, stableSourcePath);
            }

            const backendLoadStart = tnow();
            const codebook = await loadCodebook(backend, effectiveLoadPath, {
                onStage: (stage) => {
                    if (!win || win.isDestroyed() || backend.mode !== 'webr') return;
                    try {
                        if (stage === 'loading-ddiwr') {
                            win.webContents.send('addCover', 'Loading DDIwR...');
                        } else if (stage === 'loading-file') {
                            const fname = path.basename(effectiveLoadPath || '');
                            const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                            win.webContents.send('addCover', msg);
                        }
                    } catch {}
                },
            });
            timingLog('loadCodebookFile:loadCodebook-call', { ms: tnow() - backendLoadStart });
            if (!codebook) {
                // Do not fall back automatically; user can switch explicitly.
                timingLog('loadCodebookFile:no-codebook', { ms: tnow() - totalStart });
                return;
            }
            setLoadedCodebook(codebook);
            setLoadedCodebookSourcePath(effectiveLoadPath);
            setLoadedCodebookExportHintPath(stableSourcePath);
            setCodebookDirty(false);
            // Reset shadow/override state for the newly loaded codebook.
            clearVarXmlOverrides();
            const shadowPath = makeShadowPathForSource(effectiveLoadPath);
            setShadowXmlPath(shadowPath);
            // Keep a shadow XML file ready for export.
            try {
                const tshadow = Date.now();
                const shadowStart = tnow();
                await fs.promises.mkdir(path.dirname(shadowPath), { recursive: true });
                await fs.promises.copyFile(effectiveLoadPath, shadowPath);
                timingLog('loadCodebookFile:shadow-copy', { ms: tnow() - shadowStart });
            } catch {
                setShadowXmlPath(null);
            }
            // Background: delay var index/signals so early variable metadata prefetch
            // gets backend priority right after load.
            scheduleBackgroundIndexAndSignals(effectiveLoadPath, 250);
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

    const promptExportDDIXml = async (): Promise<void> => {
        const win = getWindow();
        if (!win) return;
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
            return;
        }

        const defaultBase = path.basename(sourcePath || 'codeBook.xml');
        const baseNoExt = defaultBase.replace(/\.[^.]+$/i, '');
        const defaultName = `${baseNoExt || 'codeBook'}.export.xml`;

        const importSource = getLoadedCodebookImportSource();
        const defaultDir = (importSource === 'menu' && sourcePath)
            ? path.dirname(sourcePath)
            : os.homedir();

        const { canceled, filePath } = await dialog.showSaveDialog(win, {
            title: i18n.t('menu.file.exportddititle'),
            defaultPath: path.join(defaultDir, defaultName),
            filters: [{ name: i18n.t('menu.file.exportddifilter'), extensions: ['xml'] }],
        });
        if (canceled || !filePath) return;

        try {
            try {
                const fname = path.basename(filePath || '');
                const msg = fname ? `Exporting ${fname}...` : i18n.t('page.main.loader');
                win.webContents.send('addCover', msg);
            } catch {
                win.webContents.send('addCover', i18n.t('page.main.loader'));
            }
            const res = await exportDdiXmlToPath(getBackend(), filePath);
            if (!res.ok) {
                const msg = typeof (res as any).error === 'string' ? (res as any).error : i18n.t('messages.export.failed');
                dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
                return;
            }
            setCodebookDirty(false);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
        } finally {
            try { win.webContents.send('removeCover'); } catch {}
        }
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
            setLoadedCodebookImportSource('unknown');
            setCodebookDirty(false);
            clearVarXmlOverrides();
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
        loadCodebookFile,
        newCodebook,
        promptLoadCodebook,
        promptExportDDIXml,
    };
};
