import * as fs from 'fs';
import type { JsonValue } from '../dditree.types';

type NodeLike = {
  name: string;
  attributes?: Record<string, string>;
  children?: NodeLike[];
  value?: string;
  dataset_missing?: boolean;
};

const localName = (name: string): string => {
  const s = String(name || '').trim();
  const i = s.indexOf(':');
  return i >= 0 ? s.slice(i + 1) : s;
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

const parseAttrs = (openTag: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const rx = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null = null;
  while ((m = rx.exec(openTag)) !== null) {
    const key = String(m[1] || '');
    const value = decodeXml((m[3] ?? m[4] ?? '').trim());
    out[key] = value;
  }
  return out;
};

const extractEmbeddedDatasetAndStrip = (xml: string): { xml: string; b64: string | null } => {
  let embedded: string | null = null;
  const notesRx = /<(?:[A-Za-z0-9_.-]+:)?notes\b[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?notes\s*>/gi;
  const out = xml.replace(notesRx, (block) => {
    const open = block.match(/<[^>]+>/)?.[0] || '';
    const attrs = parseAttrs(open);
    const id = String(attrs.ID ?? attrs.id ?? '').trim().toLowerCase();
    const subject = String(attrs.subject ?? '').trim().toLowerCase();
    if (id === 'rawdata' && subject.includes('serialized gzip')) {
      const body = block
        .replace(/^<[^>]+>/, '')
        .replace(/<\/(?:[A-Za-z0-9_.-]+:)?notes\s*>$/i, '')
        .replace(/\s+/g, '');
      if (body) embedded = body;
      // Drop huge rawdata note from tree parsing to keep parsing fast.
      return '';
    }
    return block;
  });
  return { xml: out, b64: embedded };
};

const stripDataDscr = (xml: string): string => {
  return xml.replace(
    /<(?:[A-Za-z0-9_.-]+:)?dataDscr\b[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?dataDscr\s*>/gi,
    ''
  );
};

const parseXmlToTree = (xml: string): NodeLike | null => {
  const tokenRx = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/[^>]+>|<[^>]+>|[^<]+/gi;
  const stack: NodeLike[] = [];
  let root: NodeLike | null = null;
  let m: RegExpExecArray | null = null;

  while ((m = tokenRx.exec(xml)) !== null) {
    const tok = m[0];
    if (!tok) continue;
    if (tok.startsWith('<!--') || tok.startsWith('<?') || tok.startsWith('<!DOCTYPE')) continue;
    if (tok.startsWith('<![CDATA[')) {
      const cur = stack[stack.length - 1];
      if (!cur) continue;
      const txt = tok.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
      const next = decodeXml(txt).trim();
      if (!next) continue;
      cur.value = cur.value ? `${cur.value}${next}` : next;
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
      const node: NodeLike = { name: localName(rawName) };
      const attrs = parseAttrs(attrsRaw);
      if (Object.keys(attrs).length) node.attributes = attrs;

      if (!root) root = node;
      const parent = stack[stack.length - 1];
      if (parent) {
        if (!parent.children) parent.children = [];
        parent.children.push(node);
      }
      if (!selfClosing) stack.push(node);
      continue;
    }

    // Text node
    const cur = stack[stack.length - 1];
    if (!cur) continue;
    const txt = decodeXml(tok).trim();
    if (!txt) continue;
    cur.value = cur.value ? `${cur.value}${txt}` : txt;
  }

  return root;
};

const parseCodebookXmlText = (xmlText: string): { tree: JsonValue | null; embeddedB64: string | null } => {
  let xml = xmlText;
  if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1);
  const strippedRaw = extractEmbeddedDatasetAndStrip(xml);
  const stripped = stripDataDscr(strippedRaw.xml);
  const root = parseXmlToTree(stripped);
  if (!root) return { tree: null, embeddedB64: strippedRaw.b64 };
  const tree: NodeLike = root;
  // Keep the same normalized-root contract as normalize_codebook().
  tree.name = 'codeBook';
  tree.dataset_missing = !strippedRaw.b64;
  return { tree: tree as unknown as JsonValue, embeddedB64: strippedRaw.b64 };
};

export const readTextFromStream = async (stream: ReadableStream<Uint8Array | string>): Promise<string> => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];

  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const value = next.value;
      chunks.push(typeof value === 'string'
        ? value
        : decoder.decode(value, { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) chunks.push(tail);
    return chunks.join('');
  } finally {
    reader.releaseLock();
  }
};

export const parseCodebookXmlJsFromText = async (
  xmlText: string
): Promise<{ tree: JsonValue | null; embeddedB64: string | null }> => {
  try {
    return parseCodebookXmlText(xmlText);
  } catch {
    return { tree: null, embeddedB64: null };
  }
};

export const parseCodebookXmlJsFromStream = async (
  stream: ReadableStream<Uint8Array | string>
): Promise<{ tree: JsonValue | null; embeddedB64: string | null }> => {
  try {
    return parseCodebookXmlText(await readTextFromStream(stream));
  } catch {
    return { tree: null, embeddedB64: null };
  }
};

export const parseCodebookXmlJs = async (xmlPath: string): Promise<{ tree: JsonValue | null; embeddedB64: string | null }> => {
  try {
    return parseCodebookXmlText(await fs.promises.readFile(xmlPath, 'utf8'));
  } catch {
    return { tree: null, embeddedB64: null };
  }
};
