/** Composes picker modes, data requests, tree/results views, and insertion actions. */

import i18n from '../../i18n';
import { setBrowserLocale } from '../main/browserI18n';
import { createLogger } from '../../library/logger';
import * as utils from '../../library/utils';
import * as pickerBridge from './pickerBridge';
import { loadPickerInitialData } from './pickerData';
import { buildPickerDetailHtml } from './pickerDetailView';
import { applyPickerOptions } from './pickerModes';
import {
  createPickerRequestTracker,
  loadPickerEntriesByNames,
} from './pickerRequests';
import {
  buildPickerResultRowHtml,
  orderPickerResults,
} from './pickerResultsView';
import { renderPickerTreeView } from './pickerTreeView';
import {
  formatPathsForDisplay as formatPickerPathsForDisplay,
  localizedCodebookTitle as getLocalizedCodebookTitle,
  normalizeAttr,
  normalizeName,
  resolveAllPaths,
  resolveDocTreePathForName,
} from './pickerHelpers';
import { initRendererFontScale } from '../shared/fontScale';
import type {
  PickerElement,
  PickerSearchOptions as SearchOptions,
  PickerSearchResult as SearchResult,
  PickerTreeLabelMode,
} from './pickerTypes';
import { createLifecycleOwnerRegistry } from '../../library/renderer/lifecycleOwners';

const logger = createLogger('renderer:picker');
const pickerViewOwners = createLifecycleOwnerRegistry();

const ddiApi = {
  searchElements: (query: string, opts?: SearchOptions): Promise<SearchResult[]> =>
    pickerBridge.searchDdiElements(query, opts),
  getElement: (name: string) => pickerBridge.getDdiElement(name),
  insertElement: (name: string, attributes?: string[], includeValue?: boolean, allowExisting?: boolean, explicitPath?: string[] | null) =>
    pickerBridge.insertDdiElement(name, attributes, includeValue, allowExisting, explicitPath),
};

const formatPathsForDisplay = (entry: PickerElement | null, selectedPath?: string[] | null, parentContext?: string[] | null): string =>
  formatPickerPathsForDisplay(
    entry,
    selectedPath,
    parentContext,
    i18n.t('picker.multipleLineagesHint'),
  );

let pickerRawElements: Record<string, any> | null = null;
const localizedCodebookTitle = (elementName: string, fallback?: string): string =>
  getLocalizedCodebookTitle(
    elementName,
    fallback,
    (key) => i18n.t(key),
  );

const loadEntriesByNames = async (names: string[]): Promise<PickerElement[]> => {
  return loadPickerEntriesByNames(names, async (name) => {
    return await ddiApi.getElement(name) as PickerElement | null;
  });
};

export const initPickerView = () => {
  if (pickerViewOwners.keys().includes('picker-view')) return;
  const owner = pickerViewOwners.begin('picker-view');
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const frames = new Set<number>();
  const scheduleTimer = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!owner.signal.aborted) callback();
    }, delay);
    timers.add(timer);
    return timer;
  };
  const scheduleFrame = (callback: () => void) => {
    const frame = requestAnimationFrame(() => {
      frames.delete(frame);
      if (!owner.signal.aborted) callback();
    });
    frames.add(frame);
    return frame;
  };
  owner.onDispose(() => {
    for (const timer of timers) clearTimeout(timer);
    for (const frame of frames) cancelAnimationFrame(frame);
    timers.clear();
    frames.clear();
  });
  try { i18n.translateDocument(document); } catch {}
  owner.onDispose(initRendererFontScale(pickerBridge));
  const api = ddiApi;
  const searchRequests = createPickerRequestTracker();
  const optionRequests = createPickerRequestTracker();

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
    logger.error('picker bootstrap failed: missing API or DOM', {
      hasApi: !!api,
      hasSearchInput: !!searchInput,
      hasResults: !!resultsEl,
      hasDetail: !!detailEl,
      hasRecommended: !!recommendedVisual,
      hasInsertButton: !!insertBtn,
      hasScopeMounts: !!scopeMountsReady,
    });
    pickerViewOwners.dispose('picker-view');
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
  let ddiTreeRoot: any | null = null;
  let selectedTreeItem: HTMLElement | null = null;
  let docRootName: string | null = null;
  let docListOnly = false;
  let docListEntries: PickerElement[] | null = null;
  let docInsertMode: string | null = null;
  let docParentIdxPath: number[] | null = null;
  let treeLabelMode: PickerTreeLabelMode = 'both';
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
    scheduleFrame(() => toast.classList.add('is-visible'));
    scheduleTimer(() => {
      toast.classList.remove('is-visible');
      scheduleTimer(() => toast.remove(), 300);
    }, 1800);
  };

  // After initial wiring, focus search box shortly after window becomes active
  try {
    scheduleTimer(() => {
      try {
        searchInput.focus();
        searchInput.select();
      } catch {}
    }, 250);
  } catch {}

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
    const displayTitle = localizedCodebookTitle(entry.name, entry.title || '');
    const displayPath = computeDisplayPath(entry, selectedTreePath, context);

    detailEl.innerHTML = buildPickerDetailHtml({
      entry,
      displayTitle,
      displayPath,
      globalAttributes,
      monolang,
      labels: {
        noAttributes: i18n.t('picker.noAttributes'),
        elementAttributes: i18n.t('page.metadata.elementAttributes'),
        globalAttributes: i18n.t('page.metadata.globalAttributes'),
        noExamples: i18n.t('picker.noExamples'),
        description: i18n.t('picker.scope.description'),
        examples: i18n.t('picker.scope.examples'),
        tabDetails: i18n.t('picker.tab.details'),
        tabTree: i18n.t('picker.tab.tree'),
        noDescription: i18n.t('picker.noDescription'),
        contentToggle: i18n.t('picker.contentToggleLabel'),
      },
    });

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
        treeContainer.textContent = i18n.t('picker.noTreeInfo');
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
      const cb = utils.makeCheckbox(includeContent);
      cb.id = 'contentToggle';
      cb.setAttribute('aria-checked', includeContent ? 'true' : 'false');
      cb.classList.add('picker__content-toggle');
      cb.classList.add('picker__attr-check');
      const sync = () => {
        includeContent = cb.getAttribute('aria-checked') === 'true';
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
      try { i18n.translateDocument(resultsEl as unknown as Document); } catch {}
      selectedTreeItem = null;
      renderDetail(null);
      return;
    }

    selectedTreeItem = null;
    const rootUl = renderPickerTreeView({
      root: ddiTreeRoot,
      childMode,
      docRootName,
      allowedNames,
      treeLabelMode,
      rawElements: pickerRawElements,
      selectedTreePath,
      selectedTreeItem,
      localizedTitle: (name) => localizedCodebookTitle(name, undefined),
      getElement: async (name) => {
        try { return await api.getElement(name) as PickerElement; } catch { return null; }
      },
      getSelectedTreeItem: () => selectedTreeItem,
      setSelectedTreeItem: (item) => {
        selectedTreeItem = item;
      },
      clearSelectedRow: () => {
        if (selectedRow) {
          selectedRow.classList.remove('is-selected');
          selectedRow.removeAttribute('aria-selected');
          selectedRow = null;
        }
      },
      renderDetail,
    });

    resultsEl.appendChild(rootUl);
    // Reset detail when showing tree initially
    if (!selectedTreeItem) renderDetail(null, null);
  };

  owner.onDispose(loadPickerInitialData({
    signal: owner.signal,
    shouldRenderTree: () => !lastQuery && !attrMode,
    renderTreeView,
    setGlobalAttributes: (attributes) => { globalAttributes = attributes; },
    setRawElements: (elements) => { pickerRawElements = elements; },
    setTreeLabelMode: (mode) => { treeLabelMode = mode; },
    setDdiTreeRoot: (tree) => { ddiTreeRoot = tree; },
    setMonolang: (flag) => { monolang = flag; },
  }));

  const renderResults = (list: PickerElement[]) => {
    resultsEl.innerHTML = '';
    if (!list || list.length === 0) {
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.noResults"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document); } catch {}
      selectedRow = null;
      renderDetail(null);
      return;
    }

    const ordered = orderPickerResults(list, recommendedChecked.value);

    const frag = document.createDocumentFragment();
    ordered.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'picker__row';
      const rowTitle = localizedCodebookTitle(item.name, item.title || '');
      row.innerHTML = buildPickerResultRowHtml(
        item,
        rowTitle,
        formatPathsForDisplay(item, null, childMode ? childParentPath : null),
      );
      row.addEventListener('click', () => setSelectedRow(row, item));
      frag.appendChild(row);
    });
    resultsEl.appendChild(frag);
    setSelectedRow(resultsEl.firstElementChild as HTMLElement | null, ordered[0] ?? null);
  };

  const doSearch = async () => {
    const requestId = searchRequests.begin();
    if (owner.signal.aborted) return;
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
    try { i18n.translateDocument(resultsEl as unknown as Document); } catch {}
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
      if (owner.signal.aborted) return;
      if (!searchRequests.isCurrent(requestId)) return;
      const filtered = allowedNames && allowedNames.size
        ? (res as PickerElement[]).filter((item) => item && typeof item.name === 'string' && allowedNames!.has(item.name))
        : res;
      renderResults(filtered);
    } catch (err) {
      if (owner.signal.aborted || !searchRequests.isCurrent(requestId)) return;
      logger.error('picker search failed', { error: err, query });
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.searchFailed"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document); } catch {}
    }
  };

  const scheduleSearch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = scheduleTimer(() => {
      debounceTimer = undefined;
      void doSearch();
    }, 200) as unknown as number;
  };

  searchInput.addEventListener('input', scheduleSearch);
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      void doSearch();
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
      logger.debug('insert clicked', {
        includeContent,
        aria,
        orderedAttributes: orderedAttrs,
        allowExisting,
      });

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
        try { pickerBridge.sendDocInsertVarElement(payload); } catch {}
        showToast(i18n.t('picker.toast.inserted'));
        try { pickerBridge.closePicker(); } catch {}
        return;
      }

      const explicitPath = selectedTreePath && selectedTreePath.length ? selectedTreePath : null;
      const res = await api.insertElement(selectedElement.name, orderedAttrs, includeContent, allowExisting, explicitPath);
      if (owner.signal.aborted) return;

      if (res && res.ok) {
        showToast(i18n.t('picker.toast.inserted'));
        try { pickerBridge.closePicker(); } catch {}
      } else if (res && res.reason === 'exists') {
        showToast(i18n.t('picker.toast.exists'));
      } else {
        showToast(i18n.t('picker.toast.notAvailable'));
      }
    } catch {
      showToast(i18n.t('picker.toast.failed'));
    }
  });

  // Re-translate dynamic content when the UI language changes
  owner.onDispose(pickerBridge.onLanguageChanged((lang: unknown) => {
    try {
      const selectedForRefresh = selectedElement;
      const selectedPathForRefresh = selectedTreePath ? [...selectedTreePath] : null;
      setBrowserLocale(String(lang));
      i18n.translateDocument(document);
      if (lastQuery && lastQuery.trim()) {
        void doSearch();
      } else if (!attrMode) {
        renderTreeView();
      }
      if (selectedForRefresh) {
        renderDetail(selectedForRefresh, selectedPathForRefresh);
      }
    } catch {}
  }));

  // React to tree label mode changes from main (names/titles/both)
  owner.onDispose(pickerBridge.onTreeLabelModeChanged((mode: unknown) => {
    const m = String(mode);
    if (m === 'name' || m === 'title' || m === 'both') {
      treeLabelMode = m;
      // Rerender tree if we are currently showing it and not in list-only mode
      if (!lastQuery && !attrMode) {
        renderTreeView();
      }
    }
  }));

  owner.onDispose(pickerBridge.onPickerOptions((payload: any) => {
    if (owner.signal.aborted) return;
    const requestId = optionRequests.begin();
    return applyPickerOptions(payload, {
    pickerRoot,
    detailEl,
    resultsEl,
    loadEntriesByNames,
    getElement: async (name) => {
      try { return await api.getElement(name) as PickerElement; } catch { return null; }
    },
    renderResults,
    renderDetail,
    renderTreeView,
    setSelectedRow,
    setAllowedNames: (names) => { allowedNames = names; },
    setDocRootName: (name) => { docRootName = name; },
    setDocListOnly: (value) => { docListOnly = value; },
    setDocListEntries: (entries) => { docListEntries = entries; },
    setDocInsertMode: (mode) => { docInsertMode = mode; },
    setDocParentIdxPath: (path) => { docParentIdxPath = path; },
    setAttrMode: (value) => { attrMode = value; },
    setChildMode: (value) => { childMode = value; },
    setAllowExisting: (value) => { allowExisting = value; },
    setAttrOrder: (order) => { attrOrder = order; },
    setChildParentPath: (path) => { childParentPath = path; },
    setSelectedAttributes: (attrs) => { selectedAttributes = attrs; },
    setSelectedAttributesNorm: (attrs) => { selectedAttributesNorm = attrs; },
    setIncludeContent: (value) => { includeContent = value; },
    isCurrent: () => !owner.signal.aborted && optionRequests.isCurrent(requestId),
    });
  }));

  syncRecommendedVisual();
  resultsEl.innerHTML = `
    <div class="picker__empty">
      <div data-i18n="picker.searchHint.main"></div>
      <div data-i18n="picker.searchHint.examples"></div>
    </div>
  `;
  try { i18n.translateDocument(resultsEl as unknown as Document); } catch {}
};

export const disposePickerView = () => pickerViewOwners.dispose('picker-view');
