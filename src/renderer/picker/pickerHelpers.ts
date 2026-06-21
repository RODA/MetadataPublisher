/** Normalization, filtering, and tree-path helpers shared by picker views. */

import type { PickerElement } from './pickerTypes';

export const escapeHTML = (text: string): string =>
    text.replace(/[&<>"']/g, (c) => {
        switch (c) {
            case '&': return '&amp;';
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '"': return '&quot;';
            case "'": return '&#39;';
            default: return c;
        }
    });

export const normalizeAttr = (name: string): string =>
    name.replace(/^xml:/i, 'xml').replace(/[^a-z0-9]+/gi, '').toLowerCase();

export const normalizeName = (name: string): string => {
    const noNs = name.includes(':') ? (name.split(':').pop() || name) : name;
    return noNs.replace(/\.\d+$/u, '');
};

export const normalizeAttrName = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
};

export const isRepeatableElement = (rawElements: Record<string, any> | null, base: string): boolean => {
    const normBase = normalizeName(base);
    const entry = rawElements ? (rawElements[normBase] || rawElements[base] || undefined) : undefined;
    if (!entry) return false;
    const value = (entry.repeatable ?? entry.isRepeatable ?? entry.multiple ?? entry.cardinality ?? entry.occurs ?? entry.maxOccurs) as any;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 1 && value !== 0;
    if (typeof value === 'string') {
        const normalized = value.toLowerCase();
        if (normalized === 'true' || normalized === 'multiple' || normalized === 'many' || normalized === 'unbounded') return true;
        const parsed = parseInt(normalized, 10);
        if (!Number.isNaN(parsed)) return parsed !== 1 && parsed !== 0;
    }
    return false;
};

export const localizedCodebookTitle = (
    elementName: string,
    fallback: string | undefined,
    translate: (key: string) => string,
): string => {
    const normalized = normalizeName(elementName);
    const key = `codebook.${normalized}`;
    try {
        const localized = translate(key);
        if (localized && localized !== key) return localized;
    } catch {}
    return fallback || elementName;
};

export const resolveAllPaths = (entry: PickerElement | null, parentContext?: string[] | null): string[][] => {
    if (!entry) return [];
    if (Array.isArray(entry.allPaths) && entry.allPaths.length) {
        let paths = entry.allPaths.filter((p) => Array.isArray(p) && p.length) as string[][];
        if (parentContext && parentContext.length) {
            const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
            const ctxRaw = parentContext.map((s) => norm(s)).filter(Boolean);
            const ctx = (ctxRaw[0] === 'root') ? ctxRaw.slice(1) : ctxRaw;
            paths = paths.filter((p) => {
                if (!Array.isArray(p) || !p.length) return false;
                if (ctx.length === 0) return true;
                const pn = p.map((s) => norm(s)).filter(Boolean);
                if (pn.length < ctx.length + 1) return false;
                let ok = true;
                for (let i = 0; i < ctx.length; i += 1) {
                    if (pn[i] !== ctx[i]) { ok = false; break; }
                }
                if (ok) return true;
                const parentSegs = pn.slice(0, -1);
                if (parentSegs.length < ctx.length) return false;
                const start = parentSegs.length - ctx.length;
                for (let i = 0; i < ctx.length; i += 1) {
                    if (parentSegs[start + i] !== ctx[i]) return false;
                }
                return true;
            });
        }
        return paths;
    }
    if (Array.isArray(entry.path) && entry.path.length) {
        const base = [entry.path];
        if (parentContext && parentContext.length) {
            const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
            const ctxRaw = parentContext.map((s) => norm(s)).filter(Boolean);
            const ctx = (ctxRaw[0] === 'root') ? ctxRaw.slice(1) : ctxRaw;
            return base.filter((p) => {
                if (!Array.isArray(p) || !p.length) return false;
                if (ctx.length === 0) return true;
                const pn = p.map((s) => norm(s)).filter(Boolean);
                if (pn.length < ctx.length + 1) return false;
                let ok = true;
                for (let i = 0; i < ctx.length; i += 1) {
                    if (pn[i] !== ctx[i]) { ok = false; break; }
                }
                if (ok) return true;
                const parentSegs = pn.slice(0, -1);
                if (parentSegs.length < ctx.length) return false;
                const start = parentSegs.length - ctx.length;
                for (let i = 0; i < ctx.length; i += 1) {
                    if (parentSegs[start + i] !== ctx[i]) return false;
                }
                return true;
            });
        }
        return base;
    }
    return [];
};

export const resolveDocTreePathForName = (elementName: string, rootNode: any, docRootName: string | null): string[] | null => {
    if (!rootNode || !docRootName) return null;
    const norm = (n: string) => normalizeName(n).toLowerCase();
    const targetNorm = norm(elementName);
    const findRoot = (node: any): any | null => {
        if (!node || typeof node !== 'object') return null;
        const nm = typeof node.name === 'string' ? node.name : '';
        if (nm && norm(nm) === norm(docRootName)) return node;
        const kids = Array.isArray(node.children) ? node.children : [];
        for (const kid of kids) {
            const found = findRoot(kid);
            if (found) return found;
        }
        return null;
    };
    const findWithPath = (node: any, path: string[]): string[] | null => {
        if (!node || typeof node !== 'object') return null;
        const nm = typeof node.name === 'string' ? node.name : '';
        const nextPath = nm ? [...path, nm] : path;
        if (nm && norm(nm) === targetNorm) return nextPath;
        const kids = Array.isArray(node.children) ? node.children : [];
        for (const kid of kids) {
            const found = findWithPath(kid, nextPath);
            if (found) return found;
        }
        return null;
    };
    const root = findRoot(rootNode);
    if (!root) return null;
    return findWithPath(root, []);
};

export const formatPathsForDisplay = (
    entry: PickerElement | null,
    selectedPath: string[] | null | undefined,
    parentContext: string[] | null | undefined,
    multipleLineagesHint: string,
): string => {
    if (!entry) return '';
    const allPaths = resolveAllPaths(entry, parentContext);
    if (!allPaths.length) return entry.name ?? '';
    if (allPaths.length === 1) return allPaths[0].join(' > ');
    if (selectedPath && selectedPath.length) {
        return selectedPath.join(' > ');
    }
    return multipleLineagesHint;
};

export const prettyXml = (raw: string): string => {
    const str = (raw || '').trim();
    if (!str.startsWith('<')) return raw;
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(str, 'application/xml');
        if (doc.getElementsByTagName('parsererror').length) return raw;
        const indentNode = (node: Node, depth: number, out: string[]): void => {
            const pad = '  '.repeat(depth);
            const children = Array.from(node.childNodes);
            if (node.nodeType === Node.ELEMENT_NODE) {
                const el = node as Element;
                const attrs = Array.from(el.attributes).map((a) => `${a.name}="${a.value}"`).join(' ');
                const open = attrs ? `<${el.tagName} ${attrs}>` : `<${el.tagName}>`;
                out.push(`${pad}${open}`);
                children.forEach((child) => indentNode(child, depth + 1, out));
                out.push(`${pad}</${el.tagName}>`);
            } else if (node.nodeType === Node.TEXT_NODE) {
                const text = (node.textContent || '').trim();
                if (text) out.push(`${pad}${text}`);
            }
        };
        const lines: string[] = [];
        indentNode(doc.documentElement, 0, lines);
        return lines.join('\n');
    } catch {
        return raw;
    }
};
