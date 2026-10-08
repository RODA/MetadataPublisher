/** Derives lightweight variable metadata signals from DDI XML fragments. */

import {
    type AnyNode,
    getFirstChildByName,
    parseXmlToTree,
} from './codebookXmlTree';
import { parseVarFormatNumbers } from './codebookVarXmlHelpers';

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

const chooseLabel = (nodes: AnyNode[], language?: string | null): AnyNode | null => {
    const requested = String(language || '').trim().toLowerCase();
    if (requested) {
        return nodes.find((node) => String(node.attributes?.['xml:lang'] ?? '').trim().toLowerCase() === requested) ?? null;
    }
    return nodes.find((node) => !String(node.attributes?.['xml:lang'] ?? '').trim()) ?? nodes[0] ?? null;
};

export const deriveVarSignalsFromVarXmlJs = (
    xml: string,
    language?: string | null,
): VarSignalPayload | null => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root || String(root.name) !== 'var') return null;

    // Variable label: default labl (without xml:lang), fallback first labl
    const lablNodes = (Array.isArray(root.children) ? root.children : []).filter((node) => String(node?.name) === 'labl');
    let label: string | null = null;
    if (lablNodes.length) {
        const preferred = chooseLabel(lablNodes, language);
        const txt = String(preferred?.value ?? '').trim();
        label = txt ? txt : null;
    }

    const catNodes = (Array.isArray(root.children) ? root.children : []).filter((node) => String(node?.name) === 'catgry');
    const categories: VarCategorySignal[] = [];
    catNodes.forEach((catgry) => {
        const catValue = getFirstChildByName(catgry, 'catValu');
        const rawVal = String(catValue?.value ?? '').trim();
        if (!rawVal) return;
        const labls = (Array.isArray(catgry.children) ? catgry.children : []).filter((node) => String(node?.name) === 'labl');
        const chosen = chooseLabel(labls, language);
        const lab = String(chosen?.value ?? '');
        const missing = String(catgry.attributes?.missing ?? '').trim().toUpperCase() === 'Y';
        categories.push({ value: rawVal, label: lab, missing });
    });
    const invalrng = getFirstChildByName(root, 'invalrng');
    const missingItems = (invalrng?.children ?? []).filter((node) => String(node?.name) === 'item')
        .map((node) => String(node.attributes?.VALUE ?? '').trim()).filter(Boolean);
    const missingValues = [...categories.filter((category) => category.missing).map((category) => category.value), ...missingItems];
    const missing_values = missingValues.length ? Array.from(new Set(missingValues)) : null;

    let missing_range: { min: string; max: string } | null = null;
    const range = invalrng ? getFirstChildByName(invalrng, 'range') : null;
    if (range && range.attributes && typeof range.attributes === 'object') {
        let min = String(range.attributes.min ?? '').trim();
        let max = String(range.attributes.max ?? '').trim();
        if (min || max) {
            if (!min) min = '-Inf';
            if (!max) max = 'Inf';
            missing_range = { min, max };
        }
    }

    const hasDocNode = (node: AnyNode): boolean => {
        const text = String(node.value ?? '').trim();
        if (text) return true;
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
        for (const child of kids) if (walk(child)) return true;
        return false;
    };
    const has_more_doc = walk(root);

    // Width/decimals from XML varFormat (authoritative for DDI import).
    let width: number | null = null;
    let decimals: number | null = null;
    try {
        const kids = Array.isArray(root.children) ? root.children : [];
        const varFormat = kids.find((node) => String(node?.name) === 'varFormat') || null;
        if (varFormat) {
            const parsed = parseVarFormatNumbers(String((varFormat as any).value ?? ''));
            width = parsed.width;
            decimals = parsed.decimals;
        }
        const dcmlAttr = String((root.attributes as any)?.dcml ?? '').trim();
        if (dcmlAttr) {
            const parsedDecimals = Number.parseInt(dcmlAttr, 10);
            if (Number.isFinite(parsedDecimals) && parsedDecimals >= 0) decimals = parsedDecimals;
        }
    } catch {}

    return { label, categories, missing_values, missing_range, width, decimals, has_more_doc };
};
