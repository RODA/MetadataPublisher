/** Builds and queries lookup indexes over DDI elements and global attributes. */

import * as Types from '../codebook.types';

export const normalizeAttrName: Types.NormalizeAttrName = (name) => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
};

const isTreeNode: Types.IsTreeNode = (value) => {
    return !!value && typeof value === 'object';
};

const flattenText: Types.FlattenText = (value) => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(flattenText).join(' ');
    return '';
};

const normalizeAttributes: Types.NormalizeAttributes = (raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const attrs: Types.ElementAttribute[] = [];
    Object.entries(raw as Types.RawAttributes).forEach(([name, def]) => {
        const desc = (def && typeof def === 'object' && 'description' in (def as any))
            ? flattenText((def as any).description)
            : '';
        attrs.push({ name, description: desc });
    });
    return attrs;
};

const buildPathIndex: Types.JsonValuePath = (tree) => {
    const index: Types.PathIndex = new Map();
    const visit = (node: Types.TreeNode, ancestors: string[]) => {
        if (!isTreeNode(node)) return;
        const name = typeof node.name === 'string' ? node.name : null;
        if (name) {
            const path = [...ancestors, name];
            const existing = index.get(name) ?? [];
            existing.push(path);
            index.set(name, existing);
            if (Array.isArray(node.children)) {
                node.children.forEach((child) => visit(child, path));
            }
        }
    };

    if (isTreeNode(tree)) {
        visit(tree, []);
    }

    return index;
};

export const buildElementIndex: Types.BuildElementIndex = (tree, elements) => {
    const pathIndex = buildPathIndex(tree);
    const byName = new Map<string, Types.ElementIndexEntry>();

    const rawElements = elements && typeof elements === 'object' ? elements as Record<string, any> : {};
    Object.entries(rawElements).forEach(([name, value]) => {
        const title = flattenText((value as any)?.title ?? '') || name;
        const description = flattenText((value as any)?.description ?? '');
        const examplesRaw = (value as any)?.examples;
        const examples: string[] = [];
        if (Array.isArray(examplesRaw)) {
            examplesRaw.forEach((example) => {
                const text = flattenText(example);
                if (text) examples.push(text);
            });
        } else {
            const text = flattenText(examplesRaw);
            if (text) examples.push(text);
        }

        const attributes = normalizeAttributes((value as any)?.attributes);
        const deprecated = Boolean((value as any)?.deprecated);
        const recommended = Boolean((value as any)?.recommended);
        const optional = Boolean((value as any)?.optional);
        const parentsRaw = (value as any)?.parents;
        const childrenRaw = (value as any)?.children;

        const parents: string[] = Array.isArray(parentsRaw)
            ? parentsRaw.filter((parent) => typeof parent === 'string')
            : (typeof parentsRaw === 'string' ? [parentsRaw] : []);

        let children: string[] = [];
        if (Array.isArray(childrenRaw)) {
            children = childrenRaw.filter((child) => typeof child === 'string') as string[];
        } else if (childrenRaw && typeof childrenRaw === 'object') {
            const collected: string[] = [];
            Object.values(childrenRaw as any).forEach((group: any) => {
                if (Array.isArray(group)) {
                    group.forEach((child) => {
                        const name = (child && typeof child === 'object' && 'name' in child) ? (child as any).name : child;
                        if (typeof name === 'string' && name) collected.push(name);
                    });
                } else if (group && typeof group === 'object' && 'name' in group && typeof (group as any).name === 'string') {
                    collected.push((group as any).name as string);
                } else if (typeof group === 'string' && group) {
                    collected.push(group);
                }
            });
            children = collected;
        }

        const allPaths = pathIndex.get(name) ?? [];
        const path = allPaths[0] ?? [];

        byName.set(name, {
            name,
            title,
            description,
            examples,
            attributes,
            deprecated,
            recommended,
            optional,
            children,
            parents,
            path,
            allPaths,
        });
    });

    const search: Types.ElementIndex['search'] = (query, opts) => {
        const raw = query?.trim();
        if (!raw) return [];
        const includeDeprecated = Boolean(opts?.includeDeprecated);
        const maxResults = Math.max(1, Math.min(opts?.maxResults ?? 25, 200));
        const useRegex = Boolean(opts?.regex);
        const useTitle = opts?.title !== false;
        const useDescription = opts?.description !== false;
        const useAttributes = opts?.attributes !== false;
        const useExamples = opts?.examples !== false;
        const anyScopeSelected = useTitle || useDescription || useAttributes || useExamples;
        const useName = !anyScopeSelected || useTitle;

        let regex: RegExp | null = null;
        const queryLower = raw.toLowerCase();
        let tokens: string[] = [];

        if (useRegex) {
            try {
                regex = new RegExp(raw, 'i');
            } catch {
                return [];
            }
        } else {
            tokens = queryLower.split(/\s+/).filter(Boolean);
        }

        const results: Types.SearchResult[] = [];
        byName.forEach((entry) => {
            if (!includeDeprecated && entry.deprecated) return;
            let score = 0;
            let matched = false;
            const check = (text: string, weight: number) => {
                if (!text) return;
                if (regex) {
                    if (regex.test(text)) { score += weight; matched = true; }
                    return;
                }
                const lower = text.toLowerCase();
                if (lower.includes(queryLower)) { score += weight; matched = true; }
                tokens.forEach((token) => {
                    if (!token) return;
                    if (lower === token) { score += weight * 2; matched = true; }
                    else if (lower.startsWith(token)) { score += weight * 0.75; matched = true; }
                    else if (lower.includes(token)) { score += weight * 0.5; matched = true; }
                });
            };

            if (useName) check(entry.name, 6);
            if (useTitle) check(entry.title, 4);
            if (useDescription) check(entry.description, 3);
            if (useExamples) entry.examples.forEach((example) => check(example, 2));
            if (useAttributes) entry.attributes.forEach((attr) => {
                check(attr.name, 2);
                check(attr.description, 1.5);
            });
            if (matched && entry.recommended) score += 0.5;
            if (matched && score > 0) {
                results.push({ ...entry, score });
            }
        });

        return results
            .sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name))
            .slice(0, maxResults);
    };

    return { byName, search };
};

export const buildChildOrder: Types.BuildChildOrder = (tree) => {
    const map = new Map<string, string[]>();
    const visit = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node.children)) {
            const names = node.children
                .map((child: any) => (child && typeof child === 'object' ? child.name : null))
                .filter((name: any) => typeof name === 'string') as string[];
            if (typeof node.name === 'string') {
                map.set(node.name, names);
            }
            node.children.forEach((child: any) => visit(child));
        }
    };
    visit(tree);
    return map;
};
