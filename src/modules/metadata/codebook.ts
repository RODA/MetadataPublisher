/** Public facade over codebook state, DDI indexes, fragments, and lifecycle signals. */

import * as Types from './codebook.types';
import { createLogger } from '../../library/logger';
import type { VarXmlIndex } from './fragments/varXmlIndex';
import { codebookStore } from './core/codebook.store';
export { codebookStore };
import type { CodebookImportSource } from './core/codebook.store';
import { buildChildOrder, buildElementIndex, normalizeAttrName } from './core/codebookDdiIndex';

const logger = createLogger('metadata:codebook');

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
    try { codebookStore.getState().varXmlIndex?.stop(); } catch (error) {
        logger.warn('failed to stop previous variable XML index', { error });
    }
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
    const child = parent.children.find((c: any) => c && c.name === childName);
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
        logger.error('failed to build DDI element index', { error });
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
