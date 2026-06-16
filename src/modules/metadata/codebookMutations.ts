import {
    type AnyNode,
    ensureAttributes,
    ensurePath,
    getFirstChildByName,
    getOrCreateFirstChildByName,
    parseXmlToTree,
    resolvePath,
    serializeNode,
    toNode,
} from './codebookXmlTree';

const VAR_CHILD_ORDER = [
    'location', 'labl', 'imputation', 'security', 'embargo', 'respunit', 'anlysunit',
    'qstn', 'valrng', 'invalrng', 'undoccod', 'universe', 'totlresp', 'sumstat', 'txt',
    'stdcatgry', 'catgrygrp', 'catgry', 'codinstr', 'verstmt', 'concept', 'derivation',
    'varformat', 'geomap', 'catlevel', 'notes',
] as const;
const VAR_CHILD_RANK: Map<string, number> = new Map<string, number>(VAR_CHILD_ORDER.map((n, i) => [n, i]));

export type VarCategorySignal = { value: string; label: string; missing: boolean };
export type VarSignalPayload = {
    label: string | null;
    categories: VarCategorySignal[];
    missing_values: string[] | null;
    missing_range: { min: string; max: string } | null;
    width: number | null;
    decimals: number | null;
    has_more_doc: boolean;
};

const getOrCreateVarChildByOrder = (parent: AnyNode, name: string): AnyNode => {
    const found = getFirstChildByName(parent, name);
    if (found) return found;
    const child: AnyNode = { name };
    if (!Array.isArray(parent.children)) parent.children = [];
    const targetRank = VAR_CHILD_RANK.get(String(name).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    const norm = (s: string) => String(s || '').trim().toLowerCase();
    let insertAt = parent.children.length;
    for (let i = 0; i < parent.children.length; i += 1) {
        const nm = norm((parent.children[i] as any)?.name);
        const r = VAR_CHILD_RANK.has(nm) ? (VAR_CHILD_RANK.get(nm) as number) : Number.MAX_SAFE_INTEGER;
        if (r > targetRank) {
            insertAt = i;
            break;
        }
    }
    parent.children.splice(insertAt, 0, child);
    return child;
};

const normalizeVarChildOrder = (root: AnyNode) => {
    if (!root || String(root.name).toLowerCase() !== 'var') return;
    const kids = Array.isArray(root.children) ? root.children : [];
    if (!kids.length) return;
    const norm = (s: string) => String(s || '').trim().toLowerCase();
    const decorated = kids.map((k, idx) => {
        const nm = norm((k as any)?.name);
        const rank = VAR_CHILD_RANK.has(nm) ? (VAR_CHILD_RANK.get(nm) as number) : Number.MAX_SAFE_INTEGER;
        return { k, idx, rank };
    });
    decorated.sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));
    root.children = decorated.map((x) => x.k);
};

const parseVarFormatNumbers = (fmt: string): { width: number | null; decimals: number | null } => {
    const s = String(fmt || '').trim();
    if (!s) return { width: null, decimals: null };
    const m = /^[A-Za-z]([0-9]+)(?:\.([0-9]+))?$/.exec(s);
    if (!m) return { width: null, decimals: null };
    const w = Number.parseInt(m[1], 10);
    const d = m[2] ? Number.parseInt(m[2], 10) : null;
    return {
        width: Number.isFinite(w) ? w : null,
        decimals: d !== null && Number.isFinite(d) ? d : null,
    };
};

const normalizeIntOrNull = (v: unknown): number | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = String(v).trim();
    if (!s) return null;
    const n = Number.parseInt(s, 10);
    if (!Number.isFinite(n) || n < 0) return null;
    return n;
};

const applyCommandToTree = (root: AnyNode, cmdObj: Record<string, unknown>): { ok: boolean; error?: string } => {
    const op = String(cmdObj.op ?? '');
    const xpath = cmdObj.xpath;

    if (op === 'makePath') {
        return ensurePath(root, xpath);
    }

    if (op === 'addChildren') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such parent element in xpath.' };
        const raw = cmdObj.with;
        const nodesRaw = Array.isArray(raw) ? raw : [raw];
        const nodes = nodesRaw.map((x) => toNode(x)).filter(Boolean) as AnyNode[];
        if (!nodes.length) return { ok: false, error: 'Missing child element to add.' };
        if (!Array.isArray(loc.node.children)) loc.node.children = [];
        nodes.forEach((n) => loc.node!.children!.push(n));
        return { ok: true };
    }

    if (op === 'removeChildren') {
        const loc = resolvePath(root, xpath);
        if (!loc.node || !loc.parent || loc.absIndex < 0) return { ok: false, error: 'No such child element in xpath.' };
        loc.parent.children!.splice(loc.absIndex, 1);
        return { ok: true };
    }

    if (op === 'moveChild') {
        const loc = resolvePath(root, xpath);
        if (!loc.node || !loc.parent || loc.absIndex < 0) return { ok: false, error: 'No such child element in xpath.' };
        const to = Number(cmdObj.to);
        if (!Number.isFinite(to) || to <= 0) return { ok: false, error: 'Target position is invalid for moveChild.' };
        const siblings = Array.isArray(loc.parent.children) ? loc.parent.children : [];
        const sameName = (name: string) => siblings
            .map((n, i) => ({ n, i }))
            .filter((x) => String(x.n?.name) === name)
            .map((x) => x.i);
        const before = sameName(String(loc.node.name));
        const currentPos = before.indexOf(loc.absIndex) + 1;
        if (currentPos <= 0) return { ok: false, error: 'Index out of range for moveChild.' };
        const targetPos = Math.max(1, Math.min(before.length, Math.trunc(to)));
        if (currentPos === targetPos) return { ok: true };
        const [moved] = siblings.splice(loc.absIndex, 1);
        const after = siblings
            .map((n, i) => ({ n, i }))
            .filter((x) => String(x.n?.name) === String(moved?.name))
            .map((x) => x.i);
        if (!after.length) {
            siblings.push(moved);
            return { ok: true };
        }
        if (targetPos > after.length) {
            const insertAt = after[after.length - 1] + 1;
            siblings.splice(insertAt, 0, moved);
            return { ok: true };
        }
        const insertAt = after[targetPos - 1];
        siblings.splice(insertAt, 0, moved);
        return { ok: true };
    }

    if (op === 'addContent' || op === 'changeContent') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        loc.node.value = String(cmdObj.value ?? '');
        return { ok: true };
    }

    if (op === 'removeContent') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        delete loc.node.value;
        return { ok: true };
    }

    if (op === 'addAttributes' || op === 'changeAttributes') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        const attrs = (cmdObj.attrs && typeof cmdObj.attrs === 'object') ? (cmdObj.attrs as Record<string, unknown>) : null;
        if (!attrs) return { ok: false, error: 'Missing attrs payload.' };
        const target = ensureAttributes(loc.node);
        Object.entries(attrs).forEach(([k, v]) => {
            target[String(k)] = String(v ?? '');
        });
        return { ok: true };
    }

    if (op === 'removeAttributes') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        const attrs = Array.isArray(cmdObj.attrs) ? cmdObj.attrs.map((x) => String(x)) : [];
        const target = ensureAttributes(loc.node);
        attrs.forEach((k) => {
            delete target[k];
        });
        return { ok: true };
    }

    return { ok: false, error: `Unsupported operation: ${op}` };
};

const parseCmd = (cmd: string | Record<string, unknown>): { ok: boolean; cmd?: Record<string, unknown>; error?: string } => {
    if (typeof cmd === 'object' && cmd) return { ok: true, cmd };
    if (typeof cmd !== 'string' || !cmd.trim()) return { ok: false, error: 'invalid-command' };
    try {
        const parsed = JSON.parse(cmd);
        if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'invalid-command' };
        return { ok: true, cmd: parsed as Record<string, unknown> };
    } catch {
        return { ok: false, error: 'invalid-command-json' };
    }
};

export const applyCodebookCommandJs = (
    root: unknown,
    cmd: string | Record<string, unknown>
): { ok: boolean; error?: string } => {
    const node = (root && typeof root === 'object' && typeof (root as any).name === 'string')
        ? (root as AnyNode)
        : null;
    if (!node) return { ok: false, error: 'No codebook loaded.' };
    const parsed = parseCmd(cmd);
    if (!parsed.ok || !parsed.cmd) return { ok: false, error: parsed.error || 'invalid-command' };
    return applyCommandToTree(node, parsed.cmd);
};

export const applyCommandToVarXmlJs = (
    xml: string,
    cmd: string | Record<string, unknown>
): { ok: boolean; xml?: string; error?: string } => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root) return { ok: false, error: 'Failed to parse var XML.' };
    const parsed = parseCmd(cmd);
    if (!parsed.ok || !parsed.cmd) return { ok: false, error: parsed.error || 'invalid-command' };
    const applied = applyCommandToTree(root, parsed.cmd);
    if (!applied.ok) return applied;
    normalizeVarChildOrder(root);
    return { ok: true, xml: serializeNode(root, 0) };
};

export const normalizeVarXmlFragmentJs = (xml: string): string => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return String(xml || '');
    normalizeVarChildOrder(root);
    return serializeNode(root, 0);
};

export const applyVariableMetaPatchToVarXmlJs = (
    xml: string,
    patch: Record<string, unknown>
): { ok: boolean; xml?: string; error?: string } => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return { ok: false, error: 'Failed to parse var XML.' };
    const p = (patch && typeof patch === 'object') ? patch : {};

    // var@name
    const newNameRaw = p.name ?? p.new_name;
    if (newNameRaw !== undefined && newNameRaw !== null) {
        const nn = String(newNameRaw).trim();
        if (nn) {
            const attrs = ensureAttributes(root);
            attrs.name = nn;
        }
    }

    // var/labl
    if (Object.prototype.hasOwnProperty.call(p, 'label')) {
        const labl = getOrCreateFirstChildByName(root, 'labl');
        labl.value = String(p.label ?? '');
    }

    // var@nature
    if (Object.prototype.hasOwnProperty.call(p, 'measure')) {
        const attrs = ensureAttributes(root);
        const raw = String(p.measure ?? '').trim().toLowerCase();
        if (!raw) {
            delete attrs.nature;
        } else {
            const canon = (raw === 'nominal' || raw === 'ordinal' || raw === 'interval' ||
                raw === 'ratio' || raw === 'percent' || raw === 'other')
                ? raw
                : '';
            if (!canon) delete attrs.nature;
            else attrs.nature = canon;
        }
    }

    const typeRaw = Object.prototype.hasOwnProperty.call(p, 'type') ? String(p.type ?? '').trim().toLowerCase() : '';
    const widthPatch = normalizeIntOrNull(p.width);
    const decPatch = normalizeIntOrNull(p.decimals);
    const needsVarFormat = !!typeRaw || widthPatch !== undefined || decPatch !== undefined;

    if (needsVarFormat) {
        const vf = getOrCreateVarChildByOrder(root, 'varFormat');
        const vfAttrs = ensureAttributes(vf);
        const currentFmt = String(vf.value ?? '');
        const parsed = parseVarFormatNumbers(currentFmt);
        let width = widthPatch === undefined ? parsed.width : widthPatch;
        let decimals = decPatch === undefined ? parsed.decimals : decPatch;

        let inferredType = typeRaw;
        if (!inferredType) {
            const t = String(vfAttrs.type ?? '').toLowerCase();
            if (t === 'character') inferredType = 'string';
            else if (t === 'numeric' && String(vfAttrs.category ?? '').toLowerCase() === 'date') inferredType = 'date';
            else if (t === 'numeric') inferredType = 'numeric';
        }

        if (inferredType === 'string' || inferredType === 'character') {
            vfAttrs.type = 'character';
            delete vfAttrs.schema;
            delete vfAttrs.category;
            vf.value = (width !== null && width !== undefined) ? `A${width}` : '';
            const attrs = ensureAttributes(root);
            delete attrs.dcml;
        } else if (inferredType === 'date') {
            vfAttrs.type = 'numeric';
            vfAttrs.schema = 'ISO';
            vfAttrs.category = 'date';
            vf.value = 'ISO dates';
            const attrs = ensureAttributes(root);
            delete attrs.dcml;
        } else {
            // numeric default
            vfAttrs.type = 'numeric';
            delete vfAttrs.schema;
            delete vfAttrs.category;
            if (width !== null && width !== undefined) {
                vf.value = (decimals !== null && decimals !== undefined) ? `F${width}.${decimals}` : `F${width}`;
            } else if (decimals !== null && decimals !== undefined && currentFmt.startsWith('F')) {
                // keep existing width when available in current format
                const fallbackWidth = parsed.width;
                if (fallbackWidth !== null) vf.value = `F${fallbackWidth}.${decimals}`;
            }
            const attrs = ensureAttributes(root);
            if (decimals !== null && decimals !== undefined) attrs.dcml = String(decimals);
            else if (decPatch !== undefined) delete attrs.dcml;
        }
    }

    return { ok: true, xml: serializeNode(root, 0) };
};

export const applyVariableCategoriesPatchToVarXmlJs = (
    xml: string,
    payload: Record<string, unknown>
): { ok: boolean; xml?: string; error?: string } => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return { ok: false, error: 'Failed to parse var XML.' };
    const p = (payload && typeof payload === 'object') ? payload : {};

    const normArray = (v: unknown): string[] => {
        if (v === null || v === undefined) return [];
        if (Array.isArray(v)) return v.map((x) => String(x ?? ''));
        return [String(v)];
    };

    let values = normArray((p as any).values).map((s) => String(s ?? ''));
    let labels = normArray((p as any).labels).map((s) => String(s ?? ''));
    if (values.length !== labels.length) {
        const n = Math.max(values.length, labels.length);
        values.length = n;
        labels.length = n;
        values = values.map((v) => String(v ?? ''));
        labels = labels.map((v) => String(v ?? ''));
    }
    const keepIdx = values.map((v, i) => ({ v: String(v ?? ''), i })).filter((x) => !!x.v.trim());
    values = keepIdx.map((x) => values[x.i]);
    labels = keepIdx.map((x) => labels[x.i]);
    const missingValues = normArray((p as any).missing_values).map((s) => String(s ?? '')).filter((s) => !!s.trim());

    let naRange: [number, number] | null = null;
    const mr = (p as any).missing_range;
    if (mr && typeof mr === 'object') {
        const mn = Number((mr as any).min);
        const mx = Number((mr as any).max);
        if (Number.isFinite(mn) && Number.isFinite(mx)) naRange = [mn, mx];
    }

    const existingKids = Array.isArray(root.children) ? root.children : [];
    const firstCatIdx = existingKids.findIndex((c) => String(c?.name) === 'catgry');
    const existingCats = existingKids.filter((c) => String(c?.name) === 'catgry');
    const existingByVal = new Map<string, AnyNode>();
    existingCats.forEach((cg) => {
        const cv = getFirstChildByName(cg, 'catValu');
        const key = String(cv?.value ?? '').trim();
        if (key && !existingByVal.has(key)) existingByVal.set(key, cg);
    });

    const labelByValue = new Map<string, string>();
    for (let i = 0; i < values.length; i += 1) labelByValue.set(String(values[i]), String(labels[i] ?? ''));
    const missingOnly = missingValues.filter((mv) => !values.includes(mv));
    const desired = [...values, ...missingOnly];
    const missingSet = new Set(missingValues);

    const ensureDefaultLabl = (cg: AnyNode, txt: string) => {
        if (!Array.isArray(cg.children)) cg.children = [];
        const labls = cg.children.filter((k) => String(k?.name) === 'labl');
        let target: AnyNode | null = null;
        for (const lb of labls) {
            const lang = String(lb.attributes?.['xml:lang'] ?? '').trim();
            if (!lang) { target = lb; break; }
        }
        if (!target) {
            target = { name: 'labl', value: String(txt ?? '') };
            cg.children.push(target);
        } else {
            target.value = String(txt ?? '');
        }
    };

    const outCats: AnyNode[] = [];
    desired.forEach((val) => {
        const key = String(val);
        const base = existingByVal.get(key) ?? { name: 'catgry', children: [] };
        const cg: AnyNode = {
            ...base,
            attributes: base.attributes ? { ...base.attributes } : undefined,
            children: Array.isArray(base.children) ? [...base.children] : [],
        };
        const cv = getOrCreateFirstChildByName(cg, 'catValu');
        cv.value = key;
        const attrs = ensureAttributes(cg);
        if (missingSet.has(key)) attrs.missing = 'Y';
        else delete attrs.missing;

        if (labelByValue.has(key)) ensureDefaultLabl(cg, String(labelByValue.get(key) ?? ''));
        outCats.push(cg);
    });

    const nonCatKids = existingKids.filter((c) => String(c?.name) !== 'catgry' && String(c?.name) !== 'invalrng');
    const invNode = (() => {
        if (!naRange) return null;
        const [mn, mx] = naRange;
        const isInt = Number.isInteger(mn) && Number.isInteger(mx);
        return {
            name: 'invalrng',
            children: [{
                name: 'range',
                attributes: {
                    UNITS: isInt ? 'INT' : 'REAL',
                    min: String(mn),
                    max: String(mx),
                },
            }],
        } as AnyNode;
    })();

    const insertAt = firstCatIdx >= 0 ? firstCatIdx : nonCatKids.length;
    const rebuilt = [...nonCatKids];
    rebuilt.splice(insertAt, 0, ...outCats);
    if (invNode) {
        // Keep DDI var child order: invalrng should appear right after valrng when valrng exists.
        // Fallback: insert according to canonical var child order.
        const norm = (s: string) => String(s || '').trim().toLowerCase();
        const invRank = VAR_CHILD_RANK.get('invalrng') ?? 9;

        let invInsertAt = -1;
        const valrngIdx = rebuilt.findIndex((k) => norm((k as any)?.name) === 'valrng');
        if (valrngIdx >= 0) {
            invInsertAt = valrngIdx + 1;
        } else {
            for (let i = 0; i < rebuilt.length; i += 1) {
                const nm = norm((rebuilt[i] as any)?.name);
                const r = VAR_CHILD_RANK.has(nm) ? (VAR_CHILD_RANK.get(nm) as number) : Number.MAX_SAFE_INTEGER;
                if (r > invRank) { invInsertAt = i; break; }
            }
            if (invInsertAt < 0) invInsertAt = rebuilt.length;
        }
        rebuilt.splice(invInsertAt, 0, invNode);
    }
    root.children = rebuilt;

    normalizeVarChildOrder(root);
    return { ok: true, xml: serializeNode(root, 0) };
};

export const deriveVarSignalsFromVarXmlJs = (xml: string): VarSignalPayload | null => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return null;

    // Variable label: default labl (without xml:lang), fallback first labl
    const lablNodes = (Array.isArray(root.children) ? root.children : []).filter((k) => String(k?.name) === 'labl');
    let label: string | null = null;
    if (lablNodes.length) {
        const preferred = lablNodes.find((n) => {
            const lang = String(n.attributes?.['xml:lang'] ?? '').trim();
            return !lang;
        }) ?? lablNodes[0];
        const txt = String(preferred?.value ?? '').trim();
        label = txt ? txt : null;
    }

    const catNodes = (Array.isArray(root.children) ? root.children : []).filter((k) => String(k?.name) === 'catgry');
    const categories: VarCategorySignal[] = [];
    catNodes.forEach((cg) => {
        const cv = getFirstChildByName(cg, 'catValu');
        const rawVal = String(cv?.value ?? '').trim();
        if (!rawVal) return;
        const labls = (Array.isArray(cg.children) ? cg.children : []).filter((k) => String(k?.name) === 'labl');
        const chosen = labls.find((n) => {
            const lang = String(n.attributes?.['xml:lang'] ?? '').trim();
            return !lang;
        }) ?? labls[0];
        const lab = String(chosen?.value ?? '');
        const miss = String(cg.attributes?.missing ?? '').trim().toUpperCase() === 'Y';
        categories.push({ value: rawVal, label: lab, missing: miss });
    });
    const missingValues = categories.filter((c) => c.missing).map((c) => c.value);
    const missing_values = missingValues.length ? Array.from(new Set(missingValues)) : null;

    let missing_range: { min: string; max: string } | null = null;
    const invalrng = getFirstChildByName(root, 'invalrng');
    const range = invalrng ? getFirstChildByName(invalrng, 'range') : null;
    if (range && range.attributes && typeof range.attributes === 'object') {
        let mn = String(range.attributes.min ?? '').trim();
        let mx = String(range.attributes.max ?? '').trim();
        if (mn || mx) {
            if (!mn) mn = '-Inf';
            if (!mx) mx = 'Inf';
            missing_range = { min: mn, max: mx };
        }
    }

    const hasDocNode = (node: AnyNode): boolean => {
        const txt = String(node.value ?? '').trim();
        if (txt) return true;
        const attrs = node.attributes && Object.keys(node.attributes).length > 0;
        if (attrs) return true;
        const kids = Array.isArray(node.children) ? node.children : [];
        if (kids.length) return true;
        return false;
    };
    const docNames = new Set(['qstn', 'preQTxt', 'qstnLit', 'postQTxt', 'ivuInstr', 'txt', 'concept']);
    const walk = (node: AnyNode): boolean => {
        if (docNames.has(String(node.name)) && hasDocNode(node)) return true;
        const kids = Array.isArray(node.children) ? node.children : [];
        for (const k of kids) if (walk(k)) return true;
        return false;
    };
    const has_more_doc = walk(root);

    // Width/decimals from XML varFormat (authoritative for DDI import).
    let width: number | null = null;
    let decimals: number | null = null;
    try {
        const kids = Array.isArray(root.children) ? root.children : [];
        const vf = kids.find((k) => String(k?.name) === 'varFormat') || null;
        if (vf) {
            const parsed = parseVarFormatNumbers(String((vf as any).value ?? ''));
            width = parsed.width;
            decimals = parsed.decimals;
        }
        const dcmlAttr = String((root.attributes as any)?.dcml ?? '').trim();
        if (dcmlAttr) {
            const d = Number.parseInt(dcmlAttr, 10);
            if (Number.isFinite(d) && d >= 0) decimals = d;
        }
    } catch {}

    return { label, categories, missing_values, missing_range, width, decimals, has_more_doc };
};
