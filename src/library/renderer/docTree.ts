import type * as DT from './docTree.types';
import { renderState } from './state';
import { normalizeName } from './shared';
import { renderDocMeta } from './docMeta';

const createDefaultDocTree = (): DT.DocTreeNode => ({
  name: 'var',
  children: [
    // Labels and categories are edited primarily in Dataset view, but also exposed
    // here so users can add language variants via xml:lang on specific nodes.
    { name: 'labl' },
    {
      name: 'qstn',
      children: [
        { name: 'preQTxt' },
        { name: 'qstnLit' },
        { name: 'postQTxt' },
        { name: 'ivuInstr' },
      ],
    },
    { name: 'txt' },
    { name: 'concept' },
    {
      name: 'catgry',
      children: [
        { name: 'catValu' },
        { name: 'labl' },
      ],
    },
    {
      name: 'invalrng',
      children: [
        { name: 'range' },
      ],
    },
    {
      name: 'valrng',
      children: [
        { name: 'range' },
      ],
    },
    { name: 'varFormat' },
  ],
});

const safeParseXml = (xml: string): Document | null => {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, 'application/xml');
    const pe = doc.getElementsByTagName('parsererror');
    if (pe && pe.length) return null;
    return doc;
  } catch {
    return null;
  }
};

const elLocalName = (el: Element): string => {
  const ln = (el as any).localName ? String((el as any).localName) : '';
  if (ln) return ln;
  const nm = String(el.tagName || '');
  const i = nm.indexOf(':');
  return i >= 0 ? nm.slice(i + 1) : nm;
};

const elNamePreserveCase = (el: Element): string => {
  // For XML documents, tagName preserves source casing. Strip namespace prefix if present.
  const nm = String(el.tagName || '');
  const i = nm.indexOf(':');
  return i >= 0 ? nm.slice(i + 1) : nm;
};

const snapshotAttrs = (el: Element): Record<string, string> => {
  const out: Record<string, string> = {};
  try {
    for (const a of Array.from(el.attributes || [])) {
      const k = String(a.name || '').trim();
      if (!k) continue;
      out[k] = String(a.value ?? '');
    }
  } catch {}
  return out;
};

const snapshotText = (el: Element): string => {
  try {
    return String(el.textContent ?? '');
  } catch {
    return '';
  }
};

const snapshotDirectText = (el: Element): string => {
  // Only text nodes directly under this element (exclude descendant element text).
  // This prevents container nodes (e.g. catgry) from showing aggregated child content.
  try {
    const parts: string[] = [];
    el.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const t = String(n.textContent ?? '');
        if (t) parts.push(t);
      }
    });
    return parts.join('');
  } catch {
    return '';
  }
};

const hasDirectTextNode = (el: Element): boolean => {
  try {
    let found = false;
    el.childNodes.forEach((n) => {
      if (!found && n.nodeType === Node.TEXT_NODE) found = true;
    });
    return found;
  } catch {
    return false;
  }
};

export const buildDocTreeFromVarXml = (varXml: string, xmlns: string = ''): DT.DocTreeNode => {
  const wrapper = `<mpRoot${xmlns && String(xmlns).trim() ? ' ' + String(xmlns).trim() : ''}>${String(varXml || '')}</mpRoot>`;
  const doc = safeParseXml(wrapper);
  if (!doc) return createDefaultDocTree();
  const rootEl = doc.documentElement;
  if (!rootEl) return createDefaultDocTree();
  const varEl = Array.from(rootEl.children || []).find((c) => elLocalName(c) === 'var') ?? null;
  if (!varEl) return createDefaultDocTree();

  const elementToNode = (el: Element): DT.DocTreeNode => {
    const name = elNamePreserveCase(el);
    const node: DT.DocTreeNode = { name };
    const attrs = snapshotAttrs(el);
    const directText = snapshotDirectText(el);
    const hasContent = !!String(directText ?? '').trim();
    node.mp = {
      materialized: true,
      content: hasContent,
      hasTextNode: hasDirectTextNode(el),
      attrs: Object.keys(attrs).reduce((m, k) => { m[k] = true; return m; }, {} as Record<string, boolean>),
      text: directText,
      attrValues: attrs,
    };
    const kids = Array.from(el.children || []);
    if (kids.length) node.children = kids.map(elementToNode);
    return node;
  };

  return elementToNode(varEl);
};

export const setDocTreeForVariable = (variableKey: string, root: DT.DocTreeNode) => {
  const key = variableKey ? String(variableKey) : '__default__';
  renderState.docTreesByVariable[key] = root;
};

export const docIdxPathToRelXpath = (root: DT.DocTreeNode, idxPath: number[] | null): string | null => {
  if (!root) return null;
  const segs: string[] = ['var'];
  if (!idxPath || idxPath.length === 0) return segs.join('/');
  let cur: DT.DocTreeNode = root;
  for (let d = 0; d < idxPath.length; d += 1) {
    const idx = idxPath[d];
    const kids = Array.isArray(cur.children) ? cur.children : [];
    if (idx < 0 || idx >= kids.length) return null;
    const node = kids[idx];
    const nm = String(node.name || '');
    if (!nm) return null;
    const base = normalizeName(nm).toLowerCase();
    const positions: number[] = [];
    for (let i = 0; i < kids.length; i += 1) {
      const kn = String(kids[i]?.name || '');
      if (!kn) continue;
      if (normalizeName(kn).toLowerCase() === base) positions.push(i);
    }
    const posIdx = positions.indexOf(idx);
    const needsIndex = positions.length > 1;
    if (needsIndex && posIdx >= 0) segs.push(`${nm}[${posIdx + 1}]`);
    else segs.push(nm);
    cur = node;
  }
  return segs.join('/');
};

export const setDocMetaContext: DT.SetDocMetaContext = (context) => {
  renderState.docMetaContext = context;
};

export const setDocTreeContext: DT.SetDocTreeContext = (context) => {
  renderState.docTreeContext = context;
};

export const getDocSelectedElementName: DT.GetDocSelectedElementName = () => renderState.docSelectedElementName;

export const setDocSelectedElementName: DT.SetDocSelectedElementName = (name) => {
  renderState.docSelectedElementName = name;
};

export const getDocSelectedPath: DT.GetDocSelectedPath = () => renderState.docSelectedPath;

export const setDocSelectedPath: DT.SetDocSelectedPath = (path) => {
  renderState.docSelectedPath = Array.isArray(path) ? [...path] : null;
};

export const setDocRepeatableElements: DT.SetDocRepeatableElements = (elements) => {
  renderState.docRepeatableElements = elements;
};

export const isRepeatable: DT.IsRepeatable = (base) => {
  const e = renderState.docRepeatableElements
    ? (renderState.docRepeatableElements[base] || renderState.docRepeatableElements[base + ''] || undefined)
    : undefined;
  if (!e) return false;
  // Heuristics: consider common fields that denote multiplicity
  const v = (e as any).repeatable ?? (e as any).isRepeatable ?? (e as any).multiple
    ?? (e as any).cardinality ?? (e as any).occurs ?? (e as any).maxOccurs;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 1 && v !== 0;
  if (typeof v === 'string') {
    const s = v.toLowerCase();
    if (s === 'true' || s === 'multiple' || s === 'many' || s === 'unbounded') return true;
    const n = parseInt(s, 10);
    if (!Number.isNaN(n)) return n !== 1 && n !== 0;
  }
  return false;
};

export const hasDocAllowedChildren: DT.HasDocAllowedChildren = (name) => {
  if (!name || !renderState.docRepeatableElements) return false;
  const norm = normalizeName(name);
  const meta = (renderState.docRepeatableElements as Record<string, unknown>)[norm]
    ?? (renderState.docRepeatableElements as Record<string, unknown>)[name];
  if (!meta || typeof meta !== 'object') return false;
  const rawChildren = (meta as any).children ?? (meta as any).subelements ?? (meta as any).elements;
  if (!rawChildren) return false;
  if (Array.isArray(rawChildren)) return rawChildren.length > 0;
  if (typeof rawChildren === 'object') {
    return Object.values(rawChildren).some((group: any) => {
      if (Array.isArray(group)) return group.length > 0;
      if (group && typeof group === 'object' && 'name' in group) return true;
      if (typeof group === 'string' && group) return true;
      return false;
    });
  }
  return true;
};

export const getCurrentDocTreeRoot: DT.GetCurrentDocTreeRoot = () => {
  const datasetSelectionKind = renderState.docMetaContext?.getDatasetSelectionKind() ?? null;
  const datasetSelectedVariable = renderState.docMetaContext?.getDatasetSelectedVariable() ?? null;
  const key = datasetSelectionKind === 'variable' && datasetSelectedVariable
    ? String(datasetSelectedVariable)
    : '__default__';
  if (!renderState.docTreesByVariable[key]) {
    renderState.docTreesByVariable[key] = createDefaultDocTree();
  }
  return renderState.docTreesByVariable[key];
};

export const insertIntoDocTree: DT.InsertIntoDocTree = (root, parentName, childName) => {
  const norm = (n: string) => normalizeName(n).toLowerCase();
  const targetNorm = norm(parentName);
  const childNorm = norm(childName);
  const repeatable = isRepeatable(childNorm);

  const visit = (node: DT.DocTreeNode): boolean => {
    if (norm(node.name) === targetNorm) {
      if (!node.children) node.children = [];
      const existing = node.children.find((c) => norm(c.name) === childNorm);
      if (existing && !repeatable) return true; // already there, not repeatable
      node.children.push({ name: childName });
      return true;
    }
    if (!node.children) return false;
    for (const child of node.children) {
      if (visit(child)) return true;
    }
    return false;
  };

  visit(root);
};

export const addSiblingInDocTree: DT.AddSiblingInDocTree = (root, path, targetName) => {
  if (!path || path.length === 0) return;
  const repeatable = isRepeatable(normalizeName(targetName));
  if (!repeatable) return;
  const loc = getDocLocationByPath(root, path);
  if (!loc || !loc.parent.children) return;
  const baseName = String(targetName);
  const normBase = normalizeName(baseName).toLowerCase();
  const siblings = loc.parent.children;
  // Insert as the last sibling in this same-name group (matches how the backend appends repeatables
  // and avoids re-ordering surprises when the UI later rebuilds the tree from XML).
  let lastIdx = -1;
  for (let i = 0; i < siblings.length; i += 1) {
    if (normalizeName(String(siblings[i]?.name || '')).toLowerCase() === normBase) lastIdx = i;
  }
  const insertAt = lastIdx >= 0 ? lastIdx + 1 : loc.index + 1;
  siblings.splice(insertAt, 0, { name: baseName });
};

export const isDocTabActive: DT.IsDocTabActive = () => {
  const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
  return !!(docAreaEl && docAreaEl.classList.contains('is-active'));
};

export const getDocLocationByPath: DT.GetDocLocationByPath = (root, path) => {
  if (!path) return null;
  // `parent` should be the container that owns `node` in its `children` array.
  // (The previous implementation incorrectly returned the leaf node as its own parent,
  // which caused sibling insertions/deletions to mutate the wrong level.)
  let parent: DT.DocTreeNode = root;
  let node: DT.DocTreeNode = root;
  let index = -1;
  for (const p of path) {
    if (!node.children || node.children.length <= p) return null;
    parent = node;
    index = p;
    node = node.children[p];
  }
  return { parent, node, index };
};

export const deleteFromDocTreeByPath: DT.DeleteFromDocTreeByPath = (root, path) => {
  if (!path || path.length === 0) return;
  const loc = getDocLocationByPath(root, path);
  if (!loc || !loc.parent.children) return;
  loc.parent.children.splice(loc.index, 1);
};

export const formatDocTreeNodeLabel = (
  node: DT.DocTreeNode,
  formatElementLabel: (name: string) => string
): string => {
  const base = formatElementLabel(node.name);
  const nm = normalizeName(String(node.name || '')).toLowerCase();
  let suffix = '';
  if (nm === 'catgry') {
    const cv = Array.isArray(node.children) ? node.children.find((c) => normalizeName(String(c.name || '')).toLowerCase() === 'catvalu') : null;
    const v = cv?.mp?.text !== undefined ? String(cv.mp.text).trim() : '';
    const attrs = node.mp?.attrValues || {};
    const missing = String((attrs as any).missing ?? '').trim().toUpperCase() === 'Y';
    if (v) suffix = ` [${v}]`;
    if (missing) suffix += ' (missing)';
  } else if (nm === 'range') {
    const attrs = node.mp?.attrValues || {};
    const min = String((attrs as any).min ?? '').trim();
    const max = String((attrs as any).max ?? '').trim();
    const units = String((attrs as any).UNITS ?? (attrs as any).units ?? '').trim();
    const bits: string[] = [];
    if (min) bits.push(`min=${min}`);
    if (max) bits.push(`max=${max}`);
    if (units) bits.push(`UNITS=${units}`);
    if (bits.length) suffix = ` (${bits.join(' ')})`;
  } else {
    const attrs = node.mp?.attrValues || {};
    const lang = String((attrs as any)['xml:lang'] ?? (attrs as any).lang ?? '').trim();
    const type = String((attrs as any).type ?? '').trim();
    const t = node.mp?.text !== undefined ? String(node.mp.text).trim() : '';
    if (lang && nm === 'labl') suffix += ` {${lang}}`;
    if (type && (nm === 'sumstat' || nm === 'catstat')) suffix += ` (type=${type})`;
    if (t) suffix += ` = ${t.length > 36 ? t.slice(0, 36) + '…' : t}`;
  }
  return base + suffix;
};

export const renderDocTree: DT.RenderDocTree = (root) => {
  if (!renderState.docTreeContext || !root) return;
  const {
    updateDocAddButtons,
    formatElementLabel,
  } = renderState.docTreeContext;

  root.innerHTML = '';
  const tree = document.createElement('ul');
  tree.className = 'tree';

  let selectedItem: HTMLLIElement | null = null;
  let selectedName = getDocSelectedElementName();
  const initialPath = getDocSelectedPath();
  let selectedPath = initialPath ? [...initialPath] : null;

  const resetDocScroll = () => {
    // When the doc tree/meta panels are being rebuilt due to an edit on the same variable,
    // init.ts will restore scroll positions. Avoid clobbering that here.
    try {
      if ((renderState as any).pendingDocScrollRestore) return;
    } catch {}
    try {
      document.getElementById('docMetaTop')?.scrollTo({ top: 0, behavior: 'auto' });
      document.getElementById('docMetaBottomRight')?.scrollTo({ top: 0, behavior: 'auto' });
      document.getElementById('docMetaDesc')?.scrollTo({ top: 0, behavior: 'auto' });
    } catch {}
  };

  const selectItem = (li: HTMLLIElement, name: string, path: number[]) => {
    if (selectedItem) selectedItem.classList.remove('is-selected');
    selectedItem = li;
    selectedItem.classList.add('is-selected');
    selectedName = name;
    selectedPath = [...path];
    setDocSelectedElementName(name);
    setDocSelectedPath(selectedPath);
    updateDocAddButtons();
    renderDocMeta(name);
    resetDocScroll();
  };

  const renderNode = (node: DT.DocTreeNode, path: number[]): HTMLLIElement => {
    const hasChildren = Array.isArray(node.children) && node.children.length > 0;
    const li = document.createElement('li');
    li.className = 'tree__item';
    // Stable identity for incremental label updates without full rerenders.
    // Path is the index path within the local <var> subtree (root var has empty path).
    li.dataset.docPath = path.join('.');
    if (hasChildren) li.setAttribute('aria-expanded', 'true');

    const row = document.createElement('div');
    row.className = 'tree__row';
    const disclosure = document.createElement('span');
    disclosure.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
    const text = document.createElement('span');
    text.className = 'tree__label';
    const textInner = document.createElement('span');
    textInner.className = 'tree__label-text';
    textInner.textContent = formatDocTreeNodeLabel(node, formatElementLabel);
    text.appendChild(textInner);
    if (isRepeatable(normalizeName(node.name))) {
      text.dataset.repeatable = 'true';
    }
    row.appendChild(disclosure);
    row.appendChild(text);
    row.addEventListener('click', () => selectItem(li, node.name, path));
    li.appendChild(row);

    if (hasChildren) {
      const group = document.createElement('ul');
      group.className = 'tree__group';
      node.children!.forEach((child, idx) => {
        group.appendChild(renderNode(child, path.concat(idx)));
      });
      li.appendChild(group);
      disclosure.addEventListener('click', (e) => {
        e.stopPropagation();
        const expanded = li.getAttribute('aria-expanded') !== 'true';
        li.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        group.style.display = expanded ? '' : 'none';
      });
    }
    // Auto-select node if it matches current docSelectedPath/docSelectedElementName
    if (
      selectedName
      && selectedPath
      && selectedPath.length === path.length
      && selectedPath.every((v, i) => v === path[i])
      && normalizeName(node.name).toLowerCase() === normalizeName(selectedName).toLowerCase()
      && !selectedItem
    ) {
      selectItem(li, node.name, path);
    }
    return li;
  };

  const rootNode = getCurrentDocTreeRoot();
  tree.appendChild(renderNode(rootNode, []));
  root.appendChild(tree);
};
