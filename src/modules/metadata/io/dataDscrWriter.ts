/** Streams variable metadata into a namespace-correct DDI data-description section. */

import * as fs from 'fs';
import * as path from 'path';
import { normalizeVarXmlFragmentJs } from '../mutations/codebookMutations';

type PayloadFreq = { value?: unknown; freq?: unknown };
type PayloadLabel = { value?: unknown; label?: unknown };
type PayloadVar = {
    id?: unknown;
    name?: unknown;
    var_xml?: unknown;
    preserve_xml?: unknown;
    label?: unknown;
    type?: unknown;
    width?: unknown;
    decimals?: unknown;
    nature?: unknown;
    labels?: PayloadLabel[] | unknown;
    missing_values?: unknown[] | unknown;
    missing_range?: unknown[] | unknown;
    freqs?: PayloadFreq[] | unknown;
};

type DataDscrPayload = {
    vars?: PayloadVar[] | unknown;
};

const writeChunk = (ws: fs.WriteStream, chunk: string): Promise<void> => {
    return new Promise((resolve, reject) => {
        const ok = ws.write(chunk, (err) => (err ? reject(err) : resolve()));
        if (!ok) ws.once('drain', resolve);
    });
};

const escText = (s: unknown): string => {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
};

const escAttr = (s: unknown): string => {
    return escText(s).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
};

const asList = <T>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);

const asTrim = (x: unknown): string => String(x ?? '').trim();
const normalizeNature = (x: unknown): string => {
    const s = String(x ?? '').trim().toLowerCase();
    if (s === 'nominal' || s === 'ordinal' || s === 'interval' || s === 'ratio' || s === 'percent' || s === 'other') return s;
    return '';
};
const generateId = (nchars = 16): string => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const alnum = `${letters}0123456789`;
    let out = letters[Math.floor(Math.random() * letters.length)] || 'A';
    for (let i = 1; i < nchars; i += 1) {
        out += alnum[Math.floor(Math.random() * alnum.length)] || '0';
    }
    return out;
};

const isFiniteInt = (x: unknown): boolean => {
    const n = Number(x);
    return Number.isFinite(n) && Math.floor(n) === n;
};

const isFiniteNum = (x: unknown): boolean => Number.isFinite(Number(x));

const isMissingByRules = (value: string, missingSet: Set<string>, mr: { min: number; max: number } | null): boolean => {
    if (!value) return false;
    if (missingSet.has(value)) return true;
    if (!mr) return false;
    const n = Number(value);
    return Number.isFinite(n) && n >= mr.min && n <= mr.max;
};

const reindentXmlFragment = (xml: string, targetIndent: string): string => {
    const canonical = normalizeVarXmlFragmentJs(String(xml || ''));
    const src = String(canonical || '')
        .replace(/^(?:[ \t]*\r?\n)+/, '')
        .replace(/(?:\r?\n[ \t]*)+$/, '');
    if (!src) return '';
    const lines = src.replace(/\r\n/g, '\n').split('\n');
    const out = lines.map((ln) => {
        if (!ln.trim()) return '';
        return `${targetIndent}${ln}`;
    });
    return `${out.join('\n')}\n`;
};

const rebaseFragmentIndent = (xml: string, targetIndent: string): string => {
    const src = String(xml || '')
        .replace(/^(?:[ \t]*\r?\n)+/, '')
        .replace(/(?:\r?\n[ \t]*)+$/, '');
    if (!src) return '';
    const lines = src.replace(/\r\n/g, '\n').split('\n');
    const nonEmpty = lines.filter((ln) => ln.trim().length > 0);
    if (!nonEmpty.length) return '';
    const commonIndent = nonEmpty.reduce((acc, ln) => {
        const cur = (ln.match(/^[ \t]*/) || [''])[0];
        if (acc === null) return cur;
        let i = 0;
        while (i < acc.length && i < cur.length && acc[i] === cur[i]) i += 1;
        return acc.slice(0, i);
    }, null as string | null) ?? '';
    const out = lines.map((ln) => {
        if (!ln.trim()) return '';
        const stripped = ln.startsWith(commonIndent) ? ln.slice(commonIndent.length) : ln.replace(/^[ \t]*/, '');
        return `${targetIndent}${stripped}`;
    });
    return `${out.join('\n')}\n`;
};

export const writeDataDscrXmlFromPayload = async (
    payload: DataDscrPayload,
    outPath: string
): Promise<void> => {
    await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
    const ws = fs.createWriteStream(outPath, { encoding: 'utf8' });
    try {
        for (const chunk of dataDscrXmlChunksFromPayload(payload)) {
            await writeChunk(ws, chunk);
        }
    } finally {
        await new Promise<void>((resolve) => ws.end(() => resolve()));
    }
};

export const dataDscrXmlChunksFromPayload = function* (
    payload: DataDscrPayload
): Generator<string> {
    const vars = asList<PayloadVar>(payload?.vars);
    yield '  <dataDscr>\n';

    for (const row of vars) {
        const varXml = String((row as any)?.var_xml ?? '').trim();
        if (varXml) {
            const preserve = !!((row as any)?.preserve_xml);
            yield preserve
                ? rebaseFragmentIndent(String((row as any)?.var_xml ?? ''), '    ')
                : reindentXmlFragment(varXml, '    ');
            continue;
        }

        const name = asTrim(row?.name);
        if (!name) continue;
        const id = asTrim((row as any)?.id) || generateId(16);
        const label = asTrim(row?.label);
        const type = asTrim(row?.type).toLowerCase();
        const widthRaw = Number(row?.width);
        const decRaw = Number(row?.decimals);
        const width = Number.isFinite(widthRaw) ? Math.max(1, Math.trunc(widthRaw)) : null;
        const dec = Number.isFinite(decRaw) ? Math.max(0, Math.trunc(decRaw)) : 0;
        const nature = normalizeNature((row as any)?.nature);

        const varAttrs: string[] = [`ID="${escAttr(id)}"`, `name="${escAttr(name)}"`];
        if (Number.isFinite(dec)) varAttrs.push(`dcml="${dec}"`);
        if (nature) varAttrs.push(`nature="${escAttr(nature)}"`);
        yield `    <var ${varAttrs.join(' ')}>\n`;
        if (label) yield `      <labl>${escText(label)}</labl>\n`;

        if (type === 'numeric' || type === 'date') {
            const valueWidth = width ?? 8;
            yield `      <varFormat type="numeric">F${valueWidth}.${dec}</varFormat>\n`;
        } else if (type === 'string' || type === 'character' || type === 'catchar') {
            const valueWidth = width ?? 255;
            yield `      <varFormat type="character">A${valueWidth}</varFormat>\n`;
        }

        const missingValues = asList<unknown>(row?.missing_values)
            .map((value) => String(value ?? '').trim())
            .filter(Boolean);
        const missingSet = new Set<string>(missingValues);
        const rangeValues = asList<unknown>(row?.missing_range);
        const rangeMin = Number(rangeValues[0]);
        const rangeMax = Number(rangeValues[1]);
        const missingRange = Number.isFinite(rangeMin) && Number.isFinite(rangeMax)
            ? { min: Math.min(rangeMin, rangeMax), max: Math.max(rangeMin, rangeMax) }
            : null;

        const freqMap = new Map<string, number>();
        for (const freq of asList<PayloadFreq>(row?.freqs)) {
            const value = asTrim(freq?.value);
            if (!value) continue;
            const count = Number(freq?.freq);
            freqMap.set(value, Number.isFinite(count) ? Math.trunc(count) : 0);
        }

        const labelRows = asList<PayloadLabel>(row?.labels).filter((item) => {
            return !!asTrim(item?.value) && !!asTrim(item?.label);
        });
        for (const item of labelRows) {
            const value = asTrim(item?.value);
            const itemLabel = asTrim(item?.label);
            const missing = isMissingByRules(value, missingSet, missingRange);
            yield missing ? '      <catgry missing="Y">\n' : '      <catgry>\n';
            yield `        <catValu>${escText(value)}</catValu>\n`;
            yield `        <labl>${escText(itemLabel)}</labl>\n`;
            yield `        <catStat type="freq">${freqMap.get(value) ?? 0}</catStat>\n`;
            yield '      </catgry>\n';
        }

        if (missingRange && (isFiniteNum(missingRange.min) || isFiniteNum(missingRange.max))) {
            const units = isFiniteInt(missingRange.min) && isFiniteInt(missingRange.max) ? 'INT' : 'REAL';
            yield '      <invalrng>\n';
            yield `        <range UNITS="${units}" min="${escAttr(missingRange.min)}" max="${escAttr(missingRange.max)}"/>\n`;
            yield '      </invalrng>\n';
        }

        yield '    </var>\n';
    }

    yield '  </dataDscr>\n';
};

export const dataDscrXmlStreamFromPayload = (
    payload: DataDscrPayload
): ReadableStream<BlobPart> => {
    const chunks = dataDscrXmlChunksFromPayload(payload);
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
