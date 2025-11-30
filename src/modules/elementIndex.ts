import { JsonValue } from './dditree';

type RawAttributes = Record<string, { description?: string } | unknown>;

export type ElementAttribute = {
    name: string;
    description: string;
};

export type ElementIndexEntry = {
    name: string;
    title: string;
    description: string;
    examples: string[];
    attributes: ElementAttribute[];
    deprecated: boolean;
    recommended: boolean;
    optional: boolean;
    children: string[];
    parents: string[];
    path: string[];          // canonical/first path from root
    allPaths: string[][];    // all known paths from root
};

export type SearchOptions = {
    maxResults?: number;
    includeDeprecated?: boolean;
    regex?: boolean;
    title?: boolean;
    description?: boolean;
    attributes?: boolean;
    examples?: boolean;
};

export type SearchResult = ElementIndexEntry & { score: number };

type PathIndex = Map<string, string[][]>;

type TreeNode = {
    name?: string;
    children?: TreeNode[];
};

function isTreeNode(v: unknown): v is TreeNode {
    return !!v && typeof v === 'object';
}

function flattenText(value: unknown): string {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(flattenText).join(' ');
    return '';
}

function normalizeAttributes(raw: unknown): ElementAttribute[] {
    if (!raw || typeof raw !== 'object') return [];
    const attrs: ElementAttribute[] = [];
    Object.entries(raw as RawAttributes).forEach(([name, def]) => {
        const desc = (def && typeof def === 'object' && 'description' in (def as any))
            ? flattenText((def as any).description)
            : '';
        attrs.push({ name, description: desc });
    });
    return attrs;
}

function buildPathIndex(tree: JsonValue | null): PathIndex {
    const index: PathIndex = new Map();
    const visit = (node: TreeNode, ancestors: string[]) => {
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
}

export function buildElementIndex(tree: JsonValue | null, elements: unknown): {
    byName: Map<string, ElementIndexEntry>;
    search: (query: string, opts?: SearchOptions) => SearchResult[];
} {
    const pathIndex = buildPathIndex(tree);
    const byName = new Map<string, ElementIndexEntry>();

    const rawElements = elements && typeof elements === 'object' ? elements as Record<string, any> : {};
    Object.entries(rawElements).forEach(([name, value]) => {
        const title = flattenText((value as any)?.title ?? '') || name;
        const description = flattenText((value as any)?.description ?? '');
        const examplesRaw = (value as any)?.examples;
        const examples: string[] = [];
        if (Array.isArray(examplesRaw)) {
            examplesRaw.forEach((ex) => {
                const text = flattenText(ex);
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
            ? parentsRaw.filter((p) => typeof p === 'string')
            : (typeof parentsRaw === 'string' ? [parentsRaw] : []);

        let children: string[] = [];
        if (Array.isArray(childrenRaw)) {
            children = childrenRaw.filter((c) => typeof c === 'string') as string[];
        } else if (childrenRaw && typeof childrenRaw === 'object') {
            const collected: string[] = [];
            Object.values(childrenRaw as any).forEach((group: any) => {
                if (Array.isArray(group)) {
                    group.forEach((c) => {
                        const nm = (c && typeof c === 'object' && 'name' in c) ? (c as any).name : c;
                        if (typeof nm === 'string' && nm) collected.push(nm);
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

    const search = (query: string, opts?: SearchOptions): SearchResult[] => {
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
        let q = raw.toLowerCase();
        let tokens: string[] = [];

        if (useRegex) {
            try {
                regex = new RegExp(raw, 'i');
            } catch {
                return [];
            }
        } else {
            tokens = q.split(/\s+/).filter(Boolean);
        }

        const results: SearchResult[] = [];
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
                if (lower.includes(q)) { score += weight; matched = true; }
                tokens.forEach((t) => {
                    if (!t) return;
                    if (lower === t) { score += weight * 2; matched = true; }
                    else if (lower.startsWith(t)) { score += weight * 0.75; matched = true; }
                    else if (lower.includes(t)) { score += weight * 0.5; matched = true; }
                });
            };

            if (useName) check(entry.name, 6);
            if (useTitle) check(entry.title, 4);
            if (useDescription) check(entry.description, 3);
            if (useExamples) entry.examples.forEach((ex) => check(ex, 2));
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
}
