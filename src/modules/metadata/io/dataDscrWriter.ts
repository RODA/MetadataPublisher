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
    const vars = asList<PayloadVar>(payload?.vars);
    await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
    const ws = fs.createWriteStream(outPath, { encoding: 'utf8' });
    try {
        await writeChunk(ws, '  <dataDscr>\n');

        for (const row of vars) {
            const varXml = String((row as any)?.var_xml ?? '').trim();
            if (varXml) {
                const preserve = !!((row as any)?.preserve_xml);
                if (preserve) {
                    await writeChunk(ws, rebaseFragmentIndent(String((row as any)?.var_xml ?? ''), '    '));
                } else {
                    await writeChunk(ws, reindentXmlFragment(varXml, '    '));
                }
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
            await writeChunk(ws, `    <var ${varAttrs.join(' ')}>\n`);
            if (label) await writeChunk(ws, `      <labl>${escText(label)}</labl>\n`);

            if (type === 'numeric' || type === 'date') {
                const w = width ?? 8;
                await writeChunk(ws, `      <varFormat type="numeric">F${w}.${dec}</varFormat>\n`);
            } else if (type === 'string' || type === 'character' || type === 'catchar') {
                const w = width ?? 255;
                await writeChunk(ws, `      <varFormat type="character">A${w}</varFormat>\n`);
            }

            const missingValues = asList<unknown>(row?.missing_values).map((x) => String(x ?? '').trim()).filter(Boolean);
            const missingSet = new Set<string>(missingValues);
            const mrArr = asList<unknown>(row?.missing_range);
            const mrMin = Number(mrArr[0]);
            const mrMax = Number(mrArr[1]);
            const missingRange = (Number.isFinite(mrMin) && Number.isFinite(mrMax))
                ? { min: Math.min(mrMin, mrMax), max: Math.max(mrMin, mrMax) }
                : null;

            const freqRows = asList<PayloadFreq>(row?.freqs);
            const freqMap = new Map<string, number>();
            for (const fr of freqRows) {
                const v = asTrim(fr?.value);
                if (!v) continue;
                const f = Number(fr?.freq);
                freqMap.set(v, Number.isFinite(f) ? Math.trunc(f) : 0);
            }

            const labelRows = asList<PayloadLabel>(row?.labels).filter((lr) => {
                const v = asTrim((lr as any)?.value);
                const l = asTrim((lr as any)?.label);
                // Only materialize category nodes when both value and label exist.
                return !!v && !!l;
            });
            for (const lr of labelRows) {
                const v = asTrim(lr?.value);
                const l = asTrim(lr?.label);
                if (!v) continue;
                const missing = isMissingByRules(v, missingSet, missingRange);
                await writeChunk(ws, missing ? '      <catgry missing="Y">\n' : '      <catgry>\n');
                await writeChunk(ws, `        <catValu>${escText(v)}</catValu>\n`);
                await writeChunk(ws, `        <labl>${escText(l)}</labl>\n`);
                await writeChunk(ws, `        <catStat type="freq">${freqMap.get(v) ?? 0}</catStat>\n`);
                await writeChunk(ws, '      </catgry>\n');
            }

            if (missingRange && (isFiniteNum(missingRange.min) || isFiniteNum(missingRange.max))) {
                const units = (isFiniteInt(missingRange.min) && isFiniteInt(missingRange.max)) ? 'INT' : 'REAL';
                await writeChunk(ws, '      <invalrng>\n');
                await writeChunk(
                    ws,
                    `        <range UNITS="${units}" min="${escAttr(missingRange.min)}" max="${escAttr(missingRange.max)}"/>\n`
                );
                await writeChunk(ws, '      </invalrng>\n');
            }

            await writeChunk(ws, '    </var>\n');
        }

        await writeChunk(ws, '  </dataDscr>\n');
    } finally {
        await new Promise<void>((resolve) => ws.end(() => resolve()));
    }
};
