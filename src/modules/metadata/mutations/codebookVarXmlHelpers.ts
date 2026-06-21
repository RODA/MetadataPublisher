/** Namespace-aware helpers for locating and editing common variable XML children. */

import { type AnyNode, getFirstChildByName } from './codebookXmlTree';

const VAR_CHILD_ORDER = [
    'location', 'labl', 'imputation', 'security', 'embargo', 'respunit', 'anlysunit',
    'qstn', 'valrng', 'invalrng', 'undoccod', 'universe', 'totlresp', 'sumstat', 'txt',
    'stdcatgry', 'catgrygrp', 'catgry', 'codinstr', 'verstmt', 'concept', 'derivation',
    'varformat', 'geomap', 'catlevel', 'notes',
] as const;

export const VAR_CHILD_RANK: Map<string, number> = new Map<string, number>(VAR_CHILD_ORDER.map((name, index) => [name, index]));

export const getOrCreateVarChildByOrder = (parent: AnyNode, name: string): AnyNode => {
    const found = getFirstChildByName(parent, name);
    if (found) return found;
    const child: AnyNode = { name };
    if (!Array.isArray(parent.children)) parent.children = [];
    const targetRank = VAR_CHILD_RANK.get(String(name).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    const norm = (value: string) => String(value || '').trim().toLowerCase();
    let insertAt = parent.children.length;
    for (let i = 0; i < parent.children.length; i += 1) {
        const childName = norm((parent.children[i] as any)?.name);
        const rank = VAR_CHILD_RANK.has(childName) ? (VAR_CHILD_RANK.get(childName) as number) : Number.MAX_SAFE_INTEGER;
        if (rank > targetRank) {
            insertAt = i;
            break;
        }
    }
    parent.children.splice(insertAt, 0, child);
    return child;
};

export const normalizeVarChildOrder = (root: AnyNode) => {
    if (!root || String(root.name).toLowerCase() !== 'var') return;
    const kids = Array.isArray(root.children) ? root.children : [];
    if (!kids.length) return;
    const norm = (value: string) => String(value || '').trim().toLowerCase();
    const decorated = kids.map((child, index) => {
        const childName = norm((child as any)?.name);
        const rank = VAR_CHILD_RANK.has(childName) ? (VAR_CHILD_RANK.get(childName) as number) : Number.MAX_SAFE_INTEGER;
        return { child, index, rank };
    });
    decorated.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));
    root.children = decorated.map((entry) => entry.child);
};

export const parseVarFormatNumbers = (format: string): { width: number | null; decimals: number | null } => {
    const value = String(format || '').trim();
    if (!value) return { width: null, decimals: null };
    const match = /^[A-Za-z]([0-9]+)(?:\.([0-9]+))?$/.exec(value);
    if (!match) return { width: null, decimals: null };
    const width = Number.parseInt(match[1], 10);
    const decimals = match[2] ? Number.parseInt(match[2], 10) : null;
    return {
        width: Number.isFinite(width) ? width : null,
        decimals: decimals !== null && Number.isFinite(decimals) ? decimals : null,
    };
};

export const normalizeIntOrNull = (value: unknown): number | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const text = String(value).trim();
    if (!text) return null;
    const parsed = Number.parseInt(text, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return parsed;
};
