import type * as DT from './docTree.types';
import { renderState } from './state';
import { normalizeName } from './shared';
import { renderDocMeta } from './docMeta';

const createDefaultDocTree = (): DT.DocTreeNode => ({
  name: 'var',
  children: [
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
  ],
});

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
  loc.parent.children.splice(loc.index + 1, 0, { name: baseName });
};

export const isDocTabActive: DT.IsDocTabActive = () => {
  const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
  return !!(docAreaEl && docAreaEl.classList.contains('is-active'));
};

export const getDocLocationByPath: DT.GetDocLocationByPath = (root, path) => {
  if (!path) return null;
  let parent: DT.DocTreeNode = root;
  let node: DT.DocTreeNode = root;
  let index = -1;
  for (const p of path) {
    if (!parent.children || parent.children.length <= p) return null;
    index = p;
    node = parent.children[p];
    parent = node;
  }
  return { parent, node, index };
};

export const deleteFromDocTreeByPath: DT.DeleteFromDocTreeByPath = (root, path) => {
  if (!path || path.length === 0) return;
  const loc = getDocLocationByPath(root, path);
  if (!loc || !loc.parent.children) return;
  loc.parent.children.splice(loc.index, 1);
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
    if (hasChildren) li.setAttribute('aria-expanded', 'true');

    const row = document.createElement('div');
    row.className = 'tree__row';
    const disclosure = document.createElement('span');
    disclosure.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
    const text = document.createElement('span');
    text.className = 'tree__label';
    const textInner = document.createElement('span');
    textInner.className = 'tree__label-text';
    textInner.textContent = formatElementLabel(node.name);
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
