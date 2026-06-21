/** Minimal namespace-preserving XML tree parser, editor, and serializer for mutations. */

export type AnyNode = {
    name: string;
    attributes?: Record<string, string>;
    children?: AnyNode[];
    value?: string;
    [k: string]: unknown;
};

type PathSeg = {
    name: string;
    index: number; // 1-based occurrence index among same-name siblings
};

export const toNode = (value: unknown): AnyNode | null => {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name : '';
    if (!name) return null;
    const out: AnyNode = { name };
    const attrsRaw = (obj.attributes && typeof obj.attributes === 'object')
        ? (obj.attributes as Record<string, unknown>)
        : ((obj.attrs && typeof obj.attrs === 'object') ? (obj.attrs as Record<string, unknown>) : null);
    if (attrsRaw) {
        const attrs: Record<string, string> = {};
        Object.entries(attrsRaw).forEach(([k, v]) => {
            attrs[String(k)] = String(v ?? '');
        });
        if (Object.keys(attrs).length) out.attributes = attrs;
    }
    if ('value' in obj) out.value = String(obj.value ?? '');
    if (Array.isArray(obj.children)) {
        const kids = (obj.children as unknown[]).map((x) => toNode(x)).filter(Boolean) as AnyNode[];
        if (kids.length) out.children = kids;
    }
    return out;
};

const decodeXml = (s: string): string => {
    return String(s || '')
        .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#([0-9]+);/g, (_m, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
};

const parsePath = (xpath: unknown): PathSeg[] => {
    const raw = String(xpath ?? '').trim();
    if (!raw) return [];
    const segs = raw.split('/').map((s) => s.trim()).filter(Boolean);
    return segs.map((seg) => {
        const m = /^([^\[]+?)(?:\[(\d+)\])?$/.exec(seg);
        if (!m) return { name: seg, index: 1 };
        const idx = Number.parseInt(m[2] || '1', 10);
        return { name: String(m[1] || ''), index: Number.isFinite(idx) && idx > 0 ? idx : 1 };
    }).filter((s) => !!s.name);
};

const resolveChildByOccurrence = (parent: AnyNode, seg: PathSeg): { node: AnyNode | null; absIndex: number } => {
    const kids = Array.isArray(parent.children) ? parent.children : [];
    let seen = 0;
    for (let i = 0; i < kids.length; i += 1) {
        if (String(kids[i]?.name) !== seg.name) continue;
        seen += 1;
        if (seen === seg.index) return { node: kids[i], absIndex: i };
    }
    return { node: null, absIndex: -1 };
};

export const resolvePath = (
    root: AnyNode,
    xpath: unknown
): { parent: AnyNode | null; node: AnyNode | null; absIndex: number; segs: PathSeg[] } => {
    const segs = parsePath(xpath);
    if (!segs.length) return { parent: null, node: root, absIndex: -1, segs };
    let cursor: AnyNode | null = root;
    let parent: AnyNode | null = null;
    let absIndex = -1;
    let start = 0;
    if (segs[0] && segs[0].name === root.name) start = 1;
    for (let i = start; i < segs.length; i += 1) {
        if (!cursor) return { parent: null, node: null, absIndex: -1, segs };
        const next = resolveChildByOccurrence(cursor, segs[i]);
        if (!next.node) return { parent: null, node: null, absIndex: -1, segs };
        parent = cursor;
        cursor = next.node;
        absIndex = next.absIndex;
    }
    return { parent, node: cursor, absIndex, segs };
};

export const ensurePath = (root: AnyNode, xpath: unknown): { ok: boolean; error?: string } => {
    const segs = parsePath(xpath);
    if (!segs.length) return { ok: true };
    let cursor: AnyNode = root;
    let start = 0;
    if (segs[0] && segs[0].name === root.name) start = 1;
    for (let i = start; i < segs.length; i += 1) {
        const seg = segs[i];
        if (!Array.isArray(cursor.children)) cursor.children = [];
        const current = resolveChildByOccurrence(cursor, seg);
        if (current.node) {
            cursor = current.node;
            continue;
        }
        if (seg.index > 1) {
            return { ok: false, error: 'Cannot makePath with missing indexed sibling.' };
        }
        const created: AnyNode = { name: seg.name, children: [] };
        cursor.children.push(created);
        cursor = created;
    }
    return { ok: true };
};

export const ensureAttributes = (node: AnyNode): Record<string, string> => {
    if (!node.attributes || typeof node.attributes !== 'object') node.attributes = {};
    return node.attributes;
};

const escapeXmlText = (s: string): string => {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
};

const escapeXmlAttr = (s: string): string => {
    return escapeXmlText(s).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
};

export const serializeNode = (node: AnyNode, level = 0): string => {
    const indent = '  '.repeat(level);
    const attrs = node.attributes && typeof node.attributes === 'object'
        ? Object.entries(node.attributes).map(([k, v]) => ` ${k}="${escapeXmlAttr(String(v ?? ''))}"`).join('')
        : '';
    const kids = Array.isArray(node.children) ? node.children : [];
    const hasValue = Object.prototype.hasOwnProperty.call(node, 'value');
    const value = hasValue ? String(node.value ?? '') : '';

    if (!kids.length && !hasValue) {
        return `${indent}<${node.name}${attrs}/>`;
    }
    if (!kids.length) {
        return `${indent}<${node.name}${attrs}>${escapeXmlText(value)}</${node.name}>`;
    }
    const body = kids.map((k) => serializeNode(k, level + 1)).join('\n');
    if (!hasValue || !value) {
        return `${indent}<${node.name}${attrs}>\n${body}\n${indent}</${node.name}>`;
    }
    return `${indent}<${node.name}${attrs}>${escapeXmlText(value)}\n${body}\n${indent}</${node.name}>`;
};

export const parseXmlToTree = (xml: string): AnyNode | null => {
    const tokenRx = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/[^>]+>|<[^>]+>|[^<]+/gi;
    const stack: AnyNode[] = [];
    let root: AnyNode | null = null;
    let m: RegExpExecArray | null = null;
    while ((m = tokenRx.exec(xml)) !== null) {
        const tok = m[0];
        if (!tok) continue;
        if (tok.startsWith('<!--') || tok.startsWith('<?') || tok.startsWith('<!DOCTYPE')) continue;
        if (tok.startsWith('<![CDATA[')) {
            const cur = stack[stack.length - 1];
            if (!cur) continue;
            const txt = tok.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
            cur.value = `${String(cur.value ?? '')}${txt}`;
            continue;
        }
        if (tok.startsWith('</')) {
            if (stack.length) stack.pop();
            continue;
        }
        if (tok.startsWith('<')) {
            const selfClosing = /\/>\s*$/.test(tok);
            const inner = tok.slice(1, tok.length - (selfClosing ? 2 : 1)).trim();
            if (!inner) continue;
            const sp = inner.search(/\s/);
            const rawName = sp >= 0 ? inner.slice(0, sp) : inner;
            const attrsRaw = sp >= 0 ? inner.slice(sp + 1) : '';
            const tagName = rawName.includes(':') ? rawName.slice(rawName.indexOf(':') + 1) : rawName;
            const node: AnyNode = { name: tagName };
            const attrs: Record<string, string> = {};
            const attrRx = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
            let am: RegExpExecArray | null = null;
            while ((am = attrRx.exec(attrsRaw)) !== null) {
                attrs[String(am[1] || '')] = decodeXml(String(am[3] ?? am[4] ?? ''));
            }
            if (Object.keys(attrs).length) node.attributes = attrs;
            if (!root) root = node;
            const parent = stack[stack.length - 1];
            if (parent) {
                if (!Array.isArray(parent.children)) parent.children = [];
                parent.children.push(node);
            }
            if (!selfClosing) stack.push(node);
            continue;
        }
        const cur = stack[stack.length - 1];
        if (!cur) continue;
        const txt = decodeXml(tok);
        if (!txt.trim()) continue;
        cur.value = `${String(cur.value ?? '')}${txt.trim()}`;
    }
    return root;
};

export const getFirstChildByName = (parent: AnyNode, name: string): AnyNode | null => {
    const kids = Array.isArray(parent.children) ? parent.children : [];
    const found = kids.find((k) => String(k?.name) === String(name));
    return found || null;
};

export const getOrCreateFirstChildByName = (parent: AnyNode, name: string): AnyNode => {
    const found = getFirstChildByName(parent, name);
    if (found) return found;
    const child: AnyNode = { name };
    if (!Array.isArray(parent.children)) parent.children = [];
    parent.children.push(child);
    return child;
};
