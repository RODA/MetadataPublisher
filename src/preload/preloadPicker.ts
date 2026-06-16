import { contextBridge } from 'electron';
import { invokeTypedMain, onMain, sendMain } from '../transport/electron/rendererIpc';
import { IpcEvent, IpcInvoke, IpcSend } from '../transport/ipcRoutes';
import i18n from '../i18n';
import * as utils from '../library/utils';

const I18N_BASE = __dirname;

const clampFontScale = (val: number): number => {
  const min = 0.7; const max = 1.4;
  const n = Number(val);
  if (!Number.isFinite(n)) return 1;
  return Math.min(max, Math.max(min, n));
};

const applyFontScale = (val: number) => {
  const n = clampFontScale(val);
  document.documentElement.style.setProperty('--font-scale', String(n));
};

const initFontScale = () => {
  invokeTypedMain(IpcInvoke.fontScaleGet).then((v) => applyFontScale(typeof v === 'number' ? v : 1)).catch(() => applyFontScale(1));
  onMain(IpcEvent.fontScaleChanged, (_e, v: unknown) => applyFontScale(typeof v === 'number' ? v : Number(v)));
};

type SearchOptions = {
  maxResults?: number;
  includeDeprecated?: boolean;
  regex?: boolean;
  title?: boolean;
  description?: boolean;
  attributes?: boolean;
  examples?: boolean;
};

type SearchResult = any; // keep loose typing for now; main returns ElementIndexEntry + score
const ddiApi = {
  searchElements: (query: string, opts?: SearchOptions): Promise<SearchResult[]> =>
    invokeTypedMain(IpcInvoke.ddiSearchElements, query, opts),
  getElement: (name: string) => invokeTypedMain(IpcInvoke.ddiGetElement, name),
  insertElement: (name: string, attributes?: string[], includeValue?: boolean, allowExisting?: boolean, explicitPath?: string[] | null) =>
    invokeTypedMain(IpcInvoke.ddiInsertElement, name, attributes, includeValue, allowExisting, explicitPath),
};


// UI logic lives here to rely on renderer directly
type PickerAttribute = { name: string; description?: string };
type PickerElement = {
  name: string;
  title?: string;
  description?: string;
  examples?: string[];
  attributes?: PickerAttribute[];
  recommended?: boolean;
  deprecated?: boolean;
  path?: string[];
  allPaths?: string[][];
  score?: number;
};

type InsertResponse = { ok: boolean; reason?: string };

const escapeHTML = (text: string): string =>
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

const resolveAllPaths = (entry: PickerElement | null, parentContext?: string[] | null): string[][] => {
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
        // Path is the full lineage to the element (including the element itself).
        // In "Add Child" mode, the context describes the selected parent. Depending on caller,
        // it may be a full prefix ("codeBook/stdyDscr") or only a suffix ("stdyDscr").
        const pn = p.map((s) => norm(s)).filter(Boolean);
        if (pn.length < ctx.length + 1) return false;
        // Prefix match.
        let ok = true;
        for (let i = 0; i < ctx.length; i += 1) {
          if (pn[i] !== ctx[i]) { ok = false; break; }
        }
        if (ok) return true;
        // Suffix match against the parent segment (excluding the leaf element).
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

const resolveDocTreePathForName = (elementName: string, rootNode: any, docRootName: string | null): string[] | null => {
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

let pickerRawElements: Record<string, any> | null = null;
const isRepeatableElement = (base: string): boolean => {
  const normBase = normalizeName(base);
  const e = pickerRawElements ? (pickerRawElements[normBase] || pickerRawElements[base] || undefined) : undefined;
  if (!e) return false;
  const v = (e.repeatable ?? e.isRepeatable ?? e.multiple ?? e.cardinality ?? e.occurs ?? e.maxOccurs) as any;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 1 && v !== 0;
  if (typeof v === 'string') {
    const s = v.toLowerCase();
    if (s === 'true' || s === 'multiple' || s === 'many' || s === 'unbounded') return true;
    const n = parseInt(s, 10); if (!Number.isNaN(n)) return n !== 1 && n !== 0;
  }
  return false;
};

const formatPathsForDisplay = (entry: PickerElement | null, selectedPath?: string[] | null, parentContext?: string[] | null): string => {
  if (!entry) return '';
  const allPaths = resolveAllPaths(entry, parentContext);
  if (!allPaths.length) return entry.name ?? '';
  if (allPaths.length === 1) return allPaths[0].join(' > ');
  // Multiple possible lineages:
  // - if a specific lineage is selected, show that one
  // - otherwise, instruct user to pick from the tree
  if (selectedPath && selectedPath.length) {
    return selectedPath.join(' > ');
  }
  return i18n.t('picker.multipleLineagesHint', undefined, I18N_BASE);
};

  const normalizeAttr = (name: string): string =>
    name.replace(/^xml:/i, 'xml').replace(/[^a-z0-9]+/gi, '').toLowerCase();

  const normalizeName = (name: string): string => {
    const noNs = name.includes(':') ? (name.split(':').pop() || name) : name;
    return noNs.replace(/\.\d+$/u, '');
  };

  const normalizeAttrName = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
  };

  const localizedCodebookTitle = (elementName: string, fallback?: string): string => {
    const normalized = normalizeName(elementName);
    const key = `codebook.${normalized}`;
    try {
      const localized = i18n.t(key, undefined, I18N_BASE);
      if (localized && localized !== key) return localized;
    } catch {}
    return fallback || elementName;
  };

const loadEntriesByNames = async (names: string[]): Promise<PickerElement[]> => {
  const out: PickerElement[] = [];
  for (const n of names) {
    try {
      const el = await ddiApi.getElement(n);
      if (el) out.push(el as PickerElement);
    } catch {}
  }
  return out;
};

const prettyXml = (raw: string): string => {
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

// Initialize i18n
try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch {}

window.addEventListener('DOMContentLoaded', () => {
  try { i18n.translateDocument(document, I18N_BASE); } catch {}
  initFontScale();
  const api = ddiApi;

  const searchInput = document.getElementById('searchInput') as HTMLInputElement | null;
  const resultsEl = document.getElementById('results') as HTMLDivElement | null;
  const detailEl = document.getElementById('detail') as HTMLDivElement | null;
  const detailEmptyEl = document.getElementById('detailEmpty') as HTMLDivElement | null;
  const insertBtn = document.getElementById('insertButton') as HTMLButtonElement | null;
  const pickerRoot = document.querySelector('.picker') as HTMLElement | null;
  const recommendedMount = document.getElementById('recommendedFirstMount');
  const scopeTitleMount = document.getElementById('scopeTitleMount');
  const scopeDescriptionMount = document.getElementById('scopeDescriptionMount');
  const scopeAttributesMount = document.getElementById('scopeAttributesMount');
  const scopeExamplesMount = document.getElementById('scopeExamplesMount');

  const recommendedChecked = { value: true };
  const scopeChecked = {
    title: true,
    description: true,
    attributes: true,
    examples: true,
  };

  const recommendedVisual = recommendedMount ? utils.makeCheckbox(recommendedChecked.value) : null;
  if (recommendedVisual && recommendedMount && recommendedMount.parentElement) {
    recommendedVisual.id = 'recommendedFirst';
    recommendedVisual.style.setProperty('background', 'var(--active-color)');
    recommendedMount.replaceWith(recommendedVisual);
  }

  const scopeMountsReady = scopeTitleMount && scopeDescriptionMount && scopeAttributesMount && scopeExamplesMount;

  if (!api || !searchInput || !resultsEl || !detailEl || !detailEmptyEl || !recommendedVisual || !insertBtn || !scopeMountsReady) {
    console.error('Picker bootstrap failed: missing API or DOM');
    return;
  }

  let lastQuery = '';
  let debounceTimer: number | undefined;
  let selectedAttributes = new Set<string>();
  let selectedAttributesNorm = new Set<string>();
  let selectedElement: PickerElement | null = null;
  let includeContent = false;
  let childMode = false;
  let attrMode = false;
  let allowExisting = false;
  let allowedNames: Set<string> | null = null;
  let allElements: PickerElement[] | null = null;
  let ddiTreeRoot: any | null = null;
  let selectedTreeItem: HTMLElement | null = null;
  let docRootName: string | null = null;
  let docListOnly = false;
  let docListEntries: PickerElement[] | null = null;
  let docInsertMode: string | null = null;
  let docParentIdxPath: number[] | null = null;
  let treeLabelMode: 'name' | 'title' | 'both' = 'both';
  let contentToggleEl: HTMLElement | null = null;
  let attrOrder: string[] = [];
  let globalAttributes: Record<string, any> | null = null;
  let selectedTreePath: string[] | null = null;
  let monolang = false;
  let childParentPath: string[] | null = null;

  const shouldDefaultDocContent = (entry: PickerElement | null): boolean => {
    if (!entry || !entry.name) return false;
    const pickerHost = document.querySelector('.picker') as HTMLElement | null;
    const inDocMode = !!pickerHost && pickerHost.classList.contains('picker--doc-mode');
    if (!inDocMode) return false;
    if (normalizeName(String(docRootName || '')).toLowerCase() !== 'var') return false;
    const n = normalizeName(String(entry.name || ''));
    // Pre-prepared variable documentation leaves that are expected to carry user text.
    return (
      n === 'preQTxt' ||
      n === 'qstnLit' ||
      n === 'postQTxt' ||
      n === 'ivuInstr' ||
      n === 'txt' ||
      n === 'concept'
    );
  };

  const syncRecommendedVisual = () => {
    if (recommendedChecked.value) {
      recommendedVisual.setAttribute('aria-checked', 'true');
      recommendedVisual.style.setProperty('background', 'var(--active-color)');
      recommendedVisual.setAttribute('data-fill', 'true');
    } else {
      recommendedVisual.setAttribute('aria-checked', 'false');
      recommendedVisual.style.setProperty('background', '#fff');
      recommendedVisual.setAttribute('data-fill', 'false');
    }
  };

  const scopeLabelEls: Record<keyof typeof scopeChecked, HTMLElement | null> = {
    title: document.getElementById('scopeTitleLabel'),
    description: document.getElementById('scopeDescriptionLabel'),
    attributes: document.getElementById('scopeAttributesLabel'),
    examples: document.getElementById('scopeExamplesLabel'),
  };
  const scopeVisuals: Partial<Record<keyof typeof scopeChecked, HTMLElement>> = {};

  const syncScopeVisual = (key: keyof typeof scopeChecked, el: HTMLElement) => {
    const on = scopeChecked[key];
    el.setAttribute('aria-checked', on ? 'true' : 'false');
    if (on) {
      el.style.setProperty('background', 'var(--active-color)');
      el.setAttribute('data-fill', 'true');
    } else {
      el.style.setProperty('background', '#fff');
      el.setAttribute('data-fill', 'false');
    }
  };

  const toggleScope = (key: keyof typeof scopeChecked) => {
    scopeChecked[key] = !scopeChecked[key];
    const el = document.getElementById(`scope-${key}`) as HTMLElement | null;
    if (el) syncScopeVisual(key, el);
    if (!childMode) doSearch();
  };

  const installScopeCheckbox = (key: keyof typeof scopeChecked, mount: HTMLElement | null) => {
    if (!mount) return;
    const cb = utils.makeCheckbox(scopeChecked[key]);
    cb.id = `scope-${key}`;
    cb.addEventListener('click', () => toggleScope(key));
    cb.addEventListener('keydown', (ev) => {
      if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); toggleScope(key); }
    });
    if (mount.parentElement) mount.replaceWith(cb);
    const label = scopeLabelEls[key];
    if (label) label.addEventListener('click', () => toggleScope(key));
    scopeVisuals[key] = cb;
    syncScopeVisual(key, cb);
  };

  installScopeCheckbox('title', scopeTitleMount);
  installScopeCheckbox('description', scopeDescriptionMount);
  installScopeCheckbox('attributes', scopeAttributesMount);
  installScopeCheckbox('examples', scopeExamplesMount);

  const showToast = (text: string) => {
    const toast = document.createElement('div');
    toast.className = 'picker__toast';
    toast.textContent = text;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => toast.remove(), 300);
    }, 1800);
  };

  // After initial wiring, focus search box shortly after window becomes active
  try {
    setTimeout(() => {
      try {
        searchInput.focus();
        searchInput.select();
      } catch {}
    }, 250);
  } catch {}

  // Fetch global attribute specs once picker loads
  invokeTypedMain(IpcInvoke.ddiGlobalAttributes).then((globals) => {
    if (globals && typeof globals === 'object') {
      globalAttributes = globals as Record<string, any>;
    }
  }).catch(() => { /* noop */ });

  // Fetch raw DDI elements to evaluate repeatable flags for badges
  invokeTypedMain(IpcInvoke.ddiElements).then((elements) => {
    if (elements && typeof elements === 'object') {
      pickerRawElements = elements as Record<string, any>;
    }
  }).catch(() => { /* noop */ });

  // Fetch tree label mode (names/titles/both) so picker tree matches main app setting
  invokeTypedMain(IpcInvoke.getTreeLabelMode).then((mode) => {
    const m = String(mode);
    if (m === 'name' || m === 'title' || m === 'both') {
      treeLabelMode = m;
    }
  }).catch(() => { /* noop */ });

  // Fetch full DDI tree once picker loads so we can show an initial tree
  invokeTypedMain(IpcInvoke.ddiTree).then((tree) => {
    try {
      if (tree && typeof tree === 'object') {
        ddiTreeRoot = tree;
        const flat: PickerElement[] = [];
        const visit = (node: any) => {
          if (!node || typeof node !== 'object') return;
          const name = typeof node.name === 'string' ? node.name : '';
          if (name) {
            const rawTitle = (node.meta && typeof node.meta === 'object')
              ? ((node.meta as any).title ?? (node.meta as any).Title)
              : undefined;
            const title = typeof rawTitle === 'string' ? rawTitle : undefined;
            flat.push({
              name,
              title,
              description: undefined,
              examples: undefined,
              attributes: undefined,
            });
          }
          const kids = Array.isArray(node.children) ? node.children : [];
          kids.forEach(visit);
        };
        visit(tree);
        allElements = flat;
        if (!lastQuery && !attrMode) {
          // Default view: render the tree, not the flat list
          renderTreeView();
        }
      }
    } catch {}
  }).catch(() => { /* noop */ });

  // Fetch monolingual flag once picker loads
  invokeTypedMain(IpcInvoke.monolangGet).then((flag) => {
    monolang = flag === true;
  }).catch(() => { /* noop */ });

  // React to monolang changes while picker is open
  onMain(IpcEvent.monolangChanged, (_e, flag: unknown) => {
    monolang = flag === true;
  });

  const updateSelectedPathDisplay = () => {
    if (!selectedElement) return;
    const context = childMode ? childParentPath : null;
    const pathText = computeDisplayPath(selectedElement, selectedTreePath, context);
    const headerPathEl = detailEl.querySelector('.picker__detail-path') as HTMLElement | null;
    if (headerPathEl) headerPathEl.textContent = pathText;
    if (selectedRow) {
      const rowPathEl = selectedRow.querySelector('.picker__row-path') as HTMLElement | null;
      if (rowPathEl) rowPathEl.textContent = pathText;
    }
  };

  const computeDisplayPath = (entry: PickerElement | null, path: string[] | null, context: string[] | null): string => {
    const pickerRoot = document.querySelector('.picker') as HTMLElement | null;
    const inDocContext = !!pickerRoot && pickerRoot.classList.contains('picker--doc-mode');
    if (inDocContext && entry && entry.name && docRootName) {
      // In documentation context, force var-rooted paths and avoid global codeBook prefixes.
      const norm = (n: string) => normalizeName(n).toLowerCase();
      const rootNorm = norm(docRootName);
      let effectivePath: string[] | null = path ? [...path] : null;
      if (!effectivePath || !effectivePath.length || norm(effectivePath[0]) !== rootNorm) {
        const fromDocTree = resolveDocTreePathForName(entry.name, ddiTreeRoot, docRootName);
        if (fromDocTree && fromDocTree.length) {
          effectivePath = fromDocTree;
        } else {
          effectivePath = [docRootName, entry.name];
        }
      }
      return effectivePath.join(' > ');
    }
    return formatPathsForDisplay(entry, path, context);
  };

  const renderDetail = (entry: PickerElement | null, explicitPath?: string[] | null) => {
    selectedElement = entry;
    if (!attrMode) {
      selectedAttributes = new Set<string>();
      selectedAttributesNorm = new Set<string>();
      includeContent = Boolean(entry && (entry as any).value !== undefined && (entry as any).value !== null);
      if (!includeContent && shouldDefaultDocContent(entry)) {
        includeContent = true;
      }
      attrOrder = entry?.attributes ? entry.attributes.map((a) => a.name).filter(Boolean) : [];
    }

    // Determine initial tree path selection:
    // - if an explicit path was provided (e.g. from the picker tree), use it
    // - else, in documentation mode prefer a var-based path resolved from the Documentation subtree
    // - else, if exactly one global DDI path exists, preselect it
    // - if multiple exist, require explicit user choice (keep null)
    const context = childMode ? childParentPath : null;
    const pickBestChildPath = (paths: string[][], ctx: string[] | null, leafName: string): string[] | null => {
      if (!Array.isArray(paths) || paths.length === 0) return null;
      const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
      const leaf = norm(leafName);
      const ctxRaw = (Array.isArray(ctx) ? ctx : []).map((s) => norm(s)).filter(Boolean);
      const ctxNorm = (ctxRaw[0] === 'root') ? ctxRaw.slice(1) : ctxRaw;

      let best: string[] | null = null;
      let bestScore = Number.POSITIVE_INFINITY;

      for (const p of paths) {
        if (!Array.isArray(p) || p.length === 0) continue;
        const pn = p.map((s) => norm(s)).filter(Boolean);
        if (!pn.length) continue;
        if (leaf && pn[pn.length - 1] !== leaf) continue;
        const parentSegs = pn.slice(0, -1);
        if (ctxNorm.length) {
          if (parentSegs.length < ctxNorm.length) continue;
          const start = parentSegs.length - ctxNorm.length;
          let ok = true;
          for (let i = 0; i < ctxNorm.length; i += 1) {
            if (parentSegs[start + i] !== ctxNorm[i]) { ok = false; break; }
          }
          if (!ok) continue;
        }
        const score = parentSegs.length; // prefer the closest (shortest) parent lineage
        if (score < bestScore) {
          bestScore = score;
          best = p;
        }
      }
      return best ?? paths[0] ?? null;
    };
    const pickerRoot = document.querySelector('.picker') as HTMLElement | null;
    const inDocContext = !!pickerRoot && pickerRoot.classList.contains('picker--doc-mode');
    if (explicitPath && explicitPath.length) {
      selectedTreePath = [...explicitPath];
    } else if (inDocContext && entry && entry.name) {
      const docPath = resolveDocTreePathForName(entry.name, ddiTreeRoot, docRootName);
      if (docPath && docPath.length) {
        selectedTreePath = docPath;
      } else {
        const allPaths = resolveAllPaths(entry, context);
        if (allPaths.length === 1) {
          selectedTreePath = allPaths[0];
        } else if (childMode && context && context.length && allPaths.length > 1) {
          // "Add Child": parent is authoritative; pick the best matching lineage automatically.
          selectedTreePath = pickBestChildPath(allPaths, context, entry.name);
        } else {
          selectedTreePath = null;
        }
      }
    } else {
      const allPaths = resolveAllPaths(entry, context);
      if (allPaths.length === 1) {
        selectedTreePath = allPaths[0];
      } else if (childMode && context && context.length && allPaths.length > 1 && entry && entry.name) {
        // "Add Child": parent is authoritative; pick the best matching lineage automatically.
        selectedTreePath = pickBestChildPath(allPaths, context, entry.name);
      } else {
        selectedTreePath = null;
      }
    }

    contentToggleEl = null;
    // try { console.log('[Picker] renderDetail includeContent init', includeContent, 'entry.value', (entry as any)?.value); } catch {}
    if (!entry) {
      detailEl.innerHTML = '';
      detailEmptyEl.classList.remove('hidden');
      insertBtn.disabled = true;
      return;
    }
    // In documentation mode, prevent inserting the root element itself (e.g. "var" into "var")
    let blockInsert = false;
    if (childMode && docRootName && entry.name) {
      const normEntry = normalizeName(entry.name);
      const normRoot = normalizeName(docRootName);
      const isRootElement = normEntry.toLowerCase() === normRoot.toLowerCase();
      const isRootPath = selectedTreePath && selectedTreePath.length === 1;
      if (isRootElement && isRootPath) blockInsert = true;
    }
    insertBtn.disabled = blockInsert || !(selectedTreePath && selectedTreePath.length);
    detailEmptyEl.classList.add('hidden');
    const noAttrsText = i18n.t('picker.noAttributes', undefined, I18N_BASE);
    const isRootCodeBook = typeof entry.name === 'string'
      && normalizeName(entry.name).toLowerCase() === 'codebook';
    const perElementAttrs = (entry.attributes || []) as PickerAttribute[];
    let globalSpecs = (!globalAttributes || isRootCodeBook)
      ? [] as PickerAttribute[]
      : Object.entries(globalAttributes as Record<string, any>).map(([k, v]) => {
          let desc = '';
          if (v && typeof v === 'object' && 'description' in (v as any)) {
            const raw = (v as any).description;
            if (Array.isArray(raw)) {
              desc = raw.map((d: unknown) => (typeof d === 'string' ? d : String(d))).join(' ');
            } else if (typeof raw === 'string') {
              desc = raw;
            }
          }
          return { name: k, description: desc } as PickerAttribute;
        });

    if (globalSpecs.length && perElementAttrs.length) {
      const perElementNames = new Set(
        perElementAttrs.map((a) => normalizeAttrName(a.name)),
      );
      globalSpecs = globalSpecs.filter(
        (g) => !perElementNames.has(normalizeAttrName(g.name)),
      );
    }

    // In monolingual mode, suppress global xml:lang everywhere (root uses element-level attribute)
    if (monolang) {
      globalSpecs = globalSpecs.filter(
        (g) => normalizeAttrName(g.name) !== normalizeAttrName('xml:lang'),
      );
    }

    const renderAttrGroupHtml = (attrs: PickerAttribute[], heading: string): string => {
      if (!attrs.length) return '';
      const body = attrs.map((a) =>
        `<label class="picker__attr">
          <span class="picker__attr-check" data-attr="${escapeHTML(a.name)}"></span>
          <span class="picker__attr-name">${escapeHTML(a.name)}</span><br>
          <span class="picker__attr-desc">${escapeHTML(a.description || '')}</span>
        </label>`
      ).join('');
      return `
        <div class="picker__section-title">${escapeHTML(heading)}</div>
        <div class="picker__body">${body}</div>
      `;
    };

    const attrsElementHeading = i18n.t('page.metadata.elementAttributes', undefined, I18N_BASE);
    const attrsGlobalHeading = i18n.t('page.metadata.globalAttributes', undefined, I18N_BASE);

    let attrsHtml = '';
    attrsHtml += renderAttrGroupHtml(perElementAttrs, attrsElementHeading);
    if (!isRootCodeBook) {
      attrsHtml += renderAttrGroupHtml(globalSpecs, attrsGlobalHeading);
    }
    if (!attrsHtml.trim()) {
      attrsHtml = `<div class="picker__muted">${escapeHTML(noAttrsText)}</div>`;
    }

    const noExamplesText = i18n.t('picker.noExamples', undefined, I18N_BASE);
    const examples = (entry.examples || []).map((ex) => {
      const formatted = prettyXml(ex);
      return `<pre class="picker__example">${escapeHTML(formatted)}</pre>`;
    }).join('') || `<div class="picker__muted">${escapeHTML(noExamplesText)}</div>`;

    // Reuse scope labels for section headings to avoid duplicate translations
    const displayTitle = localizedCodebookTitle(entry.name, entry.title || '');
    const descTitle = i18n.t('picker.scope.description', undefined, I18N_BASE);
    const attrsTitle = i18n.t('picker.scope.attributes', undefined, I18N_BASE);
    const examplesTitle = i18n.t('picker.scope.examples', undefined, I18N_BASE);
    const tabDetailsTitle = i18n.t('picker.tab.details', undefined, I18N_BASE);
    const tabTreeTitle = i18n.t('picker.tab.tree', undefined, I18N_BASE);
    const noDescText = i18n.t('picker.noDescription', undefined, I18N_BASE);

    const displayPath = computeDisplayPath(entry, selectedTreePath, context);

    detailEl.innerHTML = `
      <div class="picker__detail-header">
        <div>
          <div class="picker__detail-name">${escapeHTML(entry.name)}</div>
          <div class="picker__detail-title">${escapeHTML(displayTitle)}</div>
          <div class="picker__detail-path">${escapeHTML(displayPath)}</div>
        </div>
        <div class="picker__badges">
          ${entry.recommended ? '<span class="picker__badge picker__badge--ok">Recommended</span>' : ''}
          ${entry.deprecated ? '<span class="picker__badge picker__badge--warn">Deprecated</span>' : ''}
        </div>
      </div>
      <div class="picker__tabs">
        <button class="picker__tab picker__tab--active" data-tab="details" type="button">${escapeHTML(tabDetailsTitle)}</button>
        <button class="picker__tab" data-tab="tree" type="button">${escapeHTML(tabTreeTitle)}</button>
      </div>
      <div class="picker__tab-panel picker__tab-panel--details">
        <div class="picker__section">
          <label class="picker__checkbox">
            <span id="contentToggle" class="picker__attr-check"></span>
            <span class="picker__checkbox-label">${escapeHTML(i18n.t('picker.contentToggleLabel', undefined, I18N_BASE))}</span>
          </label>
        </div>
        <div class="picker__section">
          <div class="picker__section-title">${escapeHTML(descTitle)}</div>
          <div class="picker__body">${escapeHTML(entry.description || noDescText)}</div>
        </div>
        <div class="picker__section">
          ${attrsHtml}
        </div>
        <div class="picker__section">
          <div class="picker__section-title">${escapeHTML(examplesTitle)}</div>
          <div class="picker__body">${examples}</div>
        </div>
      </div>
      <div class="picker__tab-panel picker__tab-panel--tree hidden">
        <div id="pickerTreePaths"></div>
      </div>
    `;

    // Wire tab switching
    const tabs = detailEl.querySelectorAll<HTMLButtonElement>('.picker__tab');
    const detailsPanel = detailEl.querySelector<HTMLElement>('.picker__tab-panel--details');
    const treePanel = detailEl.querySelector<HTMLElement>('.picker__tab-panel--tree');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const tabId = tab.getAttribute('data-tab');
        tabs.forEach((t) => t.classList.remove('picker__tab--active'));
        tab.classList.add('picker__tab--active');
        if (tabId === 'tree') {
          detailsPanel?.classList.add('hidden');
          treePanel?.classList.remove('hidden');
        } else {
          treePanel?.classList.add('hidden');
          detailsPanel?.classList.remove('hidden');
        }
      });
    });

    // Build tree panel from all known paths
    const treePaths = resolveAllPaths(entry, context);
    const treeContainer = detailEl.querySelector<HTMLDivElement>('#pickerTreePaths');
    if (treeContainer) {
      treeContainer.innerHTML = '';
      if (!treePaths.length) {
        treeContainer.textContent = i18n.t('picker.noTreeInfo', undefined, I18N_BASE);
      } else {
        type PathNode = { name: string; children: Map<string, PathNode>; fullPath?: string[] };
        const root: PathNode = { name: '(root)', children: new Map() };
        const pathMap = new Map<string, string[]>();

        const makeId = (path: string[]) => path.join(' / ');

        treePaths.forEach((p) => {
          let node = root;
          p.forEach((seg, idx) => {
            let child = node.children.get(seg);
            if (!child) {
              child = { name: seg, children: new Map() };
              node.children.set(seg, child);
            }
            node = child;
            if (idx === p.length - 1) {
              node.fullPath = p;
              pathMap.set(makeId(p), p);
            }
          });
        });

        const renderNode = (node: PathNode, parentEl: HTMLElement, isRoot = false) => {
          const ul = document.createElement('ul');
          ul.className = isRoot ? 'tree' : 'tree__group';
          node.children.forEach((child) => {
            const li = document.createElement('li');
            li.className = 'tree__item';

            const row = document.createElement('div');
            row.className = 'tree__row';

            const disclosure = document.createElement('span');
            disclosure.className = 'tree__disclosure';
            const hasChildren = child.children.size > 0;
            if (!hasChildren) {
              disclosure.classList.add('is-leaf');
            } else {
              li.setAttribute('aria-expanded', 'true');
              disclosure.addEventListener('click', () => {
                const expanded = li.getAttribute('aria-expanded') !== 'true';
                li.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                const group = li.querySelector<HTMLElement>('.tree__group');
                if (group) group.style.display = expanded ? '' : 'none';
              });
            }
            row.appendChild(disclosure);

            const label = document.createElement('span');
            label.className = 'tree__label';
            label.textContent = child.name;
            if (child.fullPath && selectedTreePath && child.fullPath.join(' / ') === selectedTreePath.join(' / ')) {
              li.classList.add('is-selected');
            }
            if (child.fullPath) {
              const id = makeId(child.fullPath);
              label.dataset.pathId = id;
              label.addEventListener('click', () => {
                selectedTreePath = pathMap.get(id) || null;
                // update selection highlight
                treeContainer.querySelectorAll('.tree__item.is-selected').forEach((n) => n.classList.remove('is-selected'));
                li.classList.add('is-selected');
                if (insertBtn) {
                  insertBtn.disabled = !(selectedTreePath && selectedTreePath.length);
                }
                updateSelectedPathDisplay();
              });
            }
            row.appendChild(label);

            li.appendChild(row);

            if (hasChildren) {
              renderNode(child, li);
            }
            ul.appendChild(li);
          });
          parentEl.appendChild(ul);
        };

        renderNode(root, treeContainer, true);
      }
    }

    detailEl.querySelectorAll<HTMLElement>('.picker__attr-check[data-attr]').forEach((placeholder) => {
      const attr = placeholder.getAttribute('data-attr') || '';
      const cb = utils.makeCheckbox(false);
      cb.classList.add('picker__attr-check');
      cb.setAttribute('data-attr', attr);
      const attrNorm = normalizeAttr(attr);
      const prechecked = selectedAttributes.has(attr) || selectedAttributesNorm.has(attrNorm);
      cb.setAttribute('aria-checked', prechecked ? 'true' : 'false');
      const sync = () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        if (!attr) return;
        if (isChecked) selectedAttributes.add(attr);
        else selectedAttributes.delete(attr);
        if (isChecked) selectedAttributesNorm.add(attrNorm);
        else selectedAttributesNorm.delete(attrNorm);
      };
      cb.addEventListener('click', () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
        sync();
      });
      cb.addEventListener('keydown', (ev) => {
        if (ev.key === ' ' || ev.key === 'Enter') {
          ev.preventDefault();
          const isChecked = cb.getAttribute('aria-checked') === 'true';
          cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
          sync();
        }
      });
      placeholder.replaceWith(cb);
    });
    const contentTogglePlaceholder = detailEl.querySelector('#contentToggle') as HTMLElement | null;
    if (contentTogglePlaceholder) {
      // try { console.log('[Picker] content toggle placeholder found'); } catch {}
      const cb = utils.makeCheckbox(includeContent);
      cb.id = 'contentToggle';
      cb.setAttribute('aria-checked', includeContent ? 'true' : 'false');
      cb.classList.add('picker__content-toggle');
      cb.classList.add('picker__attr-check');
      const sync = () => {
        includeContent = cb.getAttribute('aria-checked') === 'true';
        // try { console.log('[Picker] content toggle sync ->', includeContent); } catch {}
      };
      cb.addEventListener('click', () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
        sync();
      });
      cb.addEventListener('keydown', (ev) => {
        if (ev.key === ' ' || ev.key === 'Enter') {
          ev.preventDefault();
          const isChecked = cb.getAttribute('aria-checked') === 'true';
          cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
          sync();
        }
      });
      contentTogglePlaceholder.replaceWith(cb);
      contentToggleEl = cb;
      const label = cb.parentElement?.querySelector('.picker__checkbox-label');
      if (label) {
        label.addEventListener('click', (e) => {
          e.preventDefault();
          cb.click();
        });
      }
    } else {
      // try { console.warn('[Picker] contentToggle placeholder not found'); } catch {}
    }

    // Ensure path display reflects any default/selected tree path
    updateSelectedPathDisplay();
  };

  let selectedRow: HTMLElement | null = null;

  const setSelectedRow = (row: HTMLElement | null, item: PickerElement | null) => {
    if (selectedRow) {
      selectedRow.classList.remove('is-selected');
      selectedRow.removeAttribute('aria-selected');
    }
    selectedRow = row;
    if (selectedRow) {
      selectedRow.classList.add('is-selected');
      selectedRow.setAttribute('aria-selected', 'true');
    }
    // When using the flat list (search results), clear any tree selection
    if (selectedTreeItem) {
      selectedTreeItem.classList.remove('is-selected');
      selectedTreeItem.removeAttribute('aria-selected');
      selectedTreeItem = null;
    }
    renderDetail(item, null);
  };

  const renderTreeView = () => {
    resultsEl.innerHTML = '';
    if (!ddiTreeRoot) {
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.noResults"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch {}
      selectedTreeItem = null;
      renderDetail(null);
      return;
    }

    const rootUl = document.createElement('ul');
    rootUl.className = 'tree';
    rootUl.setAttribute('role', 'tree');

    const findNodeByName = (node: any, targetName: string): any | null => {
      if (!node || typeof node !== 'object') return null;
      const nm = typeof node.name === 'string' ? normalizeName(node.name) : '';
      if (nm && normalizeName(targetName) === nm) return node;
      const kids = Array.isArray(node.children) ? node.children : [];
      for (const kid of kids) {
        const found = findNodeByName(kid, targetName);
        if (found) return found;
      }
      return null;
    };

    const baseRoot = ddiTreeRoot;
    let treeRootForRender: any = baseRoot;
    if (childMode && docRootName && baseRoot) {
      const found = findNodeByName(baseRoot, docRootName);
      if (found) treeRootForRender = found;
    }

    const shouldFilterTree = !!(childMode && docRootName && allowedNames && allowedNames.size);

    const isNameAllowed = (name: string): boolean => {
      if (!shouldFilterTree || !allowedNames || !allowedNames.size) return true;
      const normName = normalizeName(name);
      for (const candidate of allowedNames) {
        if (normalizeName(candidate) === normName) return true;
      }
      return false;
    };

    const hasAllowedInSubtree = (node: any): boolean => {
      if (!shouldFilterTree || !allowedNames || !allowedNames.size) return true;
      if (!node || typeof node !== 'object') return false;
      const nm = typeof node.name === 'string' ? node.name : '';
      if (nm && isNameAllowed(nm)) return true;
      const kids = Array.isArray(node.children) ? node.children : [];
      for (const kid of kids) {
        if (hasAllowedInSubtree(kid)) return true;
      }
      return false;
    };

    const buildNode = (node: any, pathSoFar: string[]): HTMLLIElement | null => {
      if (!node || typeof node !== 'object') return null;
      const name = typeof node.name === 'string' ? node.name : '';
      if (!name) return null;
      if (!hasAllowedInSubtree(node)) return null;
      const currentPath = [...pathSoFar, name];
      const children = Array.isArray(node.children) ? node.children : [];
      const childLis: HTMLLIElement[] = [];
      children.forEach((childNode: any) => {
        const childLi = buildNode(childNode, currentPath);
        if (childLi) childLis.push(childLi);
      });
      const hasChildren = childLis.length > 0;

      const li = document.createElement('li');
      li.className = 'tree__item';
      li.setAttribute('role', 'treeitem');
      if (hasChildren) li.setAttribute('aria-expanded', 'false');

      const row = document.createElement('div');
      row.className = 'tree__row';
      const disc = document.createElement('span');
      disc.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
      const label = document.createElement('span');
      label.className = 'tree__label';
      const labelText = document.createElement('span');
      labelText.className = 'tree__label-text';
      // Picker tree: follow global label mode (names / titles / both)
      const title = localizedCodebookTitle(name, undefined);
      const repeatableFlag = isRepeatableElement(normalizeName(name));
      if (treeLabelMode === 'name') {
        labelText.textContent = name;
      } else if (treeLabelMode === 'title') {
        labelText.textContent = title || name;
      } else {
        labelText.textContent = title ? `${name}: ${title}` : name;
      }
      label.appendChild(labelText);
      if (repeatableFlag) label.dataset.repeatable = 'true';

      row.appendChild(disc);
      row.appendChild(label);
      li.appendChild(row);

      let group: HTMLUListElement | null = null;
      if (hasChildren) {
        group = document.createElement('ul');
        group.className = 'tree__group';
        group.setAttribute('role', 'group');
        // Fully expanded by default, except for "notes" and "txt" branches
        const norm = normalizeName(name).toLowerCase();
        const collapseByDefault = norm === 'notes' || norm === 'txt' || norm === 'key';
        li.setAttribute('aria-expanded', collapseByDefault ? 'false' : 'true');
        group.style.display = collapseByDefault ? 'none' : 'block';
        childLis.forEach((childLi) => {
          group!.appendChild(childLi);
        });
        li.appendChild(group);
      }

      disc.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!hasChildren || !group) return;
        const expanded = li.getAttribute('aria-expanded') === 'true';
        li.setAttribute('aria-expanded', expanded ? 'false' : 'true');
        group.style.display = expanded ? 'none' : 'block';
      });

      label.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        // In documentation child mode with a restricted allowed set,
        // prevent selecting nodes that are not valid targets.
        if (shouldFilterTree && allowedNames && allowedNames.size && !isNameAllowed(name)) {
          return;
        }
        if (selectedTreeItem) {
          selectedTreeItem.classList.remove('is-selected');
          selectedTreeItem.removeAttribute('aria-selected');
        }
        selectedTreeItem = li;
        li.classList.add('is-selected');
        li.setAttribute('aria-selected', 'true');

        let entry: PickerElement | null = null;
        try { entry = await api.getElement(name) as PickerElement; } catch { entry = null; }
        if (!entry) entry = { name };
        // Clear any flat-list selection when using the tree
        if (selectedRow) {
          selectedRow.classList.remove('is-selected');
          selectedRow.removeAttribute('aria-selected');
          selectedRow = null;
        }
        renderDetail(entry, currentPath);
      });

      return li;
    };

    // When in documentation mode with a docRootName (e.g. "var"),
    // render that element itself as the root node; otherwise, render
    // the children of the global root to skip any synthetic wrapper.
    if (childMode && docRootName) {
      const li = buildNode(treeRootForRender, []);
      if (li) rootUl.appendChild(li);
    } else {
      const rootChildren: any[] = Array.isArray((treeRootForRender as any)?.children)
        ? (treeRootForRender as any).children as any[]
        : [];
      rootChildren.forEach((childNode) => {
        const li = buildNode(childNode, []);
        if (li) rootUl.appendChild(li);
      });
    }

    resultsEl.appendChild(rootUl);
    // Reset detail when showing tree initially
    if (!selectedTreeItem) renderDetail(null, null);
  };

  const renderResults = (list: PickerElement[]) => {
    resultsEl.innerHTML = '';
    if (!list || list.length === 0) {
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.noResults"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch {}
      selectedRow = null;
      renderDetail(null);
      return;
    }

    const withIndex = list.map((item, idx) => ({ item, idx }));
    const ordered = recommendedChecked.value
      ? withIndex.sort((a, b) => {
          const rec = Number(Boolean(b.item.recommended)) - Number(Boolean(a.item.recommended));
          if (rec !== 0) return rec;
          const scoreDiff = (b.item.score ?? 0) - (a.item.score ?? 0);
          if (scoreDiff !== 0) return scoreDiff;
          return a.idx - b.idx;
        }).map((x) => x.item)
      : list;

    const frag = document.createDocumentFragment();
    ordered.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'picker__row';
      const rowTitle = localizedCodebookTitle(item.name, item.title || '');
      row.innerHTML = `
        <div class="picker__row-main">
          <div class="picker__row-name">${escapeHTML(item.name)}</div>
          <div class="picker__row-title">${escapeHTML(rowTitle)}</div>
          <div class="picker__row-path">${escapeHTML(formatPathsForDisplay(item, null, childMode ? childParentPath : null))}</div>
        </div>
        <div class="picker__row-meta">
          ${item.recommended ? '<span class="picker__badge picker__badge--ok">Recommended</span>' : ''}
          ${item.deprecated ? '<span class="picker__badge picker__badge--warn">Deprecated</span>' : ''}
        </div>
      `;
      row.addEventListener('click', () => setSelectedRow(row, item));
      frag.appendChild(row);
    });
    resultsEl.appendChild(frag);
    setSelectedRow(resultsEl.firstElementChild as HTMLElement | null, ordered[0] ?? null);
  };

  const doSearch = async () => {
    const query = searchInput.value.trim();
    lastQuery = query;
    if (!query) {
      // No query:
      // - if we are in full/tree or doc-children mode (docRootName set), show the tree
      // - otherwise (plain children/attributes modes), clear results
      if (docListOnly && docListEntries && !attrMode) {
        renderResults(docListEntries);
        if (selectedElement) renderDetail(selectedElement);
      } else if ((!childMode || docRootName) && !attrMode) {
        renderTreeView();
      } else {
        resultsEl.innerHTML = '<div class="picker__empty"></div>';
        renderDetail(null);
      }
      return;
    }
    resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.searching"></div>';
    try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch {}
    try {
      const opts: SearchOptions = {
        includeDeprecated: false,
        maxResults: 50,
        regex: true,
        title: scopeChecked.title,
        description: scopeChecked.description,
        attributes: scopeChecked.attributes,
        examples: scopeChecked.examples,
      };
      const res = await api.searchElements(query, opts);
      if (query !== lastQuery) return; // stale
      const filtered = allowedNames && allowedNames.size
        ? (res as PickerElement[]).filter((item) => item && typeof item.name === 'string' && allowedNames!.has(item.name))
        : res;
      renderResults(filtered);
    } catch (err) {
      console.error(err);
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.searchFailed"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch {}
    }
  };

  const scheduleSearch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(doSearch, 200);
  };

  searchInput.addEventListener('input', scheduleSearch);
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      doSearch();
    }
  });

  const toggleRecommended = () => {
    recommendedChecked.value = !recommendedChecked.value;
    syncRecommendedVisual();
    doSearch();
  };
  recommendedVisual.addEventListener('click', () => toggleRecommended());
  recommendedVisual.addEventListener('keydown', (ev) => {
    if (ev.key === ' ' || ev.key === 'Enter') {
      ev.preventDefault();
      toggleRecommended();
    }
  });

  insertBtn.addEventListener('click', async () => {
    if (!selectedElement) return;
    try {
      const pickerRoot = document.querySelector('.picker') as HTMLElement | null;
      const isDocContext = !!pickerRoot && pickerRoot.classList.contains('picker--doc-mode');

      if (!contentToggleEl) contentToggleEl = document.getElementById('contentToggle');
      const aria = contentToggleEl?.getAttribute('aria-checked');
      includeContent = aria === 'true';
      // Collect selected attributes from state and the visible checkboxes (covers both element and global attrs)
      const domSelectedAttrs = Array.from(
        detailEl.querySelectorAll<HTMLElement>('.picker__attr-check[aria-checked="true"][data-attr]')
      )
        .map((el) => el.getAttribute('data-attr') || '')
        .filter(Boolean);
      const selectedAll = new Set<string>([...selectedAttributes, ...domSelectedAttrs]);

      let orderedAttrs = Array.from(selectedAll);
      if (attrOrder.length) {
        const selectedSet = new Set(selectedAll);
        const ordered = attrOrder.filter((a) => selectedSet.has(a));
        const orderedSet = new Set(ordered);
        const leftovers = orderedAttrs.filter((a) => !orderedSet.has(a));
        orderedAttrs = ordered.concat(leftovers);
      }
      try { console.log('[Picker] insert click includeContent', includeContent, 'aria', aria, 'ordered attrs', orderedAttrs, 'allowExisting', allowExisting); } catch {}

      if (isDocContext) {
        // Documentation mode: mutate per-variable documentation tree in main window, not the global codebook
        const payload = {
          name: selectedElement.name,
          path: selectedTreePath && selectedTreePath.length ? selectedTreePath : null,
          insertMode: docInsertMode,
          parentIdxPath: docParentIdxPath,
          includeContent,
          attrs: orderedAttrs,
        };
        try { sendMain(IpcSend.sendTo, 'all', 'docInsertVarElement', payload); } catch {}
        showToast(i18n.t('picker.toast.inserted', undefined, I18N_BASE));
        try { sendMain(IpcSend.sendTo, 'main', 'closePicker'); } catch {}
        return;
      }

      const explicitPath = selectedTreePath && selectedTreePath.length ? selectedTreePath : null;
      const res = await api.insertElement(selectedElement.name, orderedAttrs, includeContent, allowExisting, explicitPath);

      if (res && res.ok) {
        showToast(i18n.t('picker.toast.inserted', undefined, I18N_BASE));
        try { sendMain(IpcSend.sendTo, 'main', 'closePicker'); } catch {}
      } else if (res && res.reason === 'exists') {
        showToast(i18n.t('picker.toast.exists', undefined, I18N_BASE));
      } else {
        showToast(i18n.t('picker.toast.notAvailable', undefined, I18N_BASE));
      }
    } catch {
      showToast(i18n.t('picker.toast.failed', undefined, I18N_BASE));
    }
  });

  // Re-translate dynamic content when the UI language changes
  onMain(IpcEvent.i18nLanguageChanged, (_e, lang: unknown) => {
    try {
      i18n.setLocale(String(lang), I18N_BASE);
      i18n.translateDocument(document, I18N_BASE);
      if (selectedElement) {
        renderDetail(selectedElement);
      }
      if (lastQuery && lastQuery.trim()) {
        void doSearch();
      }
    } catch {}
  });

  // React to tree label mode changes from main (names/titles/both)
  onMain(IpcEvent.treeLabelModeChanged, (_e, mode: unknown) => {
    const m = String(mode);
    if (m === 'name' || m === 'title' || m === 'both') {
      treeLabelMode = m;
      // Rerender tree if we are currently showing it and not in list-only mode
      if (!lastQuery && !attrMode) {
        renderTreeView();
      }
    }
  });

  onMain(IpcEvent.pickerOptions, async (_e, payload: any) => {
    const mode = payload?.mode;
    allowedNames = null;
    docRootName = null;
    docListOnly = false;
    docListEntries = null;
    docInsertMode = null;
    docParentIdxPath = null;
    if (mode === 'children') {
      attrMode = false;
      childMode = true;
      allowExisting = false;
      attrOrder = [];
      pickerRoot?.classList.add('picker--child-mode');
      pickerRoot?.classList.remove('picker--attr-mode');
      pickerRoot?.classList.remove('picker--doc-mode');
      childParentPath = Array.isArray(payload?.parentPath)
        ? (payload.parentPath as any[]).filter((n) => typeof n === 'string') as string[]
        : null;
      // Fallback: some callers may only provide a parent name (no full path). Still use it
      // to disambiguate multi-lineage elements in "Add Child" mode.
      if ((!childParentPath || childParentPath.length === 0) && typeof payload?.parent === 'string' && payload.parent) {
        childParentPath = [String(payload.parent)];
      }
      const names = Array.isArray(payload?.children) ? payload.children.filter((n: any) => typeof n === 'string') as string[] : [];
      const entries = await loadEntriesByNames(names);
      renderResults(entries);
      includeContent = false;
    } else if (mode === 'docChildren') {
      attrMode = false;
      childMode = true;
      allowExisting = false;
      attrOrder = [];
      pickerRoot?.classList.add('picker--child-mode');
      pickerRoot?.classList.add('picker--doc-mode');
      pickerRoot?.classList.remove('picker--attr-mode');
      childParentPath = null;
      const names = Array.isArray(payload?.children) ? payload.children.filter((n: any) => typeof n === 'string') as string[] : [];
      allowedNames = new Set(names);
      const rootName = typeof payload?.root === 'string' ? payload.root : 'var';
      docRootName = rootName;
      docListOnly = Boolean(payload?.listOnly);
      docInsertMode = typeof payload?.docInsertMode === 'string' ? payload.docInsertMode : null;
      docParentIdxPath = Array.isArray(payload?.docParentIdxPath)
        ? (payload.docParentIdxPath as any[]).filter((n: any) => Number.isInteger(n)) as number[]
        : null;
      includeContent = false;
      if (docListOnly) {
        // For "Add Child" in Documentation, show just the direct children list (not the whole subtree).
        try {
          docListEntries = await loadEntriesByNames(names);
        } catch {
          docListEntries = [];
        }
        renderResults(docListEntries);
        renderDetail(null);
      } else {
        // In documentation mode, show the restricted subtree as a tree instead of a flat list
        renderTreeView();
      }
    } else if (mode === 'attributes') {
      attrMode = true;
      childMode = false;
      allowExisting = true;
      attrOrder = [];
      pickerRoot?.classList.add('picker--attr-mode');
      pickerRoot?.classList.remove('picker--child-mode');
      pickerRoot?.classList.remove('picker--doc-mode');
      const elementName = typeof payload?.element === 'string' ? payload.element : '';
      const available = Array.isArray(payload?.available)
        ? (payload.available as any[])
            .map((n: unknown) => {
              if (typeof n === 'string') return { name: n, description: '' };
              const obj = n as any;
              const nm = typeof obj?.name === 'string' ? obj.name : '';
              const desc = typeof obj?.description === 'string' ? obj.description : '';
              return nm ? { name: nm, description: desc } : null;
            })
            .filter((n): n is { name: string; description: string } => !!n)
        : [];
      attrOrder = available.map((a) => a.name);
      const selected = Array.isArray(payload?.selected) ? payload.selected.filter((n: any) => typeof n === 'string') as string[] : [];
      selectedAttributes = new Set(selected);
      selectedAttributesNorm = new Set(selected.map((s) => normalizeAttr(s)));
      includeContent = Boolean(payload?.hasValue);
      let baseMeta: PickerElement | null = null;
      if (elementName) {
        try { baseMeta = await api.getElement(elementName) as PickerElement; } catch { baseMeta = null; }
      }
      try {
        console.log('[Picker] attrs mode payload', {
          elementName,
          includeContent,
          available,
          selected,
          payload,
        });
      } catch {}
      const entry: PickerElement = {
        name: elementName || 'Attributes',
        title: baseMeta?.title || elementName || '',
        description: baseMeta?.description || '',
        examples: baseMeta?.examples || [],
        attributes: available.map((a) => ({ name: a.name, description: a.description || '' })),
        recommended: false,
        deprecated: false,
        path: baseMeta?.path || [],
      };
      renderResults([entry]);
      setSelectedRow(resultsEl.firstElementChild as HTMLElement | null, entry);
      // Auto-check selected attributes
      detailEl.querySelectorAll<HTMLElement>('.picker__attr-check[data-attr]').forEach((el) => {
        const attr = el.getAttribute('data-attr') || '';
        const isOn = selectedAttributes.has(attr);
        el.setAttribute('aria-checked', isOn ? 'true' : 'false');
        if (isOn) el.classList.add('is-checked'); else el.classList.remove('is-checked');
      });
      // Ensure content toggle reflects includeContent
      const toggle = detailEl.querySelector<HTMLElement>('#contentToggle');
      if (toggle) toggle.setAttribute('aria-checked', includeContent ? 'true' : 'false');
    } else {
      // Default "Add Element" mode: full searchable tree/list.
      attrMode = false;
      childMode = false;
      allowExisting = false;
      attrOrder = [];
      childParentPath = null;
      pickerRoot?.classList.remove('picker--attr-mode');
      pickerRoot?.classList.remove('picker--child-mode');
      pickerRoot?.classList.remove('picker--doc-mode');
      includeContent = false;
      renderTreeView();
      renderDetail(null);
    }
  });

  syncRecommendedVisual();
  resultsEl.innerHTML = `
    <div class="picker__empty">
      <div data-i18n="picker.searchHint.main"></div>
      <div data-i18n="picker.searchHint.examples"></div>
    </div>
  `;
  try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch {}
});
