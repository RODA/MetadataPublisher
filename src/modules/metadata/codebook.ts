import type { JsonValue } from './dditree.types';
import * as Types from './codebook.types';
import type { VarXmlIndex } from './varXmlIndex';
import { codebookStore } from './codebook.store';
import type { CodebookImportSource } from './codebook.store';

const normalizeAttrName: Types.NormalizeAttrName = (name) => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
};

export const setLoadedCodebookSourcePath = (path: string | null) => {
    codebookStore.update({
        loadedCodebookSourcePath: (typeof path === 'string' && path) ? path : null
    });
};

export const getLoadedCodebookSourcePath = () => codebookStore.getState().loadedCodebookSourcePath;

export const setLoadedCodebookExportHintPath = (path: string | null) => {
    codebookStore.update({
        loadedCodebookExportHintPath: (typeof path === 'string' && path) ? path : null
    });
};

export const getLoadedCodebookExportHintPath = () => codebookStore.getState().loadedCodebookExportHintPath;

export const setLoadedCodebookSavePath = (path: string | null) => {
    codebookStore.update({
        loadedCodebookSavePath: (typeof path === 'string' && path) ? path : null
    });
};

export const getLoadedCodebookSavePath = () => codebookStore.getState().loadedCodebookSavePath;

export const setLoadedCodebookImportSource = (source: CodebookImportSource) => {
    codebookStore.update({
        loadedCodebookImportSource: source || 'unknown'
    });
};

export const getLoadedCodebookImportSource = () => codebookStore.getState().loadedCodebookImportSource;

export const setShadowXmlPath = (path: string | null) => {
    codebookStore.update({
        shadowXmlPath: (typeof path === 'string' && path) ? path : null
    });
};

export const getShadowXmlPath = () => codebookStore.getState().shadowXmlPath;

export const clearVarXmlOverrides = () => {
    codebookStore.update({
        varXmlOverrides: new Map()
    });
};

export const clearVarXmlFragments = () => {
    codebookStore.update({
        varXmlFragments: new Map()
    });
};

export const setVarFragmentStoreDir = (dir: string | null) => {
    codebookStore.update({
        varFragmentStoreDir: (typeof dir === 'string' && dir) ? dir : null
    });
};

export const getVarFragmentStoreDir = () => codebookStore.getState().varFragmentStoreDir;

export const setVarFragmentOrder = (order: string[]) => {
    codebookStore.update({
        varFragmentOrder: Array.isArray(order) ? order.map((x) => String(x || '')).filter(Boolean) : []
    });
};

export const getVarFragmentOrder = () => codebookStore.getState().varFragmentOrder;

export const clearVarFragmentStore = () => {
    codebookStore.update({
        varFragmentStoreDir: null,
        varFragmentOrder: []
    });
};

export const setDataDscrTouched = (touched: boolean) => {
    codebookStore.update({
        dataDscrTouched: !!touched
    });
};

export const isDataDscrTouched = () => codebookStore.getState().dataDscrTouched;

export const setVarXmlOverride = (name: string, xml: string, prefix = '') => {
    if (!name) return;
    const next = new Map(codebookStore.getState().varXmlOverrides);
    next.set(String(name), {
        xml: String(xml ?? ''),
        prefix: String(prefix ?? '')
    });
    codebookStore.update({
        varXmlOverrides: next
    });
};

export const getVarXmlOverride = (name: string) => {
    if (!name) return null;
    return codebookStore.getState().varXmlOverrides.get(String(name)) ?? null;
};

export const getAllVarXmlOverrides = () => codebookStore.getState().varXmlOverrides;

export const setVarXmlFragment = (name: string, xml: string, prefix = '') => {
    if (!name) return;
    const next = new Map(codebookStore.getState().varXmlFragments);
    next.set(String(name), {
        xml: String(xml ?? ''),
        prefix: String(prefix ?? '')
    });
    codebookStore.update({
        varXmlFragments: next
    });
};

export const getVarXmlFragment = (name: string) => {
    if (!name) return null;
    return codebookStore.getState().varXmlFragments.get(String(name)) ?? null;
};

export const getAllVarXmlFragments = () => codebookStore.getState().varXmlFragments;

export const setVarXmlIndex = (index: VarXmlIndex | null) => {
    // Stop any previous background reader.
    try { codebookStore.getState().varXmlIndex?.stop(); } catch {}
    codebookStore.update({
        varXmlIndex: index
    });
};

export const getVarXmlIndex = () => codebookStore.getState().varXmlIndex;

export const markUserAction = () => {
    codebookStore.markUserAction();
};

export const isUserActive = (thresholdMs = 1200) => {
    return codebookStore.isUserActive(thresholdMs);
};

export const setCodebookDirty = (dirty: boolean) => {
    codebookStore.update({
        codebookDirty: !!dirty
    });
};

export const isCodebookDirty = () => codebookStore.getState().codebookDirty;

export const detectMonolangFromCodebook: Types.JsonValueBoolean = (root) => {
    try {
        if (!root || typeof root !== 'object') return false;
        const obj = root as any;
        const name = String(obj.name || '').toLowerCase();
        if (name !== 'codebook') return false;
        const attrs = obj.attributes as Record<string, unknown> | undefined;
        if (!attrs || typeof attrs !== 'object') return false;
        const keys = Object.keys(attrs);
        return keys.some((key) => normalizeAttrName(key) === 'xml:lang');
    } catch {
        return false;
    }
};

export const hasChildXmlLang: Types.JsonValueBoolean = (root) => {
    const visit = (node: any, isRoot: boolean): boolean => {
        if (!node || typeof node !== 'object') return false;
        if (!isRoot && node.attributes && typeof node.attributes === 'object') {
            const attrs = node.attributes as Record<string, unknown>;
            for (const key of Object.keys(attrs)) {
                if (normalizeAttrName(key) === 'xml:lang') return true;
            }
        }
        if (Array.isArray(node.children)) {
            for (const child of node.children) {
                if (visit(child, false)) return true;
            }
        }
        return false;
    };
    return visit(root, true);
};

export const stripChildXmlLang: Types.JsonValueVoid = (root) => {
    const visit = (node: any, isRoot: boolean): void => {
        if (!node || typeof node !== 'object') return;
        if (!isRoot && node.attributes && typeof node.attributes === 'object') {
            const attrs = node.attributes as Record<string, unknown>;
            Object.keys(attrs).forEach((key) => {
                if (normalizeAttrName(key) === 'xml:lang') {
                    delete attrs[key];
                }
            });
        }
        if (Array.isArray(node.children)) {
            node.children.forEach((child: any) => visit(child, false));
        }
    };
    visit(root, true);
};

const isTreeNode: Types.IsTreeNode = (v) => {
    return !!v && typeof v === 'object';
}

const flattenText: Types.FlattenText = (value) => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(flattenText).join(' ');
    return '';
}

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
}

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
}

const buildElementIndex: Types.BuildElementIndex = (tree, elements) => {
    const pathIndex = buildPathIndex(tree);
    const byName = new Map<string, Types.ElementIndexEntry>();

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

export const findChildWithIndex: Types.FindChildWithIndex = (parent, childName) => {
    if (!parent || typeof parent !== 'object' || !Array.isArray(parent.children)) {
        return { child: null, index: -1 };
    }
    const idx = parent.children.findIndex((c: any) => c && c.name === childName);
    return idx >= 0 ? { child: parent.children[idx], index: idx } : { child: null, index: -1 };
};

export const ensureChild: Types.EnsureChild = (parent, childName, init?) => {
    if (!parent || typeof parent !== 'object') return null;
    if (!Array.isArray(parent.children)) parent.children = [];
    let child = parent.children.find((c: any) => c && c.name === childName);
    if (child) return { child, index: parent.children.indexOf(child) };

    const order = codebookStore.getState().ddiChildOrder.get(parent.name || '');
    const newChild: any = { name: childName, ...(init ?? {}) };
    let indexInserted = parent.children.length;

    if (order && order.length) {
        const targetIdx = order.indexOf(childName);
        if (targetIdx >= 0) {
            let insertAt = parent.children.length;
            for (let i = 0; i < parent.children.length; i++) {
                const existing = parent.children[i];
                const idx = existing && existing.name ? order.indexOf(existing.name) : -1;
                if (idx >= 0 && idx > targetIdx) {
                    insertAt = i;
                    break;
                }
            }
            parent.children.splice(insertAt, 0, newChild);
            indexInserted = insertAt;
        } else {
            parent.children.push(newChild);
            indexInserted = parent.children.length - 1;
        }
    } else {
        parent.children.push(newChild);
        indexInserted = parent.children.length - 1;
    }

    return { child: newChild, index: indexInserted };
};

export const findChild: Types.FindChild = (parent, childName) => {
    if (!parent || typeof parent !== 'object') return null;
    if (!Array.isArray(parent.children)) return null;
    return parent.children.find((c: any) => c && c.name === childName) ?? null;
};

export const getNodeByIdxPath: Types.GetNodeByIdxPath = (root, idxPath) => {
    if (!root) return { parent: null, node: null, index: -1 };
    if (!Array.isArray(idxPath) || idxPath.length === 0) return { parent: null, node: root, index: -1 };
    let parent: any = null;
    let cursor: any = root;
    for (let i = 0; i < idxPath.length; i++) {
        parent = cursor;
        const idx = idxPath[i];
        if (!parent || !Array.isArray(parent.children) || idx < 0 || idx >= parent.children.length) {
            return { parent: null, node: null, index: -1 };
        }
        cursor = parent.children[idx];
    }
    return { parent, node: cursor, index: idxPath[idxPath.length - 1] };
};

const buildChildOrder: Types.BuildChildOrder = (tree) => {
    const map = new Map<string, string[]>();
    const visit = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node.children)) {
            const names = node.children
                .map((c: any) => (c && typeof c === 'object' ? c.name : null))
                .filter((n: any) => typeof n === 'string') as string[];
            if (typeof node.name === 'string') {
                map.set(node.name, names);
            }
            node.children.forEach((c: any) => visit(c));
        }
    };
    visit(tree);
    return map;
};

const rebuildElementIndex = () => {
    const state = codebookStore.getState();
    if (!state.ddielements) return;

    try {
        codebookStore.update({
            ddielementIndex: buildElementIndex(state.dditree, state.ddielements),
            ddiChildOrder: buildChildOrder(state.dditree)
        });
    } catch (error) {
        codebookStore.update({
            ddielementIndex: null,
            ddiChildOrder: new Map()
        });
        try { console.error('[Main] failed to build DDI element index', error); } catch {}
    }
};

export const setDDIBundle: Types.SetDDIBundle = (bundle) => {
    if (!bundle) {
        codebookStore.update({
            dditree: null,
            ddielements: null,
            ddiglobalAttributes: null,
            ddielementIndex: null,
            ddiChildOrder: new Map()
        });
        return;
    }
    codebookStore.update({
        dditree: bundle.tree,
        ddielements: bundle.elements,
        ddiglobalAttributes: (bundle as any).global_attributes ?? null
    });
    rebuildElementIndex();
};

export const searchDDIElements: Types.SearchDDIElements = (query, opts?) => {
    if (!codebookStore.getState().ddielementIndex) rebuildElementIndex();
    const index = codebookStore.getState().ddielementIndex;
    if (!index) return [];

    try {
        return index.search(query, opts);
    } catch {
        return [];
    }
};

export const getDDIElement: Types.GetDDIElement = (name) => {
    if (!codebookStore.getState().ddielementIndex) rebuildElementIndex();
    const index = codebookStore.getState().ddielementIndex;
    if (!index) return null;

    return index.byName.get(name) ?? null;
};

export const setLoadedCodebook: Types.JsonValueVoid = (book) => {
    codebookStore.update({
        loadedCodebook: book,
        monolang: detectMonolangFromCodebook(book)
    });
};

export const getDDITree = () => codebookStore.getState().dditree;
export const getDDIElements = () => codebookStore.getState().ddielements;
export const getDDIGlobalAttributes = () => codebookStore.getState().ddiglobalAttributes;
export const getLoadedCodebook = () => codebookStore.getState().loadedCodebook;
export const getMonolang = () => codebookStore.getState().monolang;
