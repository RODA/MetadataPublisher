/** Applies metadata and category patches to variable XML while preserving DDI structure. */

import {
    type AnyNode,
    ensureAttributes,
    getFirstChildByName,
    getOrCreateFirstChildByName,
    parseXmlToTree,
    serializeNode,
} from './codebookXmlTree';
import {
    getOrCreateVarChildByOrder,
    normalizeIntOrNull,
    normalizeVarChildOrder,
    parseVarFormatNumbers,
    VAR_CHILD_RANK,
} from './codebookVarXmlHelpers';

const translatedLabelInsertIndex = (
    children: AnyNode[],
    language: string,
    languages: string[] | undefined,
    minimumIndex: number,
): number => {
    const ordered = Array.isArray(languages) ? languages.map((value) => String(value).toLowerCase()) : [];
    const targetRank = ordered.indexOf(language.toLowerCase());
    if (targetRank >= 0) {
        for (let index = 0; index < children.length; index += 1) {
            const child = children[index];
            if (String(child?.name) !== 'labl') continue;
            const childLanguage = String(child.attributes?.['xml:lang'] ?? '').trim().toLowerCase();
            const rank = ordered.indexOf(childLanguage);
            if (rank > targetRank) return Math.max(minimumIndex, index);
        }
    }
    const lastLabelIndex = children.reduce((last, child, index) => (
        String(child?.name) === 'labl' ? index : last
    ), -1);
    return Math.max(minimumIndex, lastLabelIndex + 1);
};

export const normalizeVarXmlFragmentJs = (xml: string): string => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return String(xml || '');
    normalizeVarChildOrder(root);
    return serializeNode(root, 0);
};

export const applyVariableMetaPatchToVarXmlJs = (
    xml: string,
    patch: Record<string, unknown>,
    options: { language?: string | null; languages?: string[] } = {},
): { ok: boolean; xml?: string; error?: string } => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return { ok: false, error: 'Failed to parse var XML.' };
    const p = (patch && typeof patch === 'object') ? patch : {};

    // var@name
    const newNameRaw = p.name ?? p.new_name;
    if (newNameRaw !== undefined && newNameRaw !== null) {
        const newName = String(newNameRaw).trim();
        if (newName) {
            const attrs = ensureAttributes(root);
            attrs.name = newName;
        }
    }

    // var/labl
    if (Object.prototype.hasOwnProperty.call(p, 'label')) {
        const language = String(options.language || '').trim();
        let labl = (Array.isArray(root.children) ? root.children : []).find((child) => {
            if (String(child?.name) !== 'labl') return false;
            const childLanguage = String(child.attributes?.['xml:lang'] ?? '').trim();
            return language ? childLanguage.toLowerCase() === language.toLowerCase() : !childLanguage;
        });
        if (!labl) {
            labl = { name: 'labl', value: '' };
            if (language) labl.attributes = { 'xml:lang': language };
            if (!Array.isArray(root.children)) root.children = [];
            const insertAt = translatedLabelInsertIndex(root.children, language, options.languages, 0);
            root.children.splice(insertAt, 0, labl);
        }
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
        const width = widthPatch === undefined ? parsed.width : widthPatch;
        const decimals = decPatch === undefined ? parsed.decimals : decPatch;

        let inferredType = typeRaw;
        if (!inferredType) {
            const type = String(vfAttrs.type ?? '').toLowerCase();
            if (type === 'character') inferredType = 'string';
            else if (type === 'numeric' && String(vfAttrs.category ?? '').toLowerCase() === 'date') inferredType = 'date';
            else if (type === 'numeric') inferredType = 'numeric';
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
    payload: Record<string, unknown>,
    options: { language?: string | null; languages?: string[] } = {},
): { ok: boolean; xml?: string; error?: string } => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return { ok: false, error: 'Failed to parse var XML.' };
    const p = (payload && typeof payload === 'object') ? payload : {};

    const normArray = (value: unknown): string[] => {
        if (value === null || value === undefined) return [];
        if (Array.isArray(value)) return value.map((entry) => String(entry ?? ''));
        return [String(value)];
    };

    let values = normArray((p as any).values).map((value) => String(value ?? ''));
    let labels = normArray((p as any).labels).map((value) => String(value ?? ''));
    if (values.length !== labels.length) {
        const count = Math.max(values.length, labels.length);
        values.length = count;
        labels.length = count;
        values = values.map((value) => String(value ?? ''));
        labels = labels.map((value) => String(value ?? ''));
    }
    const keepIdx = values.map((value, index) => ({ value: String(value ?? ''), index })).filter((entry) => !!entry.value.trim());
    values = keepIdx.map((entry) => values[entry.index]);
    labels = keepIdx.map((entry) => labels[entry.index]);
    const missingValues = normArray((p as any).missing_values).map((value) => String(value ?? '')).filter((value) => !!value.trim());

    let naRange: [number, number] | null = null;
    const missingRange = (p as any).missing_range;
    if (missingRange && typeof missingRange === 'object') {
        const min = Number((missingRange as any).min);
        const max = Number((missingRange as any).max);
        if (Number.isFinite(min) && Number.isFinite(max)) naRange = [min, max];
    }

    const existingKids = Array.isArray(root.children) ? root.children : [];
    const firstCatIdx = existingKids.findIndex((child) => String(child?.name) === 'catgry');
    const existingCats = existingKids.filter((child) => String(child?.name) === 'catgry');
    const existingByVal = new Map<string, AnyNode>();
    existingCats.forEach((catgry) => {
        const catValue = getFirstChildByName(catgry, 'catValu');
        const key = String(catValue?.value ?? '').trim();
        if (key && !existingByVal.has(key)) existingByVal.set(key, catgry);
    });

    const labelByValue = new Map<string, string>();
    for (let index = 0; index < values.length; index += 1) labelByValue.set(String(values[index]), String(labels[index] ?? ''));
    const missingOnly = missingValues.filter((missingValue) => !values.includes(missingValue));
    const desired = [...values, ...missingOnly];
    const missingSet = new Set(missingValues);

    const ensureDefaultLabl = (catgry: AnyNode, text: string) => {
        if (!Array.isArray(catgry.children)) catgry.children = [];
        const labls = catgry.children.filter((child) => String(child?.name) === 'labl');
        const language = String(options.language || '').trim();
        let target: AnyNode | null = null;
        for (const labl of labls) {
            const lang = String(labl.attributes?.['xml:lang'] ?? '').trim();
            if (language ? lang.toLowerCase() === language.toLowerCase() : !lang) { target = labl; break; }
        }
        if (!target) {
            target = {
                name: 'labl',
                value: String(text ?? ''),
                ...(language ? { attributes: { 'xml:lang': language } } : {}),
            };
            const catValueIndex = catgry.children.findIndex((child) => String(child?.name) === 'catValu');
            const insertAt = translatedLabelInsertIndex(
                catgry.children,
                language,
                options.languages,
                catValueIndex + 1,
            );
            catgry.children.splice(insertAt, 0, target);
        } else {
            target.value = String(text ?? '');
        }
    };

    const outCats: AnyNode[] = [];
    desired.forEach((value) => {
        const key = String(value);
        const base = existingByVal.get(key) ?? { name: 'catgry', children: [] };
        const catgry: AnyNode = {
            ...base,
            attributes: base.attributes ? { ...base.attributes } : undefined,
            children: Array.isArray(base.children) ? [...base.children] : [],
        };
        const catValue = getOrCreateFirstChildByName(catgry, 'catValu');
        catValue.value = key;
        const attrs = ensureAttributes(catgry);
        if (missingSet.has(key)) attrs.missing = 'Y';
        else delete attrs.missing;

        if (labelByValue.has(key)) ensureDefaultLabl(catgry, String(labelByValue.get(key) ?? ''));
        outCats.push(catgry);
    });

    const nonCatKids = existingKids.filter((child) => String(child?.name) !== 'catgry' && String(child?.name) !== 'invalrng');
    const invNode = (() => {
        if (!naRange) return null;
        const [min, max] = naRange;
        const isInt = Number.isInteger(min) && Number.isInteger(max);
        return {
            name: 'invalrng',
            children: [{
                name: 'range',
                attributes: {
                    UNITS: isInt ? 'INT' : 'REAL',
                    min: String(min),
                    max: String(max),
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
        const norm = (value: string) => String(value || '').trim().toLowerCase();
        const invRank = VAR_CHILD_RANK.get('invalrng') ?? 9;

        let invInsertAt = -1;
        const valrngIdx = rebuilt.findIndex((child) => norm((child as any)?.name) === 'valrng');
        if (valrngIdx >= 0) {
            invInsertAt = valrngIdx + 1;
        } else {
            for (let index = 0; index < rebuilt.length; index += 1) {
                const name = norm((rebuilt[index] as any)?.name);
                const rank = VAR_CHILD_RANK.has(name) ? (VAR_CHILD_RANK.get(name) as number) : Number.MAX_SAFE_INTEGER;
                if (rank > invRank) { invInsertAt = index; break; }
            }
            if (invInsertAt < 0) invInsertAt = rebuilt.length;
        }
        rebuilt.splice(invInsertAt, 0, invNode);
    }
    root.children = rebuilt;

    normalizeVarChildOrder(root);
    return { ok: true, xml: serializeNode(root, 0) };
};
