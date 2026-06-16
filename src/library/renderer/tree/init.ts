import * as path from 'path';
import { invokeTypedMain, onMain } from '../../../transport/electron/rendererIpc';
import { IpcEvent, IpcInvoke } from '../../../transport/ipcRoutes';
import { i18n } from '../../../i18n';
import { coms, showMessage } from '../../../modules/coms';
import { cover } from '../../../modules/cover';
import type * as DocMetaTypes from '../docMeta.types';
import type * as DocTreeTypes from '../docTree.types';
import * as utils from '../../utils';
import { I18N_BASE } from '../constants';
import { applyDatasetToolbarState, hideDatasetView } from '../dataset';
import {
  applyFontScale,
  ensureDocLayout,
  FONT_SCALE_STEP,
  getFontScale,
  getToolbarButtons,
  isDocLayoutInitialized,
  loadFontScale,
  renderDocPlaceholder,
  resetDocLayout
} from '../docLayout';
import {
  addSiblingInDocTree,
  buildDocTreeFromVarXml,
  deleteFromDocTreeByPath,
  getCurrentDocTreeRoot,
  getDocLocationByPath,
  getDocSelectedElementName,
  getDocSelectedPath,
  isDocTabActive,
  isRepeatable,
  renderDocTree,
  docIdxPathToRelXpath,
  formatDocTreeNodeLabel,
  setDocTreeForVariable,
  setDocMetaContext,
  setDocRepeatableElements,
  setDocSelectedPath,
  setDocSelectedElementName,
  setDocTreeContext,
} from '../docTree';
import { renderDocMeta } from '../docMeta';
import { renderLabelsArea } from '../labels';
import { renderState, type MetaUiState } from '../state';
import { renderStatsArea } from '../stats';
import { normalizeName, prettyXmlExample } from '../shared';
import { extractVariableCategoriesFromVarXml } from '../varXml';
import { applyCodebookCommand, applyVariableDocCommand } from '../codebookCommands';
import { initLeafBottomSplitter, initLeafSplitter } from '../splitters';
import { adjustExpandedAfterDeletion, mountAriaTree, treeUiState } from './ariaTree';
import { updateDocAddButtons } from './toolbar';
import type {
  ElementsIndex,
  InitTree,
  JsonValue,
  LabelMode,
  NormNode,
  RawElements,
  TreeNode
} from './tree.types';

function normToTree(
  node: NormNode,
  elements: ElementsIndex,
  mode: LabelMode,
  idPrefix = 'root',
  pathIdx: number[] = [],
): TreeNode {
  const name = node.name || 'node';
  const title = elements?.[normalizeName(name)];
  const label = mode === 'name' ? name : mode === 'title' ? (title || name) : (title ? `${name}: ${title}` : name);
  const kids = Array.isArray(node.children) ? node.children : [];
  const repeatable = isRepeatable(normalizeName(name));
  if (!kids.length) return { id: idPrefix, label, pathIdx, name, repeatable };
  const children = kids.map((child, idx) => normToTree(child, elements, mode, `${idPrefix}.${idx}`, pathIdx.concat([idx])));
  return { id: idPrefix, label, pathIdx, name, repeatable, children };
}

export const initTree: InitTree = () => {
  const container = document.querySelector('.tree-wrapper') as HTMLElement | null;
  if (!container) return;

  // Global UX: Enter commits the current edit (blur), Shift+Enter inserts a newline in textareas.
  // This mirrors spreadsheet-like behavior and reduces accidental multi-line content.
  if (!renderState.enterCommitListenerInstalled) {
    renderState.enterCommitListenerInstalled = true;
    // Track "value at focus" so Escape can revert edits before blurring.
    document.addEventListener('focusin', (e: FocusEvent) => {
      try {
        const el = e.target as Element | null;
        if (!el) return;
        const inDoc = !!el.closest('#docArea');
        const inMeta = !!el.closest('.meta-content');
        const inDataset = !!el.closest('#datasetArea');
        if (!inDoc && !inMeta && !inDataset) return;
        const isTextArea = el instanceof HTMLTextAreaElement;
        const isInput = el instanceof HTMLInputElement;
        const isSelect = el instanceof HTMLSelectElement;
        if (!isTextArea && !isInput && !isSelect) return;
        (el as any).dataset = (el as any).dataset || {};
        (el as any).dataset.mpEscValue = String((el as any).value ?? '');
      } catch {}
    }, true);
    document.addEventListener('keydown', (e: KeyboardEvent) => {
      try {
        if (e.defaultPrevented || (e as any).isComposing) return;
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        const el = document.activeElement as Element | null;
        if (!el) return;
        const inDoc = !!el.closest('#docArea');
        const inMeta = !!el.closest('.meta-content');
        const inDataset = !!el.closest('#datasetArea');
        if (!inDoc && !inMeta && !inDataset) return;

        const isTextArea = el instanceof HTMLTextAreaElement;
        const isInput = el instanceof HTMLInputElement;
        const isSelect = el instanceof HTMLSelectElement;
        if (!isTextArea && !isInput && !isSelect) return;

        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          // Skip commit on the resulting blur/change.
          renderState.suppressCommitUntil = Date.now() + 250;
          // Revert to value at focus, if captured.
          try {
            const prev = (el as any).dataset?.mpEscValue;
            if (prev !== undefined) {
              (el as any).value = String(prev);
              // Keep UI mirrors in sync with the reverted value.
              try { (el as any).dispatchEvent(new Event('input', { bubbles: true })); } catch {}
            }
          } catch {}
          (el as any).blur?.();
          return;
        }

        // Allow explicit newline insertion in textareas.
        if (isTextArea && e.shiftKey) return;

        // Let buttons, links, and custom widgets handle Enter normally.
        if (isInput) {
          const t = String(el.type || '').toLowerCase();
          const ok = t === '' || t === 'text' || t === 'search' || t === 'number' || t === 'url' || t === 'email';
          if (!ok) return;
        }

        e.preventDefault();
        e.stopPropagation();
        (el as any).blur?.();
      } catch {
        // ignore
      }
    }, true);
  }

  renderState.metaArea = document.querySelector('.metadata-area') as HTMLElement | null;
  const contentArea = document.querySelector('.content') as HTMLElement | null;
  renderState.metaContent = document.querySelector('.meta-content') as HTMLElement | null;
  let lastTreeData: TreeNode | null = null;
  renderState.setDatasetLoading = (visible: boolean) => {
    if (visible) cover.addCover(i18n.t('page.metadata.reading'));
    else cover.removeCover();
  };
  renderState.labelsArea = document.getElementById('labelsArea') as HTMLElement | null;
  renderState.statsArea = document.getElementById('statsArea') as HTMLElement | null;
  renderState.docArea = document.getElementById('docArea') as HTMLElement | null;
  const statsAreaEl = renderState.statsArea;
  const docAreaEl = renderState.docArea;
  if (statsAreaEl && docAreaEl) {
    // Default: Statistics view active in bottom pane
    statsAreaEl.classList.add('is-active');
    docAreaEl.classList.remove('is-active');
    const statsBtnInit = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
    const docBtnInit = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
    if (statsBtnInit) statsBtnInit.classList.add('is-active');
    if (docBtnInit) docBtnInit.classList.remove('is-active');
  }
  const dropTarget = document.getElementById('dropArea') as HTMLElement | null;
  const topToolbar = document.getElementById('toolbar') as HTMLElement | null;
  // Slot inside top toolbar to host context controls
  let controlsSlot: HTMLElement | null = null;
  const syncCurrentVariableDocState = async () => {
    const varName = renderState.datasetSelectedVariableGlobal;
    if (renderState.datasetSelectionKindGlobal !== 'variable' || !varName) return;
    try {
      const selectedPath = renderState.docSelectedPath ? [...renderState.docSelectedPath] : null;
      const selectedName = renderState.docSelectedElementName || null;
      const payload = { selectedPath, selectedName };
      const res = await invokeTypedMain(IpcInvoke.updateVariableDocState, String(varName), payload);
      if (!res || typeof res !== 'object' || (res as any).ok !== true) {
        const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
        try { showMessage('error', 'Update Failed', String(msg)); } catch {}
      }
    } catch {}
  };

  const preserveDocScroll = () => {
    try {
      const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
      const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
      const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
      const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
      renderState.pendingDocScrollRestore = {
        top: topEl?.scrollTop ?? 0,
        desc: descEl?.scrollTop ?? 0,
        right: rightEl?.scrollTop ?? 0,
        tree: treeEl?.scrollTop ?? 0,
      };
    } catch {
      renderState.pendingDocScrollRestore = null;
    }
  };

  const restoreDocScroll = () => {
    const pending = renderState.pendingDocScrollRestore;
    if (!pending) return;
    const restore = () => {
      try {
        const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
        const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
        const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
        const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
        if (topEl) topEl.scrollTop = pending.top;
        if (descEl) descEl.scrollTop = pending.desc;
        if (rightEl) rightEl.scrollTop = pending.right;
        if (treeEl) treeEl.scrollTop = pending.tree;
      } catch {}
      renderState.pendingDocScrollRestore = null;
    };
    requestAnimationFrame(() => requestAnimationFrame(() => restore()));
  };

  const applyDocVarCmd = async (cmd: any) => {
    const varName = renderState.datasetSelectedVariableGlobal;
    if (renderState.datasetSelectionKindGlobal !== 'variable' || !varName) {
      return { ok: false, reason: 'no-variable' };
    }
    return await applyVariableDocCommand(String(varName), cmd);
  };

  const moveSelectedDocSibling = async (direction: -1 | 1) => {
    const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
    if (!inVariables || !isDocTabActive()) return;
    const selectedName = getDocSelectedElementName();
    if (!selectedName) return;
    const selectedPath = getDocSelectedPath();
    if (!selectedPath || !selectedPath.length) return;
    const base = normalizeName(selectedName);
    if (base.toLowerCase() === 'var') return;
    if (!isRepeatable(base)) return;

    const rootNode = getCurrentDocTreeRoot();
    const loc = getDocLocationByPath(rootNode, selectedPath);
    if (!loc || !loc.parent.children) return;
    const node: any = loc.node;
    const siblings = loc.parent.children;
    const normBase = base.toLowerCase();
    const positions: number[] = [];
    for (let i = 0; i < siblings.length; i += 1) {
      const nm = typeof siblings[i].name === 'string' ? siblings[i].name : '';
      if (nm && normalizeName(nm).toLowerCase() === normBase) positions.push(i);
    }
    const posIdx = positions.indexOf(loc.index);
    if (posIdx === -1) return;
    if (direction === -1 && posIdx <= 0) return;
    if (direction === 1 && posIdx >= positions.length - 1) return;

    preserveDocScroll();

    // Persist to backend first if this node exists in XML (materialized).
    let appliedXml: string | null = null;
    if (node?.mp?.materialized) {
      const relXpath = docIdxPathToRelXpath(rootNode, selectedPath);
      if (relXpath) {
        const to = direction === -1 ? posIdx : (posIdx + 2); // 1-based position within same-name group
        setUiBusy(true);
        try {
          const res = await applyDocVarCmd({ op: 'moveChild', xpath: relXpath, to });
          if (!res || typeof res !== 'object' || (res as any).ok !== true) {
            try { showMessage('error', 'Move Failed', (res as any)?.error || (res as any)?.reason || 'apply failed'); } catch {}
            return;
          }
          if (typeof (res as any).xml === 'string') appliedXml = String((res as any).xml);
        } finally {
          setUiBusy(false);
        }
      }
    }

    // Update the in-memory doc tree to match the move.
    const a = direction === -1 ? positions[posIdx - 1] : positions[posIdx];
    const b = direction === -1 ? positions[posIdx] : positions[posIdx + 1];
    swapChildren(loc.parent as any, a, b);
    const newIndex = direction === -1 ? a : b;
    setDocSelectedPath([...selectedPath.slice(0, -1), newIndex]);

    const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
    if (docTreeArea) renderDocTree(docTreeArea);
    try { renderDocMeta(getDocSelectedElementName() || 'var'); } catch {}
    updateDocAddButtons();
    void syncCurrentVariableDocState();

    // If we moved categories, reflect the new order in the Labels area too.
    // Use the in-memory doc tree order (source of truth for the UI) instead of waiting on XML.
    try {
      const varName = String(renderState.datasetSelectedVariableGlobal || '');
      if (varName && normBase === 'catgry') {
        const root = getCurrentDocTreeRoot() as any;
        const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
        const childByName = (node: any, name: string) => {
          const kids = Array.isArray(node?.children) ? node.children : [];
          const key = norm(name);
          return kids.find((c: any) => c && norm(c.name) === key) ?? null;
        };
        const catNodes = Array.isArray(root.children) ? root.children.filter((c: any) => c && norm(c.name) === 'catgry') : [];
        const values: string[] = [];
        const labels: string[] = [];
        const naValues: string[] = [];
        catNodes.forEach((cg: any) => {
          const cv = childByName(cg, 'catValu');
          const v = cv?.mp?.text !== undefined ? String(cv.mp.text).trim() : '';
          const hasCv = !!cv;
          const lab = childByName(cg, 'labl');
          const l = lab?.mp?.text !== undefined ? String(lab.mp.text) : '';
          const miss = String(cg?.mp?.attrValues?.missing ?? '').trim().toUpperCase() === 'Y';
          if (miss && v) naValues.push(v);
          if (hasCv) {
            values.push(v); // may be empty during edits
            labels.push(l);
          }
        });
        // invalrng/range min/max
        let naRange: { min: string; max: string } | null = null;
        try {
          const inval = childByName(root, 'invalrng');
          const rng = inval ? childByName(inval, 'range') : null;
          const mn = String(rng?.mp?.attrValues?.min ?? '').trim();
          const mx = String(rng?.mp?.attrValues?.max ?? '').trim();
          if (mn && mx) naRange = { min: mn, max: mx };
        } catch {}
        renderLabelsArea(varName, { values, labels, na_values: Array.from(new Set(naValues)), na_range: naRange });
      }
    } catch {}

    restoreDocScroll();
  };

  const updateToolbarButtons = (codebookLoaded: boolean) => {
    const { addElement, addChild, addSibling, deleteNode, ctrlButtons } = getToolbarButtons();
    const canInteract = codebookLoaded && !!state.selectedId;
    const disableAll = () => {
      ctrlButtons.forEach((b) => { b.disabled = true; });
      [addElement, addChild, addSibling].forEach((b) => { if (b) b.disabled = true; });
    };
    if (!codebookLoaded || !canInteract) {
      disableAll();
      return;
    }
    ctrlButtons.forEach((b) => { b.disabled = false; });
    [addElement, addChild, addSibling].forEach((b) => { if (b) b.disabled = false; });
    const selectedIsRoot = (state.selectedId === 'root');
    let selectedRepeatable = true;
    let hasAllowedChildren = true;
    try {
      if (state.treeRoot && state.selectedPath) {
        const resolved = resolveNormPath(state.treeRoot, state.selectedPath.length ? state.selectedPath : []);
        if (resolved?.node?.name) {
          const baseName = String(resolved.node.name);
          selectedRepeatable = isRepeatable(normalizeName(baseName));
          const allowedKids = allowedChildrenFor(baseName);
          hasAllowedChildren = Array.isArray(allowedKids) && allowedKids.length > 0;
        }
      }
    } catch {}
    if (addChild) addChild.disabled = addChild.disabled || !hasAllowedChildren;
    if (addSibling) addSibling.disabled = addSibling.disabled || selectedIsRoot || !selectedRepeatable;
    if (deleteNode) deleteNode.disabled = deleteNode.disabled || selectedIsRoot;
  };

  loadFontScale();
  onMain(IpcEvent.fontScaleChanged, (_e, scale: unknown) => {
    const n = typeof scale === 'number' ? scale : Number(scale);
    if (!Number.isFinite(n)) return;
    applyFontScale(n, { persist: false });
  });
  if (topToolbar) {
    controlsSlot = topToolbar.querySelector('.tree-controls') as HTMLElement | null;
    if (!controlsSlot) {
      controlsSlot = document.createElement('div');
      controlsSlot.className = 'tree-controls';
      topToolbar.appendChild(controlsSlot);
    }

    // Add group with label "Add:" and four buttons
    let addGroup = topToolbar.querySelector('.toolbar-add-group') as HTMLDivElement | null;
    if (!addGroup) {
      addGroup = document.createElement('div');
      addGroup.className = 'toolbar-add-group';
      const addLabel = document.createElement('span');
      addLabel.className = 'toolbar-add-label';
      addLabel.setAttribute('data-i18n', 'toolbar.addLabel');
      addLabel.textContent = i18n.t('toolbar.addLabel');
      addGroup.appendChild(addLabel);
      topToolbar.appendChild(addGroup);
    }

    let addBtn = topToolbar.querySelector('#btnAddElement') as HTMLButtonElement | null;
    if (!addBtn) {
      addBtn = document.createElement('button');
      addBtn.id = 'btnAddElement';
      addBtn.type = 'button';
      addBtn.className = 'toolbar-btn-wide';
      addGroup.appendChild(addBtn);
    }
    addBtn.textContent = i18n.t('toolbar.addElement');
    addBtn.title = i18n.t('toolbar.addElement');
    addBtn.setAttribute('data-i18n', 'toolbar.addElement');
    addBtn.disabled = true;
    addBtn.addEventListener('click', () => {
      const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
      if (inVariables && isDocTabActive()) {
        const names = allowedSubtreeFor('var');
        coms.sendTo('main', 'openPicker', {
          mode: 'docChildren',
          root: 'var',
          children: names,
          docInsertMode: 'element',
          listOnly: false,
          docParentIdxPath: [],
        });
        return;
      }
      coms.sendTo('main', 'openPicker');
    });
    // Mode buttons (placeholders)
    const modeButtons: Array<{ id: string; label: string; title: string; i18nKey: string }> = [
      { id: 'btnAddChild', label: 'Child', title: 'Add child', i18nKey: 'toolbar.addChild' },
      { id: 'btnAddSibling', label: 'Sibling', title: 'Add sibling', i18nKey: 'toolbar.addSibling' },
    ];
    modeButtons.forEach((def) => {
      let btn = topToolbar.querySelector(`#${def.id}`) as HTMLButtonElement | null;
      const label = i18n.t(def.i18nKey as any);
      if (!btn) {
        btn = document.createElement('button');
        btn.id = def.id;
        btn.type = 'button';
        btn.className = 'toolbar-btn-wide';
        btn.disabled = true;
        addGroup.appendChild(btn);
      }
      btn.textContent = label;
      btn.title = label;
      btn.setAttribute('data-i18n', def.i18nKey);
    });

    // Bottom pane mode toggle (Statistics / Documentation)
    let bottomGroup = topToolbar.querySelector('.toolbar-bottom-group') as HTMLDivElement | null;
    if (!bottomGroup) {
      bottomGroup = document.createElement('div');
      bottomGroup.className = 'toolbar-bottom-group';
      topToolbar.appendChild(bottomGroup);
    }
    let bottomToggle = bottomGroup.querySelector('.toolbar-bottom-toggle') as HTMLDivElement | null;
    if (!bottomToggle) {
      bottomToggle = document.createElement('div');
      bottomToggle.className = 'toolbar-bottom-toggle';
      bottomGroup.appendChild(bottomToggle);
    }
    const statsBtnExisting = topToolbar.querySelector('#btnBottomStats') as HTMLButtonElement | null;
    let statsBtn = statsBtnExisting;
    if (!statsBtn) {
      statsBtn = document.createElement('button');
      statsBtn.id = 'btnBottomStats';
      statsBtn.type = 'button';
      statsBtn.className = 'toolbar-bottom-segment is-active';
      statsBtn.disabled = true;
      bottomToggle.appendChild(statsBtn);
    }
    statsBtn.setAttribute('data-i18n', 'page.bottom.tabs.stats');
    statsBtn.textContent = i18n.t('page.bottom.tabs.stats');
    statsBtn.title = statsBtn.textContent;
    const docBtnExisting = topToolbar.querySelector('#btnBottomDoc') as HTMLButtonElement | null;
    let docBtn = docBtnExisting;
    if (!docBtn) {
      docBtn = document.createElement('button');
      docBtn.id = 'btnBottomDoc';
      docBtn.type = 'button';
      docBtn.className = 'toolbar-bottom-segment';
      docBtn.disabled = true;
      bottomToggle.appendChild(docBtn);
    }
    docBtn.setAttribute('data-i18n', 'page.bottom.tabs.doc');
    docBtn.textContent = i18n.t('page.bottom.tabs.doc');
    docBtn.title = docBtn.textContent;

    // Ensure both halves reserve space for the longer label
    try {
      const statsWidth = statsBtn.getBoundingClientRect().width || statsBtn.offsetWidth || 0;
      const docWidth = docBtn.getBoundingClientRect().width || docBtn.offsetWidth || 0;
      const maxWidth = Math.max(statsWidth, docWidth);
      if (maxWidth > 0) {
        statsBtn.style.minWidth = `${maxWidth}px`;
        docBtn.style.minWidth = `${maxWidth}px`;
      }
    } catch {}

    // Wire segmented button behavior once
    if (statsBtn && !statsBtn.dataset.wired) {
      statsBtn.dataset.wired = 'true';
      statsBtn.addEventListener('click', () => {
        if (statsBtn?.disabled) return;
        const statsAreaEl = document.getElementById('statsArea') as HTMLElement | null;
        const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
        if (!statsAreaEl || !docAreaEl) return;
        statsAreaEl.classList.add('is-active');
        docAreaEl.classList.remove('is-active');
        statsBtn.classList.add('is-active');
        docBtn?.classList.remove('is-active');
        // Leaving Documentation view – disable Element/Child/Sibling in toolbar
        updateDocAddButtons();
      });
    }
    if (docBtn && !docBtn.dataset.wired) {
      docBtn.dataset.wired = 'true';
      docBtn.addEventListener('click', () => {
        void (async () => {
        if (docBtn?.disabled) return;
        const statsAreaEl = document.getElementById('statsArea') as HTMLElement | null;
        const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
        if (!statsAreaEl || !docAreaEl) return;
        statsAreaEl.classList.remove('is-active');
        docAreaEl.classList.add('is-active');
        docBtn.classList.add('is-active');
        statsBtn?.classList.remove('is-active');
        if (renderState.statsState.currentVar) {
          ensureDocLayout();
        } else {
          renderDocPlaceholder();
        }
        if (renderState.datasetSelectionKindGlobal === 'variable' && renderState.datasetSelectedVariableGlobal) {
          await ensureDdiElementsLoaded();
          try { coms.send('docVarChanged'); } catch {}
        }
        updateDocAddButtons();
        })();
      });
    }

    const fontControls = document.createElement('div');
    const makeFontButton = (text: string, title: string, delta: number) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toolbar-btn-square';
      btn.textContent = text;
      btn.title = title;
      btn.addEventListener('click', () => applyFontScale(getFontScale() + delta, { persist: true }));
      return btn;
    };
    fontControls.appendChild(makeFontButton('A-', 'Decrease font size', -FONT_SCALE_STEP));

    fontControls.className = 'font-zoom';
    const fontScaleLabel = document.createElement('span');
    fontScaleLabel.className = 'font-zoom__label';
    fontControls.appendChild(fontScaleLabel);

    fontControls.appendChild(makeFontButton('A+', 'Increase font size', FONT_SCALE_STEP));
    topToolbar.appendChild(fontControls);
    applyFontScale(getFontScale(), { persist: false });

    // Ensure core tree control buttons exist (+, -, up, down)
    const ensureCtrlButton = (id: string, label: string, title: string, onClick: () => void) => {
      let btn = controlsSlot?.querySelector(`#${id}`) as HTMLButtonElement | null;
      if (!btn) {
        btn = document.createElement('button');
        btn.id = id;
        btn.type = 'button';
        btn.textContent = label;
        btn.title = title;
        btn.disabled = true;
        btn.addEventListener('click', onClick);
        controlsSlot?.appendChild(btn);
      }
    };

    // Helpers for expand/collapse/select navigation
    const flattenIds = (node: TreeNode | null): string[] => {
      if (!node) return [];
      const out: string[] = [];
      const visit = (n: TreeNode) => {
        out.push(n.id);
        if (n.children) n.children.forEach(visit);
      };
      visit(node);
      return out;
    };

    const refreshTreeUi = () => {
      if (!container || !lastTreeData) return;
      mountAriaTree(container, lastTreeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
    };

    ensureCtrlButton('btnCollapseAll', '−', 'Collapse all', () => {
      if (!container || !lastTreeData) return;
      const prev = treeUiState.get(container);
      treeUiState.set(container, {
        expanded: new Set(['root']),
        focusedId: prev?.focusedId ?? 'root',
        selectedId: prev?.selectedId ?? 'root',
        dataset: prev?.dataset,
      });
      state.selectedId = 'root';
      state.selectedPath = [];
      refreshTreeUi();
      renderMetadata();
    });

    ensureCtrlButton('btnSelectUp', '↑', 'Select previous', () => {
      if (!container || !lastTreeData) return;
      const ids = flattenIds(lastTreeData);
      const idx = ids.indexOf(state.selectedId || 'root');
      const prevId = idx > 0 ? ids[idx - 1] : ids[0];
      if (!prevId) return;
      state.selectedId = prevId;
      state.selectedPath = idToPath(prevId);
      const snap = treeUiState.get(container);
      treeUiState.set(container, {
        expanded: snap?.expanded ?? new Set(['root']),
        focusedId: prevId,
        selectedId: prevId,
        dataset: snap?.dataset,
      });
      refreshTreeUi();
      renderMetadata();
    });

    ensureCtrlButton('btnSelectDown', '↓', 'Select next', () => {
      if (!container || !lastTreeData) return;
      const ids = flattenIds(lastTreeData);
      const idx = ids.indexOf(state.selectedId || 'root');
      const nextId = idx >= 0 && idx < ids.length - 1 ? ids[idx + 1] : ids[ids.length - 1];
      if (!nextId) return;
      state.selectedId = nextId;
      state.selectedPath = idToPath(nextId);
      const snap = treeUiState.get(container);
      treeUiState.set(container, {
        expanded: snap?.expanded ?? new Set(['root']),
        focusedId: nextId,
        selectedId: nextId,
        dataset: snap?.dataset,
      });
      refreshTreeUi();
      renderMetadata();
    });

    // Documentation-only move controls (repeatables inside the <var> subtree).
    const ensureDocMoveButton = (id: string, glyph: string, titleKey: 'toolbar.moveUp' | 'toolbar.moveDown', delta: -1 | 1) => {
      let btn = topToolbar.querySelector(`#${id}`) as HTMLButtonElement | null;
      if (!btn) {
        btn = document.createElement('button');
        btn.id = id;
        btn.type = 'button';
        btn.className = 'toolbar-btn-square';
        btn.textContent = glyph;
        btn.disabled = true;
        controlsSlot?.appendChild(btn);
      }
      const label = i18n.t(titleKey as any);
      btn.title = label;
      btn.setAttribute('aria-label', label);
      if (!btn.dataset.wired) {
        btn.dataset.wired = 'true';
        btn.addEventListener('click', () => { void moveSelectedDocSibling(delta); });
      }
    };
    ensureDocMoveButton('btnDocMoveUp', '↑', 'toolbar.moveUp', -1);
    ensureDocMoveButton('btnDocMoveDown', '↓', 'toolbar.moveDown', 1);

    const addChildBtn = topToolbar.querySelector('#btnAddChild') as HTMLButtonElement | null;
    if (addChildBtn && !addChildBtn.dataset.wired) {
      addChildBtn.dataset.wired = 'true';
      addChildBtn.addEventListener('click', () => {
        const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          // Documentation mode: show only valid children of the selected docTree element
          const parentName = getDocSelectedElementName() || 'var';
          const childrenNames = allowedChildrenFor(parentName);
          const docParentIdxPath = getDocSelectedPath() || [];
          coms.sendTo('main', 'openPicker', {
            mode: 'docChildren',
            root: parentName,
            children: childrenNames,
            docInsertMode: 'child',
            listOnly: true,
            docParentIdxPath,
          });
          return;
        }
        flushActiveInput();
        const node = getSelectedNode();
        const children = allowedChildrenFor(node?.name);
        let parentPath: string[] | null = null;
        try {
          if (state.treeRoot && state.selectedPath) {
            const resolved = resolveNormPath(state.treeRoot, state.selectedPath.length ? state.selectedPath : []);
            parentPath = Array.isArray(resolved?.namePath) ? resolved!.namePath as string[] : null;
          }
        } catch {}
        coms.sendTo('main', 'openPicker', {
          mode: 'children',
          parent: node?.name ?? null,
          parentPath,
          children,
          allowExisting: false,
        });
      });
    }
    // Wire Add sibling button to duplicate selected node as sibling (handled in main)
    const addSiblingBtn = topToolbar.querySelector('#btnAddSibling') as HTMLButtonElement | null;
    if (addSiblingBtn) {
      addSiblingBtn.addEventListener('click', async () => {
        const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          const selectedName = getDocSelectedElementName();
          const selectedPath = getDocSelectedPath();
          if (!selectedName || !selectedPath || !selectedPath.length) return;
          const rootNode = getCurrentDocTreeRoot();
          // Update in-memory tree immediately for responsiveness.
          addSiblingInDocTree(rootNode, selectedPath, selectedName);
          // Select the newly inserted sibling (last in its same-name group).
          try {
            const parentPath = selectedPath.slice(0, -1);
            const loc = getDocLocationByPath(rootNode, parentPath);
            const siblings = loc?.node?.children;
            if (siblings && Array.isArray(siblings)) {
              const normBase = normalizeName(selectedName).toLowerCase();
              let lastIdx = -1;
              for (let i = 0; i < siblings.length; i += 1) {
                const nm = typeof siblings[i]?.name === 'string' ? siblings[i].name : '';
                if (nm && normalizeName(nm).toLowerCase() === normBase) lastIdx = i;
              }
              if (lastIdx >= 0) {
                setDocSelectedElementName(selectedName);
                setDocSelectedPath([...parentPath, lastIdx]);
              }
            }
          } catch {}
          const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
          if (docTreeArea) renderDocTree(docTreeArea);
          renderDocMeta(selectedName);
          updateDocAddButtons();
          void syncCurrentVariableDocState();
          // Jump-scroll to the newly added sibling.
          try {
            if (docTreeArea) {
              const sel = docTreeArea.querySelector('.tree__item.is-selected') as HTMLElement | null;
              if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
            }
          } catch {}

          // Persist the sibling insertion to the underlying <var> fragment so subsequent
          // edits compute stable XPaths and don't accidentally target an existing sibling.
          try {
            const parentPath = selectedPath.slice(0, -1);
            const parentXpath = docIdxPathToRelXpath(rootNode, parentPath) || 'var';
            setUiBusy(true);
            try {
              const res = await applyDocVarCmd({ op: 'addChildren', xpath: parentXpath, with: { name: selectedName } });
              if (!res || typeof res !== 'object' || (res as any).ok !== true) {
                try { showMessage('error', 'Add Sibling Failed', (res as any)?.error || (res as any)?.reason || 'apply failed'); } catch {}
              } else {
                // Update labels-area from the updated <var> XML (best-effort).
                try {
                  const varName = String(renderState.datasetSelectedVariableGlobal || '');
                  const xml = typeof (res as any).xml === 'string' ? String((res as any).xml) : '';
                  if (varName && xml && renderState.labelsState.currentVar === varName) {
                    const cats = extractVariableCategoriesFromVarXml(xml);
                    renderLabelsArea(varName, cats);
                  }
                } catch {}
              }
            } finally {
              setUiBusy(false);
            }
          } catch {}
          return;
        }
        const idxPath = idToPath(state.selectedId);
        if (!idxPath || idxPath.length === 0) return;
        if (!state.treeRoot) return;
        const resolved = resolveNormPath(state.treeRoot, idxPath);
        if (!resolved || !resolved.parent || !resolved.node) return;
        const parentIdxPath = idxPath.slice(0, -1);
        const parentXpath = idxPathToDdiPath(state.treeRoot, parentIdxPath);
        if (!parentXpath) {
          reportOutOfSync('missing xpath for add sibling', { selectedPath: idxPath });
          return;
        }
        const name = resolved.node.name ? String(resolved.node.name) : '';
        if (!name) return;
        const withNode: any = { name };
        if ('value' in resolved.node) withNode.value = '';
        if (resolved.node.attributes && typeof resolved.node.attributes === 'object') {
          const keys = Object.keys(resolved.node.attributes as Record<string, unknown>);
          if (keys.length) {
            withNode.attrs = Object.fromEntries(keys.map((k) => [k, '']));
          }
        }
        setUiBusy(true);
        try {
          const resAdd = await applyCodebookCommand({ op: 'addChildren', xpath: parentXpath, with: withNode });
          if (!resAdd.ok) {
            try { showMessage('error', 'Add Sibling Failed', resAdd.error || resAdd.reason || 'apply failed'); } catch {}
            return;
          }
          const baseName = normalizeName(name);
          const order = siblingOrder(resolved.parent, baseName);
          const idxNow = order.indexOf(resolved.index);
          if (idxNow < 0) return;
          const newIndex = order.length + 1; // new element appended at end of same-name group
          const targetIndex = idxNow + 2; // 1-based index after the current element
          if (targetIndex > 0 && targetIndex !== newIndex) {
            const newXpath = `${parentXpath}/${name}[${newIndex}]`;
            const resMove = await applyCodebookCommand({ op: 'moveChild', xpath: newXpath, to: targetIndex });
            if (!resMove.ok) {
              try { showMessage('error', 'Reorder Failed', resMove.error || resMove.reason || 'apply failed'); } catch {}
            }
          }
        } finally {
          setUiBusy(false);
        }
      });
    }
  }
  applyDatasetToolbarState();
  renderLabelsArea(null, undefined);
  renderStatsArea(null, undefined);


  function resolveNormPath(root: NormNode, path: number[]): { parent: NormNode | null; index: number; node: NormNode; namePath: string[] } | null {
    let parent: NormNode | null = null;
    let cur: NormNode = root;
    const names: string[] = [cur.name || 'root'];
    if (!path.length) return { parent: null, index: -1, node: cur, namePath: names };
    for (let i = 0; i < path.length; i++) {
      parent = cur;
      const arr = Array.isArray(parent.children) ? parent.children : [];
      const idx = path[i];
      if (idx < 0 || idx >= arr.length) return null;
      cur = arr[idx];
      names.push(cur.name || `#${idx}`);
    }
    return { parent, index: path[path.length - 1], node: cur, namePath: names };
  }

  const idToPath = (id: string | null): number[] => {
    if (!id) return [];
    const parts = id.split('.').slice(1);
    const out: number[] = [];
    for (const p of parts) {
      const n = parseInt(p, 10);
      if (!Number.isNaN(n)) out.push(n);
    }
    return out;
  };

  const buildIdFromPath = (path: number[]): string => (path.length ? `root.${path.join('.')}` : 'root');

  const idxPathToDdiPath = (root: NormNode | null, idxPath: number[]): string | null => {
    if (!root) return null;
    const parts: string[] = [root.name || 'codeBook'];
    let cur: NormNode = root;
    for (const idx of idxPath) {
      const kids = Array.isArray(cur.children) ? cur.children : [];
      if (idx < 0 || idx >= kids.length) return null;
      const child = kids[idx];
      const name = child?.name ? String(child.name) : '';
      if (!name) return null;
      // DDIwR xpath resolution has a quirk: for singleton segments, including `[1]`
      // can break resolution (because it won't strip the segment when recursing).
      // Only include an index when there are multiple siblings with the same name.
      const base = normalizeName(name).toLowerCase();
      let total = 0;
      let count = 0;
      for (let i = 0; i < kids.length; i += 1) {
        const nm = kids[i]?.name ? String(kids[i].name) : '';
        if (normalizeName(nm).toLowerCase() !== base) continue;
        total += 1;
        if (i <= idx) count += 1;
      }
      if (total > 1) {
        parts.push(`${name}[${count}]`);
      } else {
        parts.push(name);
      }
      cur = child as NormNode;
    }
    return parts.join('/');
  };

  const reportOutOfSync = (reason: string, extra?: Record<string, unknown>) => {
    const msg = `Cannot apply change to R (out of sync): ${reason}`;
    try { console.error(msg, { reason, selectedId: state.selectedId, selectedPath: state.selectedPath, ...extra }); } catch {}
    try { showMessage('error', 'Out of Sync', msg); } catch {}
  };

  let uiBusyCount = 0;
  let uiBusyActive = false;
  const setUiBusy = (busy: boolean) => {
    uiBusyCount = Math.max(0, uiBusyCount + (busy ? 1 : -1));
    const active = uiBusyCount > 0;
    if (active === uiBusyActive) return;
    uiBusyActive = active;
    try { document.body.classList.toggle('is-codebook-busy', active); } catch {}
    const nodes = document.querySelectorAll<HTMLElement>(
      '.toolbar button, .meta-content button, .meta-content input, .meta-content textarea, .meta-content select'
    );
    nodes.forEach((el) => {
      const ctrl = el as HTMLButtonElement;
      if (active) {
        if (el.dataset.prevDisabled === undefined) {
          el.dataset.prevDisabled = ctrl.disabled ? '1' : '0';
        }
        ctrl.disabled = true;
        return;
      }
      const prev = el.dataset.prevDisabled;
      if (prev !== undefined) {
        ctrl.disabled = prev === '1';
        delete el.dataset.prevDisabled;
      }
    });
  };

  function siblingOrder(parent: any, base: string): number[] {
    if (!parent || !Array.isArray(parent.children)) return [];
    const out: number[] = [];
    for (let i = 0; i < parent.children.length; i++) {
      if (normalizeName(String(parent.children[i]?.name)) === normalizeName(base)) out.push(i);
    }
    return out;
  }

  function swapChildren(parent: any, a: number, b: number) {
    if (!parent || !parent.children) return;
    const tmp = parent.children[a]; parent.children[a] = parent.children[b]; parent.children[b] = tmp;
  }

  function createNormElement(base: string): any {
    const elMeta = (state.rawElements as any)?.[base] ?? (state.rawElements as any)?.[normalizeName(base)];
    const hasChildren = (() => {
      if (!elMeta || typeof elMeta !== 'object') return false;
      const c = (elMeta as any).children ?? (elMeta as any).subelements ?? (elMeta as any).elements;
      if (!c) return false;
      if (Array.isArray(c)) return c.length > 0;
      if (typeof c === 'object') return Object.keys(c).length > 0;
      return Boolean(c);
    })();
    return hasChildren ? { name: base, children: [] } : { name: base, value: '' };
  }

  const state = {
    mode: 'both' as LabelMode,
    elements: undefined as ElementsIndex,
    rawElements: undefined as RawElements,
    monolang: false,
    globalAttributes: undefined as Record<string, any> | undefined,
    lastPayload: null as JsonValue | null,
    treeRoot: null as NormNode | null,
    selectedId: 'root' as string | null,
    selectedPath: [] as number[],
    datasetMissing: false,
    datasetSelectionKind: null as 'editor' | 'variable' | null,
    datasetSelectedVariable: null as string | null,
  };

  const clearTreeState = () => {
    state.selectedId = null;
    state.selectedPath = [];
    updateToolbarButtons(true);
  };

  const treeMountOptions = () => ({
    datasetMissing: state.datasetMissing,
    onTreeSelectionCleared: clearTreeState,
  });

  const extractTitleFromMeta = (meta: any): string | undefined => {
    if (!meta) return undefined;
    if (typeof meta === 'string') return meta;
    if (typeof meta === 'object') {
      const candidate = meta.title ?? meta.Title ?? meta.label ?? meta.Label;
      if (typeof candidate === 'string') return String(candidate);
    }
    return undefined;
  };

  const localizedCodebookTitle = (elementName: string, fallback?: string): string | undefined => {
    const normalized = normalizeName(elementName);
    const key = `codebook.${normalized}`;
    try {
      const localized = i18n.t(key, undefined, I18N_BASE);
      if (localized && localized !== key) return localized;
    } catch {}
    return fallback;
  };

  const rebuildElementTitles = () => {
    if (!state.rawElements) {
      state.elements = undefined;
      return;
    }
    const titles: { [k: string]: string } = {};
    const flat = state.rawElements as Record<string, any>;
    for (const [key, meta] of Object.entries(flat)) {
      const fallback = extractTitleFromMeta(meta);
      const translated = localizedCodebookTitle(key, fallback);
      if (translated) titles[normalizeName(key)] = translated;
    }
    state.elements = titles;
  };

  const formatElementLabel = (name: string): string => {
    const title = state.elements?.[normalizeName(name)];
    const mode = state.mode;
    if (mode === 'name') return name;
    if (mode === 'title') return title || name;
    return title ? `${name}: ${title}` : name;
  };

  const rerenderTreeWithElements = (preserveTreeState = true) => {
    if (!state.treeRoot) return;
    const treeData = normToTree(state.treeRoot, state.elements, state.mode, 'root', []);
    if (!preserveTreeState) treeUiState.delete(container);
    mountAriaTree(container, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
    renderMetadata();
  };

  const getSelectedNode = (): NormNode | null => {
    if (!state.treeRoot || !state.selectedId) return null;
    const keyPath = state.selectedPath.length ? [...state.selectedPath] : idToPath(state.selectedId);
    const resolved = resolveNormPath(state.treeRoot, keyPath);
    return resolved?.node ?? null;
  };

  const allowedChildrenFor = (name?: string | null): string[] => {
    if (!name || !state.rawElements) return [];
    const norm = normalizeName(name);
    const meta = (state.rawElements as any)[norm] ?? (state.rawElements as any)[name];
    if (!meta || typeof meta !== 'object') return [];
    const rawChildren = (meta as any).children ?? (meta as any).subelements ?? (meta as any).elements;
    if (!rawChildren) return [];
    if (Array.isArray(rawChildren)) {
      return rawChildren.map((c) => String((c as any)?.name ?? c)).filter(Boolean);
    }
    if (typeof rawChildren === 'object') {
      const names: string[] = [];
      Object.values(rawChildren).forEach((group: any) => {
        if (Array.isArray(group)) {
          group.forEach((c) => {
            const nm = (c && typeof c === 'object' && 'name' in c) ? (c as any).name : c;
            if (typeof nm === 'string' && nm) names.push(nm);
          });
        } else if (group && typeof group === 'object' && 'name' in group && typeof (group as any).name === 'string') {
          names.push((group as any).name as string);
        } else if (typeof group === 'string' && group) {
          names.push(group);
        }
      });
      return names;
    }
    return [];
  };

  const allowedSubtreeFor = (rootName: string): string[] => {
    if (!rootName || !state.rawElements) return [];
    const seen = new Set<string>();
    const queue: string[] = [rootName];
    while (queue.length) {
      const current = queue.shift() as string;
      const norm = normalizeName(current);
      if (seen.has(norm)) continue;
      seen.add(norm);
      const children = allowedChildrenFor(current);
      children.forEach((child) => {
        const childNorm = normalizeName(child);
        if (!seen.has(childNorm)) queue.push(child);
      });
    }
    seen.delete(normalizeName(rootName));
    return Array.from(seen);
  };

  const getElementMeta = (name?: string | null): any | null => {
    if (!name || !state.rawElements) return null;
    const norm = normalizeName(name);
    return (state.rawElements as any)[norm] ?? (state.rawElements as any)[name] ?? null;
  };

  const getGlobalAttributeSpecsBase = (): DocMetaTypes.AttributeSpec[] => {
    const meta = state.globalAttributes;
    if (!meta || typeof meta !== 'object') return [];
    const out: DocMetaTypes.AttributeSpec[] = [];
    for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
      const spec = buildAttributeSpec(k, v);
      if (spec) out.push(spec);
    }
    return out;
  };

  const getGlobalAttributeSpecs = (): DocMetaTypes.AttributeSpec[] => {
    const out = getGlobalAttributeSpecsBase();
    // In monolingual mode, suppress global xml:lang – only root codeBook owns it
    if (state.monolang) {
      return out.filter((attr) => normalizeAttrName(attr.name) !== normalizeAttrName('xml:lang'));
    }
    return out;
  };

  const getDocGlobalAttributeSpecs = (): DocMetaTypes.AttributeSpec[] => {
    // Use the same monolingual-aware logic as the main tree,
    // so xml:lang is only available when the document is truly
    // multi-language (root codeBook has no xml:lang).
    return getGlobalAttributeSpecs();
  };

  const getElementLabel = (name?: string | null): string => {
    if (!name) return '';
    const norm = normalizeName(name);
    return state.elements?.[norm] || name;
  };

  const flushActiveInput = () => {
    const active = document.activeElement as HTMLElement | null;
    if (active) {
      try { active.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
      try { active.blur(); } catch {}
    }
  };

  const normalizeAttrName = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
  };

  const flattenAttributeText = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(flattenAttributeText).join(' ');
    if (value === null || value === undefined) return '';
    return String(value);
  };

  const normalizeAttributeValues = (value: unknown): string[] | undefined => {
    const normalizeEntry = (entry: unknown): string => {
      if (entry === null || entry === undefined) return '';
      if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
        return String(entry).trim();
      }
      if (Array.isArray(entry)) {
        // Flatten nested arrays defensively.
        return entry.map(normalizeEntry).filter(Boolean).join(' ').trim();
      }
      if (typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const pick = (k: string) => (k in obj ? obj[k] : undefined);
        const candidates = [
          pick('value'), pick('Value'),
          pick('name'), pick('Name'),
          pick('id'), pick('Id'), pick('ID'),
          pick('code'), pick('Code'),
          pick('key'), pick('Key'),
        ];
        for (const c of candidates) {
          const v = normalizeEntry(c);
          if (v) return v;
        }
        // If it's a single-key object, use that value.
        const ks = Object.keys(obj);
        if (ks.length === 1) {
          const v = normalizeEntry(obj[ks[0]]);
          if (v) return v;
        }
        return '';
      }
      return String(entry).trim();
    };

    if (Array.isArray(value)) {
      const out = value.map((entry) => normalizeEntry(entry)).filter(Boolean);
      return out.length ? out : undefined;
    }
    if (value === null || value === undefined) return undefined;
    const text = normalizeEntry(value);
    return text ? [text] : undefined;
  };

  const normalizeAttributeDefault = (value: unknown): string | undefined => {
    if (value === null || value === undefined) return undefined;
    const text = ((): string => {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return String(value).trim();
      }
      if (typeof value === 'object') {
        // Reuse value extraction logic from normalizeAttributeValues()
        const arr = normalizeAttributeValues([value]);
        return (arr && arr.length) ? String(arr[0]).trim() : '';
      }
      return String(value).trim();
    })();
    return text ? text : undefined;
  };

  const buildAttributeSpec = (name: string, raw: unknown): DocMetaTypes.AttributeSpec | null => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    const def = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const description = flattenAttributeText((def as any).description ?? (def as any).label ?? '');
    const values = normalizeAttributeValues((def as any).values);
    const defaultValue = normalizeAttributeDefault((def as any).default);
    return {
      name: trimmed,
      description,
      values,
      default: defaultValue,
    };
  };

  const resolveAttributeDefault = (spec?: DocMetaTypes.AttributeSpec | null): string => {
    if (!spec) return '';
    if (spec.default) return spec.default;
    if (spec.values && spec.values.length) return spec.values[0];
    return '';
  };

  const docHasXmlLangAttr = (): boolean => {
    const isXmlLang = (k: string) => normalizeAttrName(k) === normalizeAttrName('xml:lang');
    return Object.values(renderState.docMetaStateByVariable).some((bucket) =>
      Object.values(bucket).some((state) =>
        Object.entries(state.attrs || {}).some(
          ([name, val]) => isXmlLang(name) && val?.enabled && !!val?.value?.trim()
        )
      )
    );
  };

  const clearDocXmlLangAttrs = () => {
    const isXmlLang = (k: string) => normalizeAttrName(k) === normalizeAttrName('xml:lang');
    Object.values(renderState.docMetaStateByVariable).forEach((bucket) => {
      Object.values(bucket).forEach((state) => {
        Object.keys(state.attrs || {}).forEach((name) => {
          if (isXmlLang(name)) {
            delete state.attrs[name];
          }
        });
      });
    });
  };

  const findExistingAttrKey = (attrs: Record<string, unknown>, specName: string): string | null => {
    const targetNorm = normalizeAttrName(specName);
    let exact: string | null = null;
    let normalizedMatch: string | null = null;
    for (const key of Object.keys(attrs)) {
      if (key === specName) {
        exact = key;
        break;
      }
      if (!normalizedMatch && normalizeAttrName(key) === targetNorm) {
        normalizedMatch = key;
      }
    }
    return exact ?? normalizedMatch;
  };

  const allowedAttributesFor = (name?: string | null): DocMetaTypes.AttributeSpec[] => {
    const meta = getElementMeta(name);
    if (!meta || typeof meta !== 'object') return [];
    const attrs = (meta as any).attributes;
    if (!attrs) return [];
    if (Array.isArray(attrs)) {
      return attrs.map((a) => {
        if (typeof a === 'string') return buildAttributeSpec(a, {});
        const rawName = String((a as any)?.name ?? (a as any)?.Name ?? '').trim();
        const specName = rawName || (typeof a === 'string' ? a : '');
        return specName ? buildAttributeSpec(specName, a) : null;
      }).filter(Boolean) as DocMetaTypes.AttributeSpec[];
    }
    if (typeof attrs === 'object') {
      return Object.entries(attrs)
        .map(([k, v]) => buildAttributeSpec(k, v))
        .filter(Boolean) as DocMetaTypes.AttributeSpec[];
    }
    return [];
  };

  setDocTreeContext({
    updateDocAddButtons,
    formatElementLabel,
  });

  setDocMetaContext({
    getElementMeta,
    i18n,
    getDatasetSelectionKind: () => renderState.datasetSelectionKindGlobal,
    getDatasetSelectedVariable: () => renderState.datasetSelectedVariableGlobal,
    docMetaStateByVariable: renderState.docMetaStateByVariable,
    allowedAttributesFor,
    getDocGlobalAttributeSpecs,
    normalizeAttrName,
    resolveAttributeDefault,
  });

  const isDataDscrName = (name?: string | null): boolean => {
    if (!name) return false;
    return normalizeName(String(name)).toLowerCase() === 'datadscr';
  };

  const handleTreeSelect = (nodeId: string, pathIdx?: number[]) => {
    const targetPath = pathIdx && pathIdx.length ? [...pathIdx] : idToPath(nodeId);
    // Update selection state
    const prevSelected = state.selectedId;
    state.selectedId = nodeId;
    state.selectedPath = targetPath;
    updateToolbarButtons(true);
    // When browsing the Codebook tree, bottom Stats/Doc toggle is not applicable
    const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
    const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
    if (statsBtn) statsBtn.disabled = true;
    if (docBtn) docBtn.disabled = true;
    // When a tree node is selected, ensure dataset view is hidden
    const contentArea = document.querySelector('.content') as HTMLElement | null;
    const wasDataset = !!contentArea?.classList.contains('dataset-view');
    hideDatasetView();
    // If we were just leaving dataset view and selection didn't change,
    // avoid re-rendering metadata to prevent visible delay.
    if (wasDataset && prevSelected === nodeId) return;
    renderMetadata();
  };

  let metadataRenderFrame: number | null = null;
  let metadataCoverActive = false;

  const cancelPendingMetadataRender = () => {
    if (metadataRenderFrame !== null) {
      window.cancelAnimationFrame(metadataRenderFrame);
      metadataRenderFrame = null;
    }
  };

  const ensureMetadataCover = () => {
    if (!metadataCoverActive) {
      metadataCoverActive = true;
      cover.addCover(i18n.t('page.main.rendering'));
    }
  };

  const releaseMetadataCover = () => {
    if (metadataCoverActive) {
      metadataCoverActive = false;
      cover.removeCover();
    }
  };

  const parseUriList = (raw: string | undefined): string | null => {
    if (!raw) return null;
    const lines = raw.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
    const first = lines.find((line) => /^file:\/\//i.test(line));
    if (!first) return null;
    try {
      const uri = new URL(first);
      if (process.platform === 'win32') {
        const pathname = uri.pathname?.replace(/^\//, '') ?? '';
        return decodeURI(pathname.replace(/\//g, path.sep));
      }
      return decodeURI(uri.pathname);
    } catch {
      return null;
    }
  };

  const sendFileToMain = async (file: File) => {
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      await invokeTypedMain(IpcInvoke.loadDroppedFile, file.name, buffer);
    } catch (error) {
      console.error('[Drop] failed to send file to main', error);
    }
  };

  const dispatchFileLoad = async (files: FileList | null | undefined, event?: DragEvent) => {
    // If metadata is already present, ignore drops (drop-area is hidden)
    if (renderState.metaArea && renderState.metaArea.classList.contains('has-metadata')) return;
    // console.log('[Drop] dispatchFileLoad called', files);

    // 1) Prefer a file:// URI from the drag payload (works even when File.path is missing)
    const uriList = event?.dataTransfer?.getData('text/uri-list') || event?.dataTransfer?.getData('text/plain');
    const uriPath = parseUriList(uriList);
    // console.log('[Drop] uri-list payload', uriList, 'parsed path', uriPath);
    if (uriPath) {
      coms.sendTo('main', 'loadFile', uriPath);
      return;
    }

    // 2) Fall back to the File object's path if present
    if (!files || files.length === 0) {
      return; // nothing else usable
    }
    const file = files[0];
    const filePath = (file as File & { path?: string }).path;
    if (typeof filePath === 'string' && filePath) {
      coms.sendTo('main', 'loadFile', filePath);
      return;
    }

    // 3) Final fallback: send the bytes to main to be written to a temp file
    await sendFileToMain(file);
  };

  let dragDepth = 0;
  let ddiElementsHydrated = false;
  let ddiElementsLoadPromise: Promise<void> | null = null;
  const setDragHighlight = (active: boolean) => {
    if (!dropTarget) return;
    if (active && !dropTarget.classList.contains('is-dragover')) {
      dropTarget.classList.add('is-dragover');
    } else if (!active && dropTarget.classList.contains('is-dragover')) {
      dropTarget.classList.remove('is-dragover');
    }
  };

  if (dropTarget) {
    const pulse = dropTarget.querySelector('.pulse-icon') as HTMLElement | null;
    if (pulse) {
      pulse.tabIndex = 0;
      const triggerLoadDialog = () => { coms.sendTo('main', 'openLoadDialog'); };
      pulse.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); triggerLoadDialog(); });
      pulse.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); triggerLoadDialog(); }
      });
    }

      dropTarget.addEventListener('dragover', (event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      });

      dropTarget.addEventListener('dragenter', (event) => {
        dragDepth += 1;
        setDragHighlight(true);
        event.preventDefault();
      });

      dropTarget.addEventListener('dragleave', (event) => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) setDragHighlight(false);
        event.preventDefault();
      });
      dropTarget.addEventListener('drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        dragDepth = 0;
        setDragHighlight(false);
        void dispatchFileLoad(event.dataTransfer?.files ?? null, event);
      });
  }

  window.addEventListener('dragover', (event) => {
    event.preventDefault();
  });

  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    setDragHighlight(false);
    console.log('[Drop] window drop', event.target, event.dataTransfer);
    console.log('[Drop] drop types', event.dataTransfer?.types);
    void dispatchFileLoad(event.dataTransfer?.files ?? null, event);
  });

  const render = (rootJson: unknown) => {
    if (!rootJson) return;
    let expandNamePath: string[] | null = null;
    let expandIdxPath: number[] | null = null;
    state.lastPayload = rootJson as JsonValue;
    let treeRoot: NormNode | null = null;
    let incrementalUpdate = false;
    // Payload may be wrapped { book, expandPath }
    if (state.lastPayload && typeof state.lastPayload === 'object') {
      const obj = state.lastPayload as any;
      if (obj.book) {
        incrementalUpdate = true;
        treeRoot = (obj.book.codeBook || obj.book.Codebook || obj.book) as NormNode;
        if (Array.isArray(obj.expandPath)) {
          expandNamePath = obj.expandPath.filter((n: any) => typeof n === 'string') as string[];
        }
        if (Array.isArray(obj.expandIdx)) {
          expandIdxPath = obj.expandIdx.filter((n: any) => Number.isInteger(n)) as number[];
        }
      } else {
        treeRoot = (obj.codeBook || obj.Codebook || obj) as NormNode;
      }
    }
    if (renderState.DEBUG_LABELS) {
      try {
        console.log('[Labels] render() payload keys:', typeof state.lastPayload === 'object' && state.lastPayload ? Object.keys(state.lastPayload as any) : '(not object)');
      } catch {}
    }
    if (!treeRoot) {
      if (renderState.metaArea) renderState.metaArea.classList.remove('has-metadata');
      return;
    }
    if (renderState.metaArea) { renderState.metaArea.classList.add('has-metadata'); }
    // Inspect root flag to determine if dataset is missing
    try {
      const flag = (treeRoot as any)?.dataset_missing;
      state.datasetMissing = flag === true;
    } catch { state.datasetMissing = false; }
    // Expose globally so Documentation can adjust read-only behavior.
    try { (renderState as any).datasetMissingGlobal = !!state.datasetMissing; } catch {}
    // For full loads (initial or new codebook), reset dataset/variable state.
    // For incremental codebook updates (e.g., inserting elements), preserve it.
    if (!incrementalUpdate) {
      resetVariableCache();
      hideDatasetView();
      // Start variable metadata prefetch immediately after a full codebook load
      // so the Variables view is likely ready by the time users click it.
      if (!state.datasetMissing && !renderState.varsPrefetchPromise) {
        renderState.varsPrefetchPromise = (async () => {
          try {
            // Fast prefetch path: get all names first so Variables can render immediately.
            const names: unknown = await invokeTypedMain(IpcInvoke.variableNames);
            const arr = Array.isArray(names) ? (names as string[]) : [];
            const variables = arr.map((name) => ({ name: String(name) }));
            renderState.cachedVariableMetadataGlobal = [...variables];
            // Hot-hydrate first visible rows in background so opening Variables
            // shows metadata immediately for the top entries.
            const warmCount = Math.min(20, arr.length);
            if (warmCount > 0) {
              void (async () => {
                try {
                  const warmNames = arr.slice(0, warmCount).map((x) => String(x ?? '')).filter(Boolean);
                  const rows: unknown = await invokeTypedMain(IpcInvoke.variableMetaBatch, warmNames);
                  const byName = new Map<string, Record<string, unknown>>();
                  if (Array.isArray(rows)) {
                    for (const row of rows) {
                      if (!row || typeof row !== 'object') continue;
                      const nm = String((row as any).name ?? '');
                      if (!nm) continue;
                      byName.set(nm, row as Record<string, unknown>);
                    }
                  }
                  if (!byName.size) return;
                  const current = Array.isArray(renderState.cachedVariableMetadataGlobal)
                    ? (renderState.cachedVariableMetadataGlobal as Array<Record<string, unknown>>)
                    : [];
                  renderState.cachedVariableMetadataGlobal = current.map((row) => {
                    const name = typeof row?.name === 'string' ? row.name : '';
                    if (!name || !byName.has(name)) return row;
                    return { ...row, ...byName.get(name)! };
                  });
                } catch {
                  // Best effort warm-hydration only.
                }
              })();
            }
            // Prime full XML fragments in 20-row batches during idle periods.
            void (async () => {
              try {
                let queue = [...arr];
                const BATCH = 20;
                const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
                while (queue.length) {
                  const chunk = queue.slice(0, BATCH);
                  queue = queue.slice(BATCH);
                  const res = await invokeTypedMain(IpcInvoke.primeVariableFragmentsBatch, chunk);
                  const rem = Array.isArray(res?.remaining) ? (res.remaining as string[]) : [];
                  if (rem.length) {
                    // Foreground statistics should take priority, but background priming should resume promptly.
                    queue = [...rem, ...queue];
                    await sleep(res?.deferred === 'foreground' ? 100 : 1200);
                  } else {
                    await sleep(50);
                  }
                }
              } catch {
                // Best effort background priming only.
              }
            })();
          } catch {
            // Best effort prefetch only.
          } finally {
            renderState.varsPrefetchPromise = null;
          }
        })();
      }
    }
    const prevSnap = container ? treeUiState.get(container) : null;
    state.treeRoot = treeRoot;
    // Preserve previous selection; if we have an expand path, select the leaf
    let initialSelectedId: string | null = prevSnap?.selectedId ?? state.selectedId ?? 'root';
    let expandIds: string[] = [];
    if (expandIdxPath && expandIdxPath.length) {
      const id = 'root' + expandIdxPath.map((i) => `.${i}`).join('');
      const parts = id.split('.');
      const agg: string[] = [];
      for (let i = 1; i <= parts.length; i++) {
        agg.push(parts.slice(0, i).join('.'));
      }
      expandIds = agg;
      initialSelectedId = id;
    } else if (expandNamePath && expandNamePath.length) {
      const namePathToId = (root: NormNode, names: string[]): string | null => {
        let cur = root;
        const idxs: number[] = [];
        for (const nm of names) {
          const kids = Array.isArray(cur.children) ? cur.children : [];
          const idx = kids.findIndex((k) => k && k.name === nm);
          if (idx < 0) return null;
          idxs.push(idx);
          cur = kids[idx];
        }
        return 'root' + idxs.map((i) => `.${i}`).join('');
      };
      const id = namePathToId(treeRoot, expandNamePath);
      if (id) {
        const parts = id.split('.');
        const agg: string[] = [];
        for (let i = 1; i <= parts.length; i++) {
          agg.push(parts.slice(0, i).join('.'));
        }
        expandIds = agg;
        initialSelectedId = id;
      }
    }
    state.selectedId = initialSelectedId || 'root';
    state.selectedPath = idToPath(state.selectedId);
    if (renderState.DEBUG_LABELS) {
      try {
        console.log('[Labels] render() mode=', state.mode, 'titles.size=', state.elements ? Object.keys(state.elements).length : 0, 'root=', treeRoot?.name);
      } catch {}
    }
    const treeData = normToTree(treeRoot, state.elements, state.mode, 'root', []);
    lastTreeData = treeData;
    if (container) {
      const prevExpanded = prevSnap?.expanded ? new Set(prevSnap.expanded) : new Set<string>(['root']);
      expandIds.forEach((id) => prevExpanded.add(id));
      treeUiState.set(container, {
        expanded: prevExpanded,
        focusedId: prevSnap?.focusedId ?? state.selectedId ?? 'root',
        selectedId: state.selectedId ?? 'root',
        dataset: incrementalUpdate ? prevSnap?.dataset : undefined,
      });
    }
    mountAriaTree(container, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
    updateToolbarButtons(true);
    renderMetadata();
  };

  // 1) Try immediate fetch
  // Fetch initial label mode from main
  invokeTypedMain(IpcInvoke.getTreeLabelMode).then((mode) => {
    if (mode === 'name' || mode === 'title' || mode === 'both') state.mode = mode;
  }).catch(() => {});

  // 1) Try immediate fetch of the last loaded codebook
  invokeTypedMain(IpcInvoke.getXmlCodebook).then((book) => { if (book) { if (renderState.DEBUG_LABELS) console.log('[Labels] got xmlcodebook'); render(book); } else { if (renderState.DEBUG_LABELS) console.log('[Labels] no xmlcodebook'); } }).catch((e) => { if (renderState.DEBUG_LABELS) console.log('[Labels] get-xmlcodebook error', e); });

  // Fetch DDI elements map used for labeling
  const applyElements = (elements: unknown) => {
    if (renderState.DEBUG_LABELS) console.log('[Labels] elements type=', typeof elements);
    if (!elements || typeof elements !== 'object') return;
    const rawFlat: { [k: string]: any } = {};

    const getChildren = (obj: any): any[] => {
      const c = obj?.children ?? obj?.Children ?? obj?.subelements ?? obj?.Subelements ?? obj?.subElements ?? obj?.elements ?? obj?.Elements;
      if (!c) return [];
      if (Array.isArray(c)) return c;
      if (typeof c === 'object') return Object.entries(c).map(([k, v]) => ({ __name: k, ...((typeof v === 'object') ? v as any : { title: String(v) }) }));
      return [];
    };

    const visitEntry = (name: string, meta: any) => {
      const key = normalizeName(name);
      if (meta && typeof meta === 'object') {
        rawFlat[key] = meta;
        const kids = getChildren(meta);
        for (const child of kids) {
          const childName = (child && typeof child === 'object' && '__name' in child) ? (child as any).__name : (child?.name || child?.Name || '');
          if (childName) visitEntry(String(childName), child);
        }
      } else if (typeof meta === 'string') {
        if (!rawFlat[key]) rawFlat[key] = { title: meta };
      }
    };

    for (const [k, v] of Object.entries(elements as Record<string, unknown>)) visitEntry(String(k), v);

    state.rawElements = rawFlat as RawElements;
    ddiElementsHydrated = true;
    setDocRepeatableElements(rawFlat);
    rebuildElementTitles();
    if (renderState.DEBUG_LABELS && state.elements) {
      const sampleKeys = Object.keys(state.elements).slice(0, 12);
      console.log('[Labels] titles count=', Object.keys(state.elements).length, 'sample=', sampleKeys.map(k => `${k}=${state.elements?.[k]}`));
    }
    rerenderTreeWithElements();
    // In production builds, DDI elements may arrive after Documentation was already opened.
    // Refresh the var-doc subtree once repeatable metadata is ready so placeholder positions
    // are stable before first edit (prevents "jump on first content edit").
    try {
      if (
        isDocLayoutInitialized() &&
        isDocTabActive() &&
        renderState.datasetSelectionKindGlobal === 'variable' &&
        !!renderState.datasetSelectedVariableGlobal
      ) {
        coms.send('docVarChanged');
      }
    } catch {}
  };
  const ensureDdiElementsLoaded = async (): Promise<void> => {
    if (ddiElementsHydrated) return;
    if (ddiElementsLoadPromise) {
      await ddiElementsLoadPromise;
      return;
    }
    ddiElementsLoadPromise = (async () => {
      try {
        const elements = await invokeTypedMain(IpcInvoke.ddiElements);
        applyElements(elements);
      } catch {}
    })();
    try {
      await ddiElementsLoadPromise;
    } finally {
      ddiElementsLoadPromise = null;
    }
  };
  if (renderState.DEBUG_LABELS) console.log('[Labels] fetching DDI elements...');
  invokeTypedMain(IpcInvoke.ddiElements).then((elements) => applyElements(elements)).catch(() => {});
  // Fetch global attribute specs (shared across elements, excluding root codeBook)
  invokeTypedMain(IpcInvoke.ddiGlobalAttributes).then((globals) => {
    if (globals && typeof globals === 'object') {
      state.globalAttributes = globals as Record<string, any>;
      try {
        if (isDocLayoutInitialized() && isDocTabActive()) {
          ensureDocLayout();
          renderDocMeta(getDocSelectedElementName() || 'var');
        }
      } catch {}
    }
  }).catch(() => {});
  // Fetch monolingual flag (xml:lang on root codeBook)
  invokeTypedMain(IpcInvoke.monolangGet).then((flag) => {
    state.monolang = flag === true;
    rerenderTreeWithElements();
  }).catch(() => {});
  // Also react to a broadcast once main finishes boot and computes elements
  coms.on('ddi-elements', (elements: unknown) => applyElements(elements));
  // React to broadcast of global attribute specs
  coms.on('ddi-global-attributes', (globals: unknown) => {
    if (globals && typeof globals === 'object') {
      state.globalAttributes = globals as Record<string, any>;
      rerenderTreeWithElements();
      try {
        if (isDocLayoutInitialized() && isDocTabActive()) {
          ensureDocLayout();
          renderDocMeta(getDocSelectedElementName() || 'var');
        }
      } catch {}
    }
  });

  // React to monolang flag changes from main (root xml:lang toggled)
  onMain(IpcEvent.monolangChanged, (_e, flag: unknown) => {
    state.monolang = flag === true;
    rerenderTreeWithElements();
    // Also refresh variable-level documentation metadata so global attributes
    // (including xml:lang) appear/disappear consistently with the main tree.
    try {
      if (isDocTabActive()) {
        ensureDocLayout();
        const selectedName = getDocSelectedElementName();
        if (selectedName) {
          renderDocMeta(selectedName);
        }
      }
    } catch {}
  });

  // 2) Also listen for a later broadcast
  coms.on('xmlcodebook', (book: unknown) => render(book));

  // Reset to a new, empty document: hide metadata, show drop overlay, clear tree
  coms.on('newDocument', () => {
    try {
      state.lastPayload = null;
      state.treeRoot = null;
      state.selectedId = 'root';
      state.selectedPath = [];
      state.datasetMissing = false;
      try { (renderState as any).datasetMissingGlobal = false; } catch {}
      if (renderState.metaContent) renderState.metaContent.innerHTML = '';
      const variableAreaEl = document.getElementById('variableArea') as HTMLElement | null;
      if (variableAreaEl) variableAreaEl.innerHTML = '';
      const statsAreaEl = document.getElementById('statsArea') as HTMLElement | null;
      if (statsAreaEl) statsAreaEl.innerHTML = '';
      if (renderState.metaArea) { renderState.metaArea.classList.remove('has-metadata'); }
      const contentArea = document.querySelector('.content') as HTMLElement | null;
      hideDatasetView();
      renderLabelsArea(null, undefined);
      renderStatsArea(null, undefined);
      // Reset doc layout so we don't show stale documentation from previous file
      resetDocLayout();
      setDocSelectedElementName(null);
      setDocSelectedPath(null);
      if (renderState.docArea) {
        renderState.docArea.innerHTML = '';
        renderState.docArea.classList.remove('is-active');
        try { renderDocPlaceholder(); } catch {}
      }
      if (renderState.statsArea) renderState.statsArea.classList.add('is-active');
      // Clear tree UI entirely (tree list + dataset indicator)
      const tw = document.querySelector('.tree-wrapper') as HTMLElement | null;
      if (tw) tw.innerHTML = '';
      // Drop any preserved tree UI state so the next codebook starts clean
      if (container) treeUiState.delete(container);
      updateToolbarButtons(false);
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) { statsBtn.disabled = true; statsBtn.classList.add('is-active'); }
      if (docBtn) { docBtn.disabled = true; docBtn.classList.remove('is-active'); }
      Object.keys(renderState.docMetaStateByVariable).forEach((k) => { delete renderState.docMetaStateByVariable[k]; });
      Object.keys(renderState.metaUiStateByPath).forEach((k) => { delete renderState.metaUiStateByPath[k]; });
    } catch {}
  });

  // React to Tree Label Mode changes from Settings menu
  coms.on(IpcEvent.treeLabelModeChanged, (mode: unknown) => {
    const m = String(mode);
    if (m === 'name' || m === 'title' || m === 'both') {
      if (renderState.DEBUG_LABELS) console.log('[Labels] treeLabelModeChanged ->', m);
      state.mode = m;
      rerenderTreeWithElements(); // preserve expansion when switching label mode
      if (isDocLayoutInitialized()) {
        const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
        if (docTreeRoot) renderDocTree(docTreeRoot);
      }
    }
  });

  coms.on('docInsertVarElement', async (payload: unknown) => {
    try {
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const name = typeof obj.name === 'string' ? obj.name : '';
      if (!name) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || !renderState.datasetSelectedVariableGlobal) return;
      const rootNode = getCurrentDocTreeRoot();

      // Preserve Documentation scroll position while inserting + rerendering.
      preserveDocScroll();

      const insertMode = typeof obj.insertMode === 'string' ? String(obj.insertMode) : null;
      const includeContent = Boolean(obj.includeContent);
      const pickedAttrs = Array.isArray(obj.attrs)
        ? (obj.attrs as unknown[]).filter((s) => typeof s === 'string') as string[]
        : [];
      const explicitParentIdxPath = Array.isArray(obj.parentIdxPath)
        ? (obj.parentIdxPath as unknown[]).filter((n) => Number.isInteger(n)) as number[]
        : null;
      const path = (insertMode && insertMode.toLowerCase() === 'child')
        ? null
        : (Array.isArray(obj.path)
        ? (obj.path as unknown[]).filter((s) => typeof s === 'string') as string[]
        : null);
      let insertedPath: number[] | null = null;
      let parentIdxPathForInsert: number[] | null = null;
      if (path && path.length >= 1) {
        // Use the explicit lineage from the picker (e.g. ['var','qstn','backward'])
        const lineage = [...path];
        let node = rootNode;
        const idxPath: number[] = [];
        // Skip first segment (local root, e.g. "var")
        for (let i = 1; i < lineage.length; i += 1) {
          const seg = lineage[i];
          const isLeaf = i === lineage.length - 1;
          const normSeg = normalizeName(seg);
          if (!node.children) node.children = [];
          const kids = node.children;
          const existingIdx = kids.findIndex((c: DocTreeTypes.DocTreeNode) => normalizeName(c.name).toLowerCase() === normSeg.toLowerCase());
          if (existingIdx >= 0 && !isLeaf) {
            node = kids[existingIdx];
            idxPath.push(existingIdx);
            continue;
          }
          // Determine insertion index based on allowed DDI child order
          const allowed = allowedChildrenFor(node.name);
          let insertAt = kids.length;
          if (Array.isArray(allowed) && allowed.length) {
            const normAllowed = allowed.map((n) => normalizeName(n).toLowerCase());
            const targetIdx = normAllowed.indexOf(normSeg.toLowerCase());
            if (targetIdx >= 0) {
              for (let j = 0; j < kids.length; j += 1) {
                const existingName = kids[j].name;
                const existingIdx = normAllowed.indexOf(normalizeName(existingName).toLowerCase());
                if (existingIdx >= 0 && existingIdx > targetIdx) {
                  insertAt = j;
                  break;
                }
              }
            }
          }
          const repeatable = isRepeatable(normSeg);
          if (existingIdx >= 0 && !repeatable) {
            node = kids[existingIdx];
            idxPath.push(existingIdx);
          } else {
            const newNode: DocTreeTypes.DocTreeNode = isLeaf ? { name: seg } : { name: seg, children: [] };
            kids.splice(isLeaf || existingIdx === -1 ? insertAt : existingIdx + 1, 0, newNode);
            const idx = isLeaf || existingIdx === -1 ? insertAt : existingIdx + 1;
            node = newNode;
            idxPath.push(idx);
          }
        }
        insertedPath = idxPath;
      } else {
        // Fallback:
        // - insertMode=child: attach under the currently selected doc element (or root var)
        // - insertMode=element (or unknown): attach under root var
        const normName = normalizeName(name);
        const repeatable = isRepeatable(normName);
        const selectedPath = getDocSelectedPath();

        let parentNode: any = rootNode;
        let parentIdxPath: number[] = [];
        // Prefer the explicit parent path from the picker (stable even if selection changes).
        if (insertMode && insertMode.toLowerCase() === 'child' && explicitParentIdxPath) {
          const loc = getDocLocationByPath(rootNode, explicitParentIdxPath);
          if (loc && loc.node) {
            parentNode = loc.node;
            parentIdxPath = [...explicitParentIdxPath];
          }
        } else if (insertMode && insertMode.toLowerCase() === 'child' && selectedPath) {
          const loc = getDocLocationByPath(rootNode, selectedPath);
          if (loc && loc.node) {
            parentNode = loc.node;
            parentIdxPath = [...selectedPath];
          }
        }
        parentIdxPathForInsert = [...parentIdxPath];

        if (!parentNode.children) parentNode.children = [];
        const kids = parentNode.children as DocTreeTypes.DocTreeNode[];
        const normChild = normName.toLowerCase();
        const allowed = allowedChildrenFor(parentNode.name);
        const normAllowed = Array.isArray(allowed) ? allowed.map((n) => normalizeName(n).toLowerCase()) : [];
        let insertAt = kids.length;
        if (normAllowed.length) {
          const targetIdx = normAllowed.indexOf(normChild);
          if (targetIdx >= 0) {
            for (let j = 0; j < kids.length; j += 1) {
              const existingName = kids[j].name;
              const existingIdx = normAllowed.indexOf(normalizeName(existingName).toLowerCase());
              if (existingIdx >= 0 && existingIdx > targetIdx) {
                insertAt = j;
                break;
              }
            }
          }
        }
        const existingIdx = kids.findIndex((c) => normalizeName(c.name).toLowerCase() === normChild);
        if (existingIdx >= 0 && !repeatable) {
          insertedPath = [...parentIdxPath, existingIdx];
        } else {
          const newNode: DocTreeTypes.DocTreeNode = { name };
          // Apply picker-provided defaults: selected attributes get enabled, but content remains a UI toggle.
          if (pickedAttrs.length) {
            (newNode as any).mp = (newNode as any).mp || {};
            (newNode as any).mp.materialized = false;
            (newNode as any).mp.attrs = (newNode as any).mp.attrs || {};
            (newNode as any).mp.attrValues = (newNode as any).mp.attrValues || {};
            (newNode as any).mp.hasTextNode = false;
            pickedAttrs.forEach((k) => {
              const key = String(k || '').trim();
              if (!key) return;
              (newNode as any).mp.attrs[key] = true;
              (newNode as any).mp.attrValues[key] = (newNode as any).mp.attrValues[key] ?? '';
            });
          }
          kids.splice(insertAt, 0, newNode);
          insertedPath = [...parentIdxPath, insertAt];
        }
      }
      if (insertedPath) {
        setDocSelectedElementName(name);
        setDocSelectedPath(insertedPath);

        // If the picker asked for editable content, persist the toggle in per-variable docMeta state.
        // (We don't force mp.content=true until content is actually written to XML.)
        if (includeContent) {
          try {
            const varName = String(renderState.datasetSelectedVariableGlobal || '');
            const varKey = varName ? varName : '__default__';
            const bucket = (renderState.docMetaStateByVariable[varKey] ||= {});
            const pathKey = insertedPath.length ? insertedPath.join('/') : '';
            const metaKey = `${name}|${pathKey}`;
            bucket[metaKey] = {
              ...(bucket[metaKey] || {}),
              hasContent: true,
              content: (bucket[metaKey] && typeof (bucket[metaKey] as any).content === 'string') ? (bucket[metaKey] as any).content : '',
              attrs: (bucket[metaKey] && (bucket[metaKey] as any).attrs) ? (bucket[metaKey] as any).attrs : {},
            } as any;
          } catch {}
        }

        // Persist child insertions immediately so subsequent edits get stable XPaths.
        try {
          if (insertMode && insertMode.toLowerCase() === 'child') {
            const parentXpath = docIdxPathToRelXpath(rootNode, parentIdxPathForInsert || []) || 'var';
            const withNode: any = { name };
            if (pickedAttrs.length) {
              withNode.attrs = Object.fromEntries(pickedAttrs.map((k) => [k, '']));
            }
            setUiBusy(true);
            try {
              const res = await applyDocVarCmd({ op: 'addChildren', xpath: parentXpath, with: withNode });
              if (!res || typeof res !== 'object' || (res as any).ok !== true) {
                try { showMessage('error', 'Add Child Failed', (res as any)?.error || (res as any)?.reason || 'apply failed'); } catch {}
              } else {
                // Update labels-area from the updated <var> XML (best-effort).
                try {
                  const varName = String(renderState.datasetSelectedVariableGlobal || '');
                  const xml = typeof (res as any).xml === 'string' ? String((res as any).xml) : '';
                  if (varName && xml && renderState.labelsState.currentVar === varName) {
                    const cats = extractVariableCategoriesFromVarXml(xml);
                    renderLabelsArea(varName, cats);
                  }
                } catch {}
              }
            } finally {
              setUiBusy(false);
            }
          }
        } catch {}

        // Special case: catStat content is normally read-only (dataset-derived), but for a newly
        // added category that has no data counterpart we still want a sensible default.
        try {
          const loc = getDocLocationByPath(rootNode, insertedPath);
          const n: any = loc?.node;
          if (n && normalizeName(String(n.name || '')).toLowerCase() === 'catstat') {
            if (!n.mp) n.mp = {};
            if (!n.mp.attrs) n.mp.attrs = {};
            if (!n.mp.attrValues) n.mp.attrValues = {};
            n.mp.materialized = true;
            n.mp.content = true;
            if (typeof n.mp.text !== 'string' || !String(n.mp.text).trim()) n.mp.text = '0';
            if (!n.mp.attrs.type) {
              n.mp.attrs.type = true;
              n.mp.attrValues.type = n.mp.attrValues.type || 'freq';
            }
          }
        } catch {}
      }
      const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
      if (docTreeRoot) renderDocTree(docTreeRoot);
      try { renderDocMeta(getDocSelectedElementName() || 'var'); } catch {}
      void syncCurrentVariableDocState();

      restoreDocScroll();
    } catch {}
  });

  coms.on('docVarChanged', () => {
    // Async: we must rebuild the tree before rendering, otherwise users see the default skeleton.
    void (async () => {
      try {
        if (!isDocLayoutInitialized()) return;
        await ensureDdiElementsLoaded();
        const varName = renderState.datasetSelectedVariableGlobal;
        const key = renderState.datasetSelectionKindGlobal === 'variable' && varName ? String(varName) : '__default__';
        const prevVarName = (renderState as any).lastDocVarName as string | undefined;
        const sameVar = !!(varName && prevVarName && String(prevVarName) === String(varName));
        // Preserve scroll only when refreshing the same variable (e.g. after edits).
        if (sameVar) {
          try {
            const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
            const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
            const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
            const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
            renderState.pendingDocScrollRestore = {
              top: topEl?.scrollTop ?? 0,
              desc: descEl?.scrollTop ?? 0,
              right: rightEl?.scrollTop ?? 0,
              tree: treeEl?.scrollTop ?? 0,
            };
          } catch {
            renderState.pendingDocScrollRestore = null;
          }
        } else {
          renderState.pendingDocScrollRestore = null;
        }

        if (renderState.datasetSelectionKindGlobal === 'variable' && varName) {
          try {
            const res = await invokeTypedMain(IpcInvoke.variableXmlFragment, String(varName));
            if (res && typeof res === 'object' && (res as any).ok === true) {
              const xml = String((res as any).xml ?? '');
              const xmlns = String((res as any).xmlns ?? '');
              if (xml) setDocTreeForVariable(String(varName), buildDocTreeFromVarXml(xml, xmlns));
            }
          } catch {}
        }

        (renderState as any).lastDocVarKey = key;
        (renderState as any).lastDocVarName = (renderState.datasetSelectionKindGlobal === 'variable' && varName) ? String(varName) : undefined;

        // When switching to a different variable, default selection in the documentation tree to "var".
        // When refreshing the same variable (e.g. labels edits), keep current selection if possible.
        if (!sameVar) {
          setDocSelectedElementName('var');
          setDocSelectedPath([]);
        }
        const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
        if (docTreeRoot) renderDocTree(docTreeRoot);
        renderDocMeta(getDocSelectedElementName() || 'var');
        updateDocAddButtons();
        void syncCurrentVariableDocState();

        // Restore scroll after the re-render settles.
        const pending = renderState.pendingDocScrollRestore;
        if (pending) {
          const restore = () => {
            try {
              const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
              const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
              const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
              const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
              if (topEl) topEl.scrollTop = pending.top;
              if (descEl) descEl.scrollTop = pending.desc;
              if (rightEl) rightEl.scrollTop = pending.right;
              if (treeEl) treeEl.scrollTop = pending.tree;
            } catch {}
            // Clear after restoring so normal selection clicks reset scroll as before.
            renderState.pendingDocScrollRestore = null;
          };
          // Double-rAF so layout + scrollHeight are stable.
          requestAnimationFrame(() => requestAnimationFrame(() => restore()));
        }
      } catch {}
    })();
  });

  // Fast path: when editing value labels in Labels area, patch the in-memory Documentation tree
  // immediately so users see the change without waiting for the backend debounce/apply roundtrip.
  coms.on('docPatchVariableCategories', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;

      // Preserve scroll while we patch + rerender tree labels.
      try {
        const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
        const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
        const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
        const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
        renderState.pendingDocScrollRestore = {
          top: topEl?.scrollTop ?? 0,
          desc: descEl?.scrollTop ?? 0,
          right: rightEl?.scrollTop ?? 0,
          tree: treeEl?.scrollTop ?? 0,
        };
      } catch {
        renderState.pendingDocScrollRestore = null;
      }

      const p = (obj.payload && typeof obj.payload === 'object') ? obj.payload as any : null;
      if (!p) return;
      const valuesRaw = Array.isArray(p.values) ? p.values : [];
      const labelsRaw = Array.isArray(p.labels) ? p.labels : [];
      const missingRaw = Array.isArray(p.missing_values) ? p.missing_values : [];
      const missingSet = new Set(missingRaw.map((v: any) => String(v ?? '').trim()).filter(Boolean));

      const map = new Map<string, { label: string; missing: boolean }>();
      const n = Math.max(valuesRaw.length, labelsRaw.length);
      for (let i = 0; i < n; i += 1) {
        const v = String(valuesRaw[i] ?? '').trim();
        if (!v) continue;
        const l = String(labelsRaw[i] ?? '');
        map.set(v, { label: l, missing: missingSet.has(v) });
      }

      const rootNode = getCurrentDocTreeRoot();
      const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
      const childByName = (node: any, name: string) => {
        const kids = Array.isArray(node?.children) ? node.children : [];
        const key = norm(name);
        return kids.find((c: any) => c && norm(c.name) === key) ?? null;
      };

      const cats = Array.isArray(rootNode.children) ? rootNode.children.filter((c) => c && norm(c.name) === 'catgry') : [];
      cats.forEach((cg: any) => {
        const cv = childByName(cg, 'catValu');
        const v = cv?.mp?.text !== undefined ? String(cv.mp.text).trim() : '';
        if (!v) return;
        const entry = map.get(v);
        if (!entry) return;
        const lab = childByName(cg, 'labl');
        if (lab) {
          if (!lab.mp) lab.mp = {};
          lab.mp.materialized = true;
          lab.mp.content = true;
          lab.mp.text = entry.label;
        }
        if (!cg.mp) cg.mp = {};
        if (!cg.mp.attrValues) cg.mp.attrValues = {};
        if (!cg.mp.attrs) cg.mp.attrs = {};
        if (entry.missing) {
          cg.mp.attrValues.missing = 'Y';
          cg.mp.attrs.missing = true;
        } else {
          delete cg.mp.attrValues.missing;
          delete cg.mp.attrs.missing;
        }
      });

      // Patch invalrng range min/max if present in the Labels editor.
      try {
        const mr = p.missing_range;
        if (mr && typeof mr === 'object') {
          const mn = String((mr as any).min ?? '').trim();
          const mx = String((mr as any).max ?? '').trim();
          const inval = childByName(rootNode, 'invalrng');
          const range = inval ? childByName(inval, 'range') : null;
          if (range) {
            if (!range.mp) range.mp = {};
            if (!range.mp.attrValues) range.mp.attrValues = {};
            if (!range.mp.attrs) range.mp.attrs = {};
            if (mn) { range.mp.attrValues.min = mn; range.mp.attrs.min = true; }
            if (mx) { range.mp.attrValues.max = mx; range.mp.attrs.max = true; }
          }
        }
      } catch {}

      // If the currently selected Documentation node is the catgry/labl we're patching, re-render
      // docMeta so its textarea updates immediately (without changing selection/scroll).
      try {
        const selName = getDocSelectedElementName();
        const selPath = getDocSelectedPath();
        if (selName && selPath && norm(selName) === 'labl') {
          let parent: any = null;
          let cursor: any = rootNode;
          for (const idx of selPath) {
            if (!cursor || !Array.isArray(cursor.children) || idx < 0 || idx >= cursor.children.length) { cursor = null; break; }
            parent = cursor;
            cursor = cursor.children[idx];
          }
          if (cursor && parent && norm(parent.name) === 'catgry') {
            const cv = childByName(parent, 'catValu');
            const v = cv?.mp?.text !== undefined ? String(cv.mp.text).trim() : '';
            if (v && map.has(v)) {
              renderDocMeta(selName);
            }
          }
        }
      } catch {}

      // Update the visible Documentation tree labels immediately (no backend wait).
      try {
        const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
        if (docTreeRoot) renderDocTree(docTreeRoot);
      } catch {}

      // Restore scroll after the re-render settles.
      const pending = renderState.pendingDocScrollRestore;
      if (pending) {
        const restore = () => {
          try {
            const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
            const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
            const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
            const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
            if (topEl) topEl.scrollTop = pending.top;
            if (descEl) descEl.scrollTop = pending.desc;
            if (rightEl) rightEl.scrollTop = pending.right;
            if (treeEl) treeEl.scrollTop = pending.tree;
          } catch {}
          renderState.pendingDocScrollRestore = null;
        };
        requestAnimationFrame(() => requestAnimationFrame(() => restore()));
      }
    } catch {}
  });

  // Fast path: while typing a variable name in Variables area, mirror it into Documentation var@name.
  coms.on('docPatchVarName', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;
      const nextName = String(obj.name ?? '');

      const rootNode: any = getCurrentDocTreeRoot();
      if (!rootNode.mp) rootNode.mp = {};
      if (!rootNode.mp.attrValues) rootNode.mp.attrValues = {};
      if (!rootNode.mp.attrs) rootNode.mp.attrs = {};
      rootNode.mp.attrValues.name = nextName;
      rootNode.mp.attrs.name = true;

      // Patch docMeta attribute field in-place (if rendered), but don't steal focus.
      try {
        const active = document.activeElement as Element | null;
        const editingThis = !!(
          active &&
          active.closest &&
          active.closest('#docMetaTop') &&
          (active as any).dataset &&
          (active as any).dataset.attrName === 'name'
        );
        if (!editingThis) {
          const el = document.querySelector('#docMetaTop [data-attr-name="name"]') as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null);
          if (el) (el as any).value = nextName;
        }
      } catch {}
    } catch {}
  });

  // Fast path: while typing Decimals in Variables area, mirror it into Documentation var@dcml.
  coms.on('docPatchVarDcml', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;
      const nextDcmlRaw = String(obj.dcml ?? '');
      const nextDcml = String(nextDcmlRaw).trim();

      const rootNode: any = getCurrentDocTreeRoot();
      if (!rootNode.mp) rootNode.mp = {};
      if (!rootNode.mp.attrValues) rootNode.mp.attrValues = {};
      if (!rootNode.mp.attrs) rootNode.mp.attrs = {};

      if (!nextDcml) {
        delete rootNode.mp.attrValues.dcml;
        delete rootNode.mp.attrs.dcml;
      } else {
        rootNode.mp.attrValues.dcml = nextDcml;
        rootNode.mp.attrs.dcml = true;
      }

      // Keep varFormat textual content in sync with width/dec/type for instant UI reflection.
      try {
        const kids = Array.isArray(rootNode.children) ? rootNode.children : [];
        const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
        let vf: any = kids.find((c: any) => c && norm(c.name) === 'varformat');
        if (!vf) {
          vf = { name: 'varFormat', mp: { attrValues: { type: 'numeric' }, attrs: { type: true } }, children: [] };
          kids.push(vf);
          rootNode.children = kids;
        }
        if (!vf.mp) vf.mp = {};
        if (!vf.mp.attrValues) vf.mp.attrValues = {};
        if (!vf.mp.attrs) vf.mp.attrs = {};
        const vt = String(vf.mp.attrValues.type ?? 'numeric').toLowerCase();
        const isDate = String(vf.mp.attrValues.schema ?? '').toLowerCase() === 'iso' || String(vf.mp.attrValues.category ?? '').toLowerCase() === 'date';
        const widthMatch = /^(?:A|F)(\d+)(?:\.(\d+))?$/i.exec(String(vf.mp.text ?? '').trim());
        const width = widthMatch ? String(widthMatch[1] ?? '') : '';
        if (vt === 'character') {
          vf.mp.content = true;
          vf.mp.hasTextNode = true;
          vf.mp.text = width ? `A${width}` : '';
        } else if (isDate) {
          vf.mp.content = true;
          vf.mp.hasTextNode = true;
          vf.mp.text = 'ISO dates';
        } else {
          vf.mp.content = true;
          vf.mp.hasTextNode = true;
          vf.mp.text = width ? `F${width}${nextDcml ? `.${nextDcml}` : ''}` : (nextDcml ? `F0.${nextDcml}` : String(vf.mp.text ?? ''));
        }
      } catch {}

      // Patch docMeta attribute field in-place (if rendered), but don't steal focus.
      try {
        const active = document.activeElement as Element | null;
        const editingThis = !!(
          active &&
          active.closest &&
          active.closest('#docMetaTop') &&
          (active as any).dataset &&
          (active as any).dataset.attrName === 'dcml'
        );
        if (!editingThis) {
          const el = document.querySelector('#docMetaTop [data-attr-name="dcml"]') as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null);
          if (el) (el as any).value = nextDcmlRaw;
        }
      } catch {}
    } catch {}
  });

  // Fast path: while typing Width in Variables area, mirror it into Documentation varFormat content.
  coms.on('docPatchVarWidth', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;
      const nextWidth = String(obj.width ?? '').trim();

      const rootNode: any = getCurrentDocTreeRoot();
      const kids = Array.isArray(rootNode.children) ? rootNode.children : [];
      const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
      let vf: any = kids.find((c: any) => c && norm(c.name) === 'varformat');
      if (!vf) {
        vf = { name: 'varFormat', mp: { attrValues: { type: 'numeric' }, attrs: { type: true } }, children: [] };
        kids.push(vf);
        rootNode.children = kids;
      }
      if (!vf.mp) vf.mp = {};
      if (!vf.mp.attrValues) vf.mp.attrValues = {};
      if (!vf.mp.attrs) vf.mp.attrs = {};
      const vt = String(vf.mp.attrValues.type ?? 'numeric').toLowerCase();
      const isDate = String(vf.mp.attrValues.schema ?? '').toLowerCase() === 'iso' || String(vf.mp.attrValues.category ?? '').toLowerCase() === 'date';
      const dcml = String(rootNode?.mp?.attrValues?.dcml ?? '').trim();
      if (vt === 'character') {
        vf.mp.content = true;
        vf.mp.hasTextNode = true;
        vf.mp.text = nextWidth ? `A${nextWidth}` : '';
      } else if (isDate) {
        vf.mp.content = true;
        vf.mp.hasTextNode = true;
        vf.mp.text = 'ISO dates';
      } else {
        vf.mp.content = true;
        vf.mp.hasTextNode = true;
        vf.mp.text = nextWidth ? `F${nextWidth}${dcml ? `.${dcml}` : ''}` : (dcml ? `F0.${dcml}` : '');
      }

      // Patch docMeta content field in-place when varFormat is selected.
      try {
        const selName = String(getDocSelectedElementName() || '').toLowerCase();
        const selPath = getDocSelectedPath();
        const vfPath = Array.isArray(kids) ? kids.findIndex((c: any) => c && norm(c.name) === 'varformat') : -1;
        const selectedIsVf = selName === 'varformat' && Array.isArray(selPath) && selPath.length === 1 && selPath[0] === vfPath;
        if (selectedIsVf) {
          const ta = document.querySelector('#docMetaTop .meta-leaf-value-grid textarea.form-control') as HTMLTextAreaElement | null;
          if (ta) ta.value = String(vf.mp.text ?? '');
        }
      } catch {}
    } catch {}
  });

  // Fast path: while changing Measure in Variables area, mirror it into Documentation var@nature.
  coms.on('docPatchVarNature', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;
      const raw = String(obj.nature ?? '').trim().toLowerCase();
      const nextNature = ['nominal', 'ordinal', 'interval', 'ratio', 'percent', 'other'].includes(raw) ? raw : '';

      const rootNode: any = getCurrentDocTreeRoot();
      if (!rootNode.mp) rootNode.mp = {};
      if (!rootNode.mp.attrValues) rootNode.mp.attrValues = {};
      if (!rootNode.mp.attrs) rootNode.mp.attrs = {};
      if (!nextNature) {
        delete rootNode.mp.attrValues.nature;
        delete rootNode.mp.attrs.nature;
      } else {
        rootNode.mp.attrValues.nature = nextNature;
        rootNode.mp.attrs.nature = true;
      }

      // Update the visible root var label immediately (keeps UI in sync while typing/changing).
      try {
        const fmt = renderState.docTreeContext?.formatElementLabel
          ? renderState.docTreeContext.formatElementLabel
          : ((n: string) => String(n));
        const rootLabelEl = document.querySelector(
          '#docTreeArea .tree__item[data-doc-path=""] > .tree__row .tree__label-text'
        ) as HTMLElement | null;
        if (rootLabelEl) rootLabelEl.textContent = formatDocTreeNodeLabel(rootNode, fmt);
      } catch {}

      // Patch docMeta attribute field in-place (if rendered), but don't steal focus.
      try {
        const active = document.activeElement as Element | null;
        const editingThis = !!(
          active &&
          active.closest &&
          active.closest('#docMetaTop') &&
          (active as any).dataset &&
          (active as any).dataset.attrName === 'nature'
        );
        if (!editingThis) {
          const el = document.querySelector('#docMetaTop [data-attr-name="nature"]') as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null);
          if (el) {
            (el as any).value = nextNature;
          } else {
            // If the current docMeta panel does not yet show var attributes, re-render it.
            const selName = getDocSelectedElementName();
            const selPath = getDocSelectedPath();
            const isVarRootSelected = !!selName && normalizeName(String(selName || '')).toLowerCase() === 'var' && (!selPath || selPath.length === 0);
            if (isVarRootSelected) renderDocMeta(selName);
          }
        }
      } catch {}
    } catch {}
  });

  // Fast path: while changing Type in Variables area, mirror it into Documentation varFormat@type.
  coms.on('docPatchVarType', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;
      const raw = String(obj.type ?? '').trim().toLowerCase();
      const nextType = (raw === 'string' || raw === 'numeric' || raw === 'date') ? raw : '';
      if (!nextType) return;

      const rootNode: any = getCurrentDocTreeRoot();
      const kids = Array.isArray(rootNode.children) ? rootNode.children : [];
      const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();
      let vf = kids.find((c: any) => c && norm(c.name) === 'varformat');
      if (!vf) {
        vf = { name: 'varFormat', mp: { attrValues: {}, attrs: {} }, children: [] };
        kids.push(vf);
        rootNode.children = kids;
      }
      if (!vf.mp) vf.mp = {};
      if (!vf.mp.attrValues) vf.mp.attrValues = {};
      if (!vf.mp.attrs) vf.mp.attrs = {};
      vf.mp.materialized = true;
      vf.mp.attrs.type = true;
      if (nextType === 'string') {
        vf.mp.attrValues.type = 'character';
        delete vf.mp.attrValues.schema;
        delete vf.mp.attrValues.category;
        delete vf.mp.attrs.schema;
        delete vf.mp.attrs.category;
      } else if (nextType === 'date') {
        vf.mp.attrValues.type = 'numeric';
        vf.mp.attrValues.schema = 'ISO';
        vf.mp.attrValues.category = 'date';
        vf.mp.attrs.schema = true;
        vf.mp.attrs.category = true;
      } else {
        vf.mp.attrValues.type = 'numeric';
        delete vf.mp.attrValues.schema;
        delete vf.mp.attrValues.category;
        delete vf.mp.attrs.schema;
        delete vf.mp.attrs.category;
      }

      // Patch docMeta attribute field in-place (if rendered), but don't steal focus.
      try {
        const active = document.activeElement as Element | null;
        const editingThis = !!(
          active &&
          active.closest &&
          active.closest('#docMetaTop') &&
          (active as any).dataset &&
          (active as any).dataset.attrName === 'type'
        );
        if (!editingThis) {
          const el = document.querySelector('#docMetaTop [data-attr-name="type"]') as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null);
          if (el) (el as any).value = String(vf.mp.attrValues.type ?? '');
        }
      } catch {}
    } catch {}
  });

  // Fast path: while typing a variable label in Variables area, mirror it into Documentation var/labl
  // so docMeta + doc tree label update without waiting for the backend apply.
  coms.on('docPatchVarLabel', (payload: unknown) => {
    try {
      if (!isDocLayoutInitialized() || !isDocTabActive()) return;
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const targetVar = typeof obj.varName === 'string' ? obj.varName : '';
      if (!targetVar) return;
      if (renderState.datasetSelectionKindGlobal !== 'variable' || renderState.datasetSelectedVariableGlobal !== targetVar) return;
      const nextLabel = String(obj.label ?? '');

      const rootNode = getCurrentDocTreeRoot();
      const norm = (s: string) => normalizeName(String(s || '')).toLowerCase();

      // Update direct child <labl> nodes under <var> (variable label).
      const kids = Array.isArray(rootNode.children) ? rootNode.children : [];
      const lablIdxs: number[] = [];
      kids.forEach((c: any, idx: number) => {
        if (c && norm(c.name) === 'labl') lablIdxs.push(idx);
      });
      lablIdxs.forEach((idx) => {
        const node: any = kids[idx];
        if (!node) return;
        if (!node.mp) node.mp = {};
        node.mp.materialized = true;
        node.mp.content = true;
        node.mp.text = nextLabel;
      });

      // Update the visible doc tree label for var/labl nodes even if they're not selected.
      // (Without this, the label only updates after Enter triggers a full docVarChanged rerender.)
      try {
        const fmt = renderState.docTreeContext?.formatElementLabel
          ? renderState.docTreeContext.formatElementLabel
          : ((n: string) => String(n));
        lablIdxs.forEach((idx) => {
          const node: any = kids[idx];
          const labelEl = document.querySelector(
            `#docTreeArea .tree__item[data-doc-path="${CSS.escape(String(idx))}"] > .tree__row .tree__label-text`
          ) as HTMLElement | null;
          if (labelEl && node) labelEl.textContent = formatDocTreeNodeLabel(node, fmt);
        });
      } catch {}

      // If the selected Documentation node is var/labl, update docMeta textarea + selected tree label in-place.
      try {
        const selName = getDocSelectedElementName();
        const selPath = getDocSelectedPath();
        const isVarLabl = selName && selPath && selPath.length === 1 && norm(selName) === 'labl' && lablIdxs.includes(selPath[0]);
        if (isVarLabl) {
          // Update docMeta content textarea (avoid stomping if user is currently editing it).
          try {
            const active = document.activeElement as Element | null;
            const editingDocMeta = !!(active && active.closest && active.closest('#docMetaTop'));
            if (!editingDocMeta) {
              const ta = document.querySelector('#docMetaTop .meta-leaf-value-grid textarea.form-control') as HTMLTextAreaElement | null;
              if (ta) ta.value = nextLabel;
            }
          } catch {}

          // Update selected doc tree row label without full rerender (keeps scroll/caret).
          try {
            const fmt = renderState.docTreeContext?.formatElementLabel
              ? renderState.docTreeContext.formatElementLabel
              : ((n: string) => String(n));
            const node: any = kids[selPath![0]];
            const labelEl = document.querySelector('#docTreeArea .tree__item.is-selected > .tree__row .tree__label-text') as HTMLElement | null;
            if (labelEl && node) labelEl.textContent = formatDocTreeNodeLabel(node, fmt);
          } catch {}
        }
      } catch {}
    } catch {}
  });

  function renderMetadataImpl() {
    if (!renderState.metaArea || !renderState.metaContent || !controlsSlot) return;
    if (!state.treeRoot || !state.selectedId) return;

    const keyPath = state.selectedPath.length ? [...state.selectedPath] : idToPath(state.selectedId);
    const normRoot = state.treeRoot;
    if (!normRoot) return;
    const resolved = resolveNormPath(normRoot, keyPath);
    if (!resolved) return;
    const { parent, index, node, namePath } = resolved;
    if (!node) return;
    if (renderState.AVOID_DATA_DSCR && isDataDscrName(node.name)) return;

    const prevScroll = renderState.metaContent ? renderState.metaContent.scrollTop : 0;
    renderState.metaContent.innerHTML = '';
    controlsSlot.innerHTML = '';

    const pathKey = namePath.join('/');
    const uiState: MetaUiState = renderState.metaUiStateByPath[pathKey] || { contentHeight: undefined, attrs: {} };
    renderState.metaUiStateByPath[pathKey] = uiState;

    if (normRoot) {
      // Helper: build display label based on current mode (name/title/both)
      const makeLabel = (n: string): string => {
        const title = state.elements?.[normalizeName(n)];
        if (state.mode === 'name') return n;
        if (state.mode === 'title') return title || n;
        return title ? `${n}: ${title}` : n;
      };

      // Helper: display-friendly attribute name mapping
      const displayAttr = (k: string) => {
        const norm = normalizeAttrName(k);
        if (norm === normalizeAttrName('xml:lang')) {
          return 'xml:lang';
        }
        if (norm === normalizeAttrName('xsi:schemaLocation')) {
          return 'xsi:schemaLocation';
        }
        return k;
      };

      const renderTopValueEditor = (target: NormNode, container: HTMLElement) => {
        Array.from(container.querySelectorAll('.meta-leaf-value-grid, .meta-leaf-no-value')).forEach((el) => el.remove());
        const hasValueNow = target.value !== undefined && target.value !== null;
        const anchor = container.querySelector('.meta-leaf-attrs-title, .meta-leaf-attrs-grid') as HTMLElement | null;
        if (hasValueNow) {
          const grid = document.createElement('div');
          grid.className = 'form-grid meta-leaf-value-grid';

          const label = document.createElement('div');
          label.className = 'form-label';
          label.setAttribute('data-i18n', 'page.metadata.content');
          label.textContent = i18n.t('page.metadata.content');
          grid.appendChild(label);

          const rawValue = target.value === null || target.value === undefined ? '' : String(target.value);
          let lastValue = rawValue.replace(/^\s+/, '').replace(/\s+$/, '');
          const input = document.createElement('textarea');
          input.rows = 1;
          (input as HTMLTextAreaElement).className = 'form-control';
          (input as HTMLTextAreaElement).value = lastValue;
          if (uiState.contentHeight && uiState.contentHeight > 0) {
            input.style.height = `${uiState.contentHeight}px`;
          }
          const apply = async () => {
            const newVal = (input as HTMLTextAreaElement).value.replace(/^\s+/, '').replace(/\s+$/, '');
            if (newVal === lastValue) return;
            const prevValue = target.value;
            const prevLastValue = lastValue;
            lastValue = newVal;
            const prevMissing = (target as any)._mp_valueWasMissing === true;
            target.value = newVal;
            const ddiPath = idxPathToDdiPath(state.treeRoot, keyPath);
            if (!ddiPath) {
              target.value = prevValue;
              (target as any)._mp_valueWasMissing = prevMissing;
              lastValue = prevLastValue;
              renderTopValueEditor(target, container);
              reportOutOfSync('missing xpath for content update');
              return;
            }
            const missingFlag = (target as any)._mp_valueWasMissing === true;
            setUiBusy(true);
            try {
              let res: { ok: boolean; reason?: string; error?: string } | null = null;
              if (newVal === '') {
                if (!missingFlag) {
                  res = await applyCodebookCommand({ op: 'removeContent', xpath: ddiPath });
                }
              } else if (missingFlag) {
                res = await applyCodebookCommand({ op: 'addContent', xpath: ddiPath, value: newVal });
                (target as any)._mp_valueWasMissing = false;
              } else {
                res = await applyCodebookCommand({ op: 'changeContent', xpath: ddiPath, value: newVal });
              }
              if (res && !res.ok) {
                target.value = prevValue;
                (target as any)._mp_valueWasMissing = prevMissing;
                lastValue = prevLastValue;
                renderTopValueEditor(target, container);
                try { showMessage('error', 'Apply Failed', res.error || res.reason || 'apply failed'); } catch {}
              }
            } catch {
              target.value = prevValue;
              (target as any)._mp_valueWasMissing = prevMissing;
              lastValue = prevLastValue;
              renderTopValueEditor(target, container);
              try { showMessage('error', 'Apply Failed', 'apply failed'); } catch {}
            } finally {
              setUiBusy(false);
            }
          };
          const persistHeight = () => {
            const h = input.offsetHeight;
            if (h && Number.isFinite(h)) {
              uiState.contentHeight = h;
              renderState.metaUiStateByPath[pathKey] = uiState;
            }
          };
          input.addEventListener('change', async () => { await apply(); persistHeight(); });
          input.addEventListener('blur', async () => { await apply(); persistHeight(); });
          input.addEventListener('mouseup', () => { persistHeight(); });
          grid.appendChild(input);
          if (anchor && anchor.parentElement === container) {
            container.insertBefore(grid, anchor);
          } else {
            container.appendChild(grid);
          }
        } else {
          const info = document.createElement('div');
          info.className = 'meta-leaf-no-value';
          // info.textContent = i18n.t('page.metadata.noTextValue');
          // info.style.fontSize = '0.85rem';
          if (anchor && anchor.parentElement === container) {
            container.insertBefore(info, anchor);
          } else {
            container.appendChild(info);
          }
        }
      };

      const renderTopAttributesGrid = (target: NormNode, container: HTMLElement) => {
        // Clear any previous attributes title/grid
        Array.from(container.querySelectorAll('.meta-leaf-attrs-title, .meta-leaf-attrs-grid')).forEach((el) => el.remove());
        if (!target.attributes || typeof target.attributes !== 'object') return;
        const attrs = target.attributes as Record<string, unknown>;
        const keys = Object.keys(attrs);
        if (!keys.length) return;
        const ddiPath = idxPathToDdiPath(state.treeRoot, keyPath);
        const attrMissing: Record<string, boolean> = (target as any)._mp_attrWasMissing || {};
        (target as any)._mp_attrWasMissing = attrMissing;

        const isRootCodeBook = typeof target.name === 'string'
          && normalizeName(target.name).toLowerCase() === 'codebook';
        const perElementSpecs = allowedAttributesFor(target.name);
        let globalSpecs = isRootCodeBook ? [] : getGlobalAttributeSpecs();

        if (globalSpecs.length && perElementSpecs.length) {
          const perElementNames = new Set(
            perElementSpecs.map((s) => normalizeAttrName(s.name)),
          );
          globalSpecs = globalSpecs.filter(
            (g) => !perElementNames.has(normalizeAttrName(g.name)),
          );
        }

        const attrSpecMap = new Map<string, DocMetaTypes.AttributeSpec>();
        const addSpecsToMap = (specs: DocMetaTypes.AttributeSpec[]) => {
          specs.forEach((spec) => {
            const key = normalizeAttrName(spec.name);
            if (!attrSpecMap.has(key)) attrSpecMap.set(key, spec);
          });
        };
        addSpecsToMap(perElementSpecs);
        addSpecsToMap(globalSpecs);

        const pushOrderedKeys = (specs: DocMetaTypes.AttributeSpec[], bucket: string[]) => {
          specs.forEach((a) => {
            const matchKey = findExistingAttrKey(attrs, a.name);
            if (matchKey && !bucket.includes(matchKey)) bucket.push(matchKey);
          });
        };

        const elementKeysOrdered: string[] = [];
        const globalKeysOrdered: string[] = [];

        pushOrderedKeys(perElementSpecs, elementKeysOrdered);
        pushOrderedKeys(globalSpecs, globalKeysOrdered);

        // Any remaining attributes that weren't covered by specs
        keys.forEach((ak) => {
          if (!elementKeysOrdered.includes(ak) && !globalKeysOrdered.includes(ak)) {
            // If this key matches a known global spec, treat it as global; otherwise element-scoped
            const normKey = normalizeAttrName(ak);
            const isGlobal = globalSpecs.some((g) => normalizeAttrName(g.name) === normKey);
            (isGlobal ? globalKeysOrdered : elementKeysOrdered).push(ak);
          }
        });

        const renderGroup = (groupKeys: string[], labelText: string) => {
          if (!groupKeys.length) return;
          const attrsTitle = document.createElement('div');
          attrsTitle.className = 'meta-subtitle meta-leaf-attrs-title';
          attrsTitle.textContent = labelText;
          container.appendChild(attrsTitle);

          const table = document.createElement('div');
          table.className = 'form-grid meta-leaf-attrs-grid';

          groupKeys.forEach((ak) => {
            const av = attrs[ak];
            const lab = document.createElement('div');
            lab.textContent = displayAttr(String(ak));
            lab.className = 'form-label';
            const spec = attrSpecMap.get(normalizeAttrName(String(ak)));
            const values = spec?.values ? Array.from(new Set(spec.values.map((val) => String(val).trim()).filter(Boolean))) : [];
            if (values.length) {
              const currentValue = av === null || av === undefined ? '' : String(av);
              let selectedValue = currentValue || resolveAttributeDefault(spec);
              if (!selectedValue) selectedValue = values[0] || '';
              if (selectedValue && !values.includes(selectedValue)) values.unshift(selectedValue);
              if (!currentValue.trim()) {
                attrMissing[String(ak)] = true;
              }
              if (selectedValue && selectedValue !== currentValue) {
                (target.attributes as any)[ak] = selectedValue;
              }
              const select = document.createElement('select');
              select.className = 'form-control';
              values.forEach((val) => {
                const option = document.createElement('option');
                option.value = val;
                option.textContent = val;
                if (val === selectedValue) option.selected = true;
                select.appendChild(option);
              });
              select.addEventListener('change', async () => {
                const newVal = String(select.value || '').trim();
                const wasMissing = !!attrMissing[String(ak)];
                const prevAttrs = { ...(target.attributes as any) };
                const prevMissing = { ...attrMissing };
                (target.attributes as any)[ak] = newVal;
                if (!ddiPath) {
                  target.attributes = prevAttrs;
                  (target as any)._mp_attrWasMissing = prevMissing;
                  renderTopAttributesGrid(target, container);
                  reportOutOfSync('missing xpath for attribute update');
                  return;
                }
                setUiBusy(true);
                try {
                  let res: { ok: boolean; reason?: string; error?: string } | null = null;
                  if (!newVal) {
                    if (!wasMissing) {
                      res = await applyCodebookCommand({ op: 'removeAttributes', xpath: ddiPath, attrs: [String(ak)] });
                    }
                    attrMissing[String(ak)] = true;
                  } else if (wasMissing) {
                    res = await applyCodebookCommand({ op: 'addAttributes', xpath: ddiPath, attrs: { [String(ak)]: newVal } });
                    attrMissing[String(ak)] = false;
                  } else {
                    res = await applyCodebookCommand({ op: 'changeAttributes', xpath: ddiPath, attrs: { [String(ak)]: newVal } });
                  }
                  if (res && !res.ok) {
                    target.attributes = prevAttrs;
                    (target as any)._mp_attrWasMissing = prevMissing;
                    renderTopAttributesGrid(target, container);
                    try { showMessage('error', 'Apply Failed', res.error || res.reason || 'apply failed'); } catch {}
                  }
                } catch {
                  target.attributes = prevAttrs;
                  (target as any)._mp_attrWasMissing = prevMissing;
                  renderTopAttributesGrid(target, container);
                  try { showMessage('error', 'Apply Failed', 'apply failed'); } catch {}
                } finally {
                  setUiBusy(false);
                }
              });
              table.appendChild(lab);
              table.appendChild(select);
              return;
            }
            const inp = document.createElement('textarea') as HTMLTextAreaElement;
            inp.rows = 1;
            inp.className = 'form-control';
            inp.value = av === null || av === undefined ? '' : String(av);
            if (!String(inp.value || '').trim()) {
              attrMissing[String(ak)] = true;
            }
            const fieldKey = String(ak);
            const fieldState = uiState.attrs[fieldKey] || {};
            if (fieldState.height && fieldState.height > 0) {
              inp.style.height = `${fieldState.height}px`;
            }
            inp.addEventListener('change', async () => {
              const newVal = String(inp.value || '').trim();
              const wasMissing = !!attrMissing[String(ak)];
              const prevAttrs = { ...(target.attributes as any) };
              const prevMissing = { ...attrMissing };
              (target.attributes as any)[ak] = newVal;
              if (!ddiPath) {
                target.attributes = prevAttrs;
                (target as any)._mp_attrWasMissing = prevMissing;
                renderTopAttributesGrid(target, container);
                reportOutOfSync('missing xpath for attribute update');
              } else if (!newVal) {
                setUiBusy(true);
                try {
                  let res: { ok: boolean; reason?: string; error?: string } | null = null;
                  if (!wasMissing) {
                    res = await applyCodebookCommand({ op: 'removeAttributes', xpath: ddiPath, attrs: [String(ak)] });
                  }
                  attrMissing[String(ak)] = true;
                  if (res && !res.ok) {
                    target.attributes = prevAttrs;
                    (target as any)._mp_attrWasMissing = prevMissing;
                    renderTopAttributesGrid(target, container);
                    try { showMessage('error', 'Apply Failed', res.error || res.reason || 'apply failed'); } catch {}
                  }
                } catch {
                  target.attributes = prevAttrs;
                  (target as any)._mp_attrWasMissing = prevMissing;
                  renderTopAttributesGrid(target, container);
                  try { showMessage('error', 'Apply Failed', 'apply failed'); } catch {}
                } finally {
                  setUiBusy(false);
                }
              } else if (wasMissing) {
                setUiBusy(true);
                try {
                  const res = await applyCodebookCommand({ op: 'addAttributes', xpath: ddiPath, attrs: { [String(ak)]: newVal } });
                  attrMissing[String(ak)] = false;
                  if (!res.ok) {
                    target.attributes = prevAttrs;
                    (target as any)._mp_attrWasMissing = prevMissing;
                    renderTopAttributesGrid(target, container);
                    try { showMessage('error', 'Apply Failed', res.error || res.reason || 'apply failed'); } catch {}
                  }
                } catch {
                  target.attributes = prevAttrs;
                  (target as any)._mp_attrWasMissing = prevMissing;
                  renderTopAttributesGrid(target, container);
                  try { showMessage('error', 'Apply Failed', 'apply failed'); } catch {}
                } finally {
                  setUiBusy(false);
                }
              } else {
                setUiBusy(true);
                try {
                  const res = await applyCodebookCommand({ op: 'changeAttributes', xpath: ddiPath, attrs: { [String(ak)]: newVal } });
                  if (!res.ok) {
                    target.attributes = prevAttrs;
                    (target as any)._mp_attrWasMissing = prevMissing;
                    renderTopAttributesGrid(target, container);
                    try { showMessage('error', 'Apply Failed', res.error || res.reason || 'apply failed'); } catch {}
                  }
                } catch {
                  target.attributes = prevAttrs;
                  (target as any)._mp_attrWasMissing = prevMissing;
                  renderTopAttributesGrid(target, container);
                  try { showMessage('error', 'Apply Failed', 'apply failed'); } catch {}
                } finally {
                  setUiBusy(false);
                }
              }
              const h = inp.offsetHeight;
              if (h && Number.isFinite(h)) {
                uiState.attrs[fieldKey] = { height: h };
                renderState.metaUiStateByPath[pathKey] = uiState;
              }
            });
            inp.addEventListener('mouseup', () => {
              const h = inp.offsetHeight;
              if (h && Number.isFinite(h)) {
                uiState.attrs[fieldKey] = { height: h };
                renderState.metaUiStateByPath[pathKey] = uiState;
              }
            });
            table.appendChild(lab);
            table.appendChild(inp);
          });

          container.appendChild(table);
        };

        // Render per-element attributes first
        renderGroup(
          elementKeysOrdered,
          i18n.t('page.metadata.elementAttributes'),
        );
        // Then render global attributes separately (for non-root elements)
        if (!isRootCodeBook && globalKeysOrdered.length) {
          renderGroup(
            globalKeysOrdered,
            i18n.t('page.metadata.globalAttributes'),
          );
        }
      };

      // Title
      const title = document.createElement('h3');
      const displayPath = namePath.length > 1 ? namePath.slice(1) : namePath;
      const own = displayPath[displayPath.length - 1] || '';
      title.textContent = renderState.FULL_PATH_RENDERING
        ? displayPath.map(makeLabel).join(' / ')
        : makeLabel(own);
      title.style.margin = '12px';
      // Title will be appended into the top pane so that value editor and attributes share the same scrollable area.

      const isLeaf = !node.children || node.children.length === 0;
      const hasValue = node.value !== undefined && node.value !== null;

      // Layout containers for element metadata (used for all nodes)
      let leafTop: HTMLElement | null = null;
      let leafBottomLeft: HTMLElement | null = null;
      let leafBottomRight: HTMLElement | null = null;
      const leaf = document.createElement('div');
      leaf.className = 'meta-leaf';
      const topPane = document.createElement('div');
      topPane.className = 'meta-leaf-top';
      const splitter = document.createElement('div');
      splitter.className = 'meta-leaf-splitter';
      const bottom = document.createElement('div');
      bottom.className = 'meta-leaf-bottom';
      const bottomLeft = document.createElement('div');
      bottomLeft.className = 'meta-leaf-bottom-left';
      const bottomSplit = document.createElement('div');
      bottomSplit.className = 'meta-leaf-bottom-splitter';
      const bottomRight = document.createElement('div');
      bottomRight.className = 'meta-leaf-bottom-right';
      bottom.appendChild(bottomLeft);
      bottom.appendChild(bottomSplit);
      bottom.appendChild(bottomRight);
      leaf.appendChild(topPane);
      leaf.appendChild(splitter);
      leaf.appendChild(bottom);
      renderState.metaContent.appendChild(leaf);
      // Now that topPane exists, place the title at the top of it
      topPane.appendChild(title);
      leafTop = topPane;
      leafBottomLeft = bottomLeft;
      leafBottomRight = bottomRight;
      const leafKey = 'global';
      initLeafSplitter(leaf, splitter, leafKey);
      initLeafBottomSplitter(bottom, bottomSplit, leafKey);

      const controls = document.createElement('div');
      controls.style.margin = '0 12px 12px 12px';

      // Value editor (if this element has a text value)
      renderTopValueEditor(node, controls);

      // Attributes editor for the selected node
      if (node.attributes && typeof node.attributes === 'object') {
        renderTopAttributesGrid(node, controls);
      }

      // Enrich with DDI description, attributes, and examples (like picker)
      const elementMeta = getElementMeta(node.name);
      if (leafBottomLeft && leafBottomRight) {
        // Description (left)
        const descBody = document.createElement('div');
        descBody.className = 'meta-leaf-description';
        const descText = elementMeta && typeof (elementMeta as any).description === 'string'
          ? String((elementMeta as any).description)
          : '';
        descBody.textContent = descText || i18n.t('picker.noDescription', undefined, I18N_BASE);
        leafBottomLeft.appendChild(descBody);

        // Spec-style controls (right)
        // Content toggle
        const contentRow = document.createElement('label');
        contentRow.className = 'picker__checkbox picker__checkbox--inline';
        const contentCb = utils.makeCheckbox(hasValue);
        contentCb.setAttribute('aria-checked', hasValue ? 'true' : 'false');
        contentRow.appendChild(contentCb);
        const contentLabel = document.createElement('span');
        contentLabel.className = 'picker__checkbox-label';
        contentLabel.textContent = i18n.t('picker.contentToggleLabel', undefined, I18N_BASE);
        contentRow.appendChild(contentLabel);
        leafBottomRight.appendChild(contentRow);

        const applyContentToggle = async () => {
          try {
            const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
            if (pane) renderState.pendingMetaLeafScroll = pane.scrollTop;
          } catch {}
          const on = contentCb.getAttribute('aria-checked') === 'true';
          const prevOn = !on;
          const prevValue = node.value;
          const prevMissing = (node as any)._mp_valueWasMissing === true;
          if (on) {
            if (node.value === undefined || node.value === null) {
              (node as any)._mp_valueWasMissing = true;
              node.value = '';
            }
          } else if ('value' in node) {
            const ddiPath = idxPathToDdiPath(state.treeRoot, keyPath);
            if (ddiPath) {
              setUiBusy(true);
              try {
                const res = await applyCodebookCommand({ op: 'removeContent', xpath: ddiPath });
                if (!res.ok) {
                  node.value = prevValue;
                  (node as any)._mp_valueWasMissing = prevMissing;
                  contentCb.setAttribute('aria-checked', prevOn ? 'true' : 'false');
                  try { showMessage('error', 'Apply Failed', res.error || res.reason || 'apply failed'); } catch {}
                } else {
                  delete (node as any).value;
                }
              } catch {
                node.value = prevValue;
                (node as any)._mp_valueWasMissing = prevMissing;
                contentCb.setAttribute('aria-checked', prevOn ? 'true' : 'false');
                try { showMessage('error', 'Apply Failed', 'apply failed'); } catch {}
              } finally {
                setUiBusy(false);
              }
            } else {
              contentCb.setAttribute('aria-checked', prevOn ? 'true' : 'false');
              reportOutOfSync('missing xpath for content removal');
            }
          }
          renderTopValueEditor(node, controls);
        };
        contentCb.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const isOn = contentCb.getAttribute('aria-checked') === 'true';
          contentCb.setAttribute('aria-checked', isOn ? 'false' : 'true');
          void applyContentToggle();
        });
        contentLabel.addEventListener('click', (e) => {
          e.preventDefault();
          contentCb.click();
        });

        const attrsSpecWrap = document.createElement('div');
        const allowedAttrs = allowedAttributesFor(node.name);
        let globalSpecs = (!node.name || normalizeName(node.name).toLowerCase() === 'codebook')
          ? []
          : getGlobalAttributeSpecs();
        if (globalSpecs.length && allowedAttrs.length) {
          const perElementNames = new Set(
            allowedAttrs.map((a) => normalizeAttrName(a.name)),
          );
          globalSpecs = globalSpecs.filter(
            (g) => !perElementNames.has(normalizeAttrName(g.name)),
          );
        }
        const existingAttrs = (node.attributes && typeof node.attributes === 'object')
          ? (node.attributes as Record<string, unknown>)
          : {};
        const renderAttrSpecGroup = (group: DocMetaTypes.AttributeSpec[], groupLabelKey: string) => {
          if (!group.length) return;
          const groupTitle = document.createElement('div');
          groupTitle.className = 'meta-leaf-section-title';
          groupTitle.style.marginTop = '10px';
          groupTitle.textContent = i18n.t(groupLabelKey);
          attrsSpecWrap.appendChild(groupTitle);

          group.forEach((attr) => {
            const row = document.createElement('div');
            row.className = 'meta-leaf-attr-row';

            const label = document.createElement('label');
            label.className = 'picker__checkbox picker__checkbox--inline';
            const existingKey = findExistingAttrKey(existingAttrs, attr.name);
            const hasAttr = !!existingKey;
            const cb = utils.makeCheckbox(hasAttr);
            cb.setAttribute('aria-checked', hasAttr ? 'true' : 'false');
            label.appendChild(cb);
            const nameSpan = document.createElement('span');
            nameSpan.className = 'picker__checkbox-label meta-leaf-attr-name';
            nameSpan.textContent = displayAttr(attr.name);
            label.appendChild(nameSpan);
            row.appendChild(label);

            const applyAttrToggle = () => {
              try {
                const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
                if (pane) renderState.pendingMetaLeafScroll = pane.scrollTop;
              } catch {}
              const on = cb.getAttribute('aria-checked') === 'true';
              const enablingRootXmlLang =
                on &&
                normalizeName(String(node.name || '')).toLowerCase() === 'codebook' &&
                normalizeAttrName(attr.name) === normalizeAttrName('xml:lang');
              if (enablingRootXmlLang && docHasXmlLangAttr()) {
                const msg = i18n.t('messages.monolang.switch') || 'This attribute will change the document to mono language. All elements will lose their language attribute.';
                const proceed = window.confirm(msg);
                if (!proceed) {
                  cb.setAttribute('aria-checked', 'false');
                  return;
                }
                clearDocXmlLangAttrs();
                try {
                  if (isDocLayoutInitialized() && isDocTabActive()) {
                    ensureDocLayout();
                    renderDocMeta(getDocSelectedElementName() || 'var');
                  }
                } catch {}
              }
              if (!node.attributes || typeof node.attributes !== 'object') node.attributes = {};
              const targetAttrs = node.attributes as Record<string, unknown>;
              if (on) {
                // When turning on, normalize to the spec name so future lookups are consistent
                const key = findExistingAttrKey(targetAttrs, attr.name) ?? attr.name;
                const defaultValue = resolveAttributeDefault(attr);
                if (!(key in targetAttrs)) {
                  targetAttrs[key] = defaultValue;
                } else if (!String(targetAttrs[key] ?? '').trim() && defaultValue) {
                  targetAttrs[key] = defaultValue;
                }
              } else {
                const key = findExistingAttrKey(targetAttrs, attr.name);
                if (key && key in targetAttrs) delete targetAttrs[key];
              }
              renderTopAttributesGrid(node, controls);
            };
            cb.addEventListener('click', (ev) => {
              ev.stopPropagation();
              const isOn = cb.getAttribute('aria-checked') === 'true';
              cb.setAttribute('aria-checked', isOn ? 'false' : 'true');
              applyAttrToggle();
            });
            label.addEventListener('click', (e) => {
              e.preventDefault();
              cb.click();
            });

            if (attr.description) {
              const desc = document.createElement('div');
              desc.className = 'meta-leaf-attr-desc';
              desc.textContent = attr.description;
              row.appendChild(desc);
            }
            attrsSpecWrap.appendChild(row);
          });
        };

        // Element attributes first, then global attributes (for non-root elements)
        renderAttrSpecGroup(allowedAttrs, 'page.metadata.elementAttributes');
        if (globalSpecs.length) {
          renderAttrSpecGroup(globalSpecs, 'page.metadata.globalAttributes');
        }
        leafBottomRight.appendChild(attrsSpecWrap);

        // Examples
        const examplesTitle = document.createElement('div');
        examplesTitle.className = 'meta-leaf-section-title';
        examplesTitle.style.marginTop = '10px';
        examplesTitle.textContent = i18n.t('picker.scope.examples', undefined, I18N_BASE);
        leafBottomRight.appendChild(examplesTitle);
        const examples = elementMeta && Array.isArray((elementMeta as any).examples)
          ? (elementMeta as any).examples as string[]
          : [];
        if (!examples.length) {
          const none = document.createElement('div');
          none.className = 'meta-leaf-description';
          none.textContent = i18n.t('picker.noExamples', undefined, I18N_BASE);
          leafBottomRight.appendChild(none);
        } else {
          examples.forEach((ex) => {
            const pre = document.createElement('pre');
            pre.className = 'meta-leaf-spec-example';
            pre.textContent = prettyXmlExample(ex);
            leafBottomRight.appendChild(pre);
          });
        }
      }

      const baseName = normalizeName(String(node.name || ''));
      const repeatable = isRepeatable(baseName);

      const delBtn = document.createElement('button');
      delBtn.id = 'btnDeleteNode';
      const deleteSiblingLabel = i18n.t('toolbar.deleteSibling');
      delBtn.title = deleteSiblingLabel;
      delBtn.setAttribute('aria-label', deleteSiblingLabel);
      delBtn.textContent = '−';
      const isRootSelected = state.selectedId === 'root' || (state.selectedPath.length === 0);
      if (isRootSelected) delBtn.disabled = true;
      delBtn.addEventListener('click', async () => {
        const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          const selectedName = getDocSelectedElementName();
          if (!selectedName) return;
          const normName = normalizeName(selectedName).toLowerCase();
          if (normName === 'var') return;
          const rootNode = getCurrentDocTreeRoot();
          const selPath = getDocSelectedPath();
          const relXpath = docIdxPathToRelXpath(rootNode, selPath);
          const loc = getDocLocationByPath(rootNode, selPath);
          const node: any = loc?.node;
          const wasMaterialized = !!node?.mp?.materialized;
          deleteFromDocTreeByPath(rootNode, selPath);
          const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
          if (docTreeArea) renderDocTree(docTreeArea);
          setDocSelectedElementName(null);
          setDocSelectedPath(null);
          updateDocAddButtons();
          if (wasMaterialized && relXpath) {
            setUiBusy(true);
            try {
              const res = await applyDocVarCmd({ op: 'removeChildren', xpath: relXpath });
              if (!res.ok) {
                try { showMessage('error', 'Delete Failed', (res as any).error || (res as any).reason || 'apply failed'); } catch {}
              }
            } finally {
              setUiBusy(false);
            }
          }
          const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
          const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
          const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
          if (topEl) topEl.innerHTML = '';
          if (descEl) descEl.innerHTML = '';
          if (rightEl) rightEl.innerHTML = '';
          return;
        }
        if (isRootSelected) return;
        const ddiPath = idxPathToDdiPath(state.treeRoot, keyPath);
        if (!ddiPath) {
          reportOutOfSync('missing xpath for delete', { selectedPath: keyPath });
          return;
        }
        setUiBusy(true);
        try {
          const res = await applyCodebookCommand({ op: 'removeChildren', xpath: ddiPath });
          if (!res.ok) {
            try { showMessage('error', 'Delete Failed', res.error || res.reason || 'apply failed'); } catch {}
          }
        } finally {
          setUiBusy(false);
        }
      });
      controlsSlot.appendChild(delBtn);

      const upBtn = document.createElement('button');
      upBtn.id = 'btnMoveUp';
      const moveUpLabel = i18n.t('toolbar.moveUp');
      upBtn.title = moveUpLabel;
      upBtn.setAttribute('aria-label', moveUpLabel);
      upBtn.textContent = '↑';
      const dnBtn = document.createElement('button');
      dnBtn.id = 'btnMoveDown';
      const moveDownLabel = i18n.t('toolbar.moveDown');
      dnBtn.title = moveDownLabel;
      dnBtn.setAttribute('aria-label', moveDownLabel);
      dnBtn.textContent = '↓';
      const order = siblingOrder(parent, baseName);
      const idxNow = order.indexOf(typeof index === 'number' ? index : -1);
      upBtn.disabled = !repeatable || idxNow <= 0;
      dnBtn.disabled = !repeatable || idxNow === -1 || idxNow >= order.length - 1;
      upBtn.addEventListener('click', async () => {
        const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          void moveSelectedDocSibling(-1);
          return;
        }
        const order = siblingOrder(parent, baseName); const i = order.indexOf(index);
        if (i > 0) {
          const ddiPath = idxPathToDdiPath(state.treeRoot, keyPath);
          if (!ddiPath) {
            reportOutOfSync('missing xpath for move up', { selectedPath: keyPath });
            return;
          }
          const targetIndex = i; // 1-based index after move
          setUiBusy(true);
          try {
            const res = await applyCodebookCommand({ op: 'moveChild', xpath: ddiPath, to: targetIndex });
            if (!res.ok) {
              try { showMessage('error', 'Move Failed', res.error || res.reason || 'apply failed'); } catch {}
            }
          } finally {
            setUiBusy(false);
          }
        }
      });
      dnBtn.addEventListener('click', async () => {
        const inVariables = renderState.datasetSelectionKindGlobal === 'variable' && !!renderState.datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          void moveSelectedDocSibling(1);
          return;
        }
        const order = siblingOrder(parent, baseName); const i = order.indexOf(index);
        if (i !== -1 && i < order.length - 1) {
          const ddiPath = idxPathToDdiPath(state.treeRoot, keyPath);
          if (!ddiPath) {
            reportOutOfSync('missing xpath for move down', { selectedPath: keyPath });
            return;
          }
          const targetIndex = i + 2; // 1-based index after move
          setUiBusy(true);
          try {
            const res = await applyCodebookCommand({ op: 'moveChild', xpath: ddiPath, to: targetIndex });
            if (!res.ok) {
              try { showMessage('error', 'Move Failed', res.error || res.reason || 'apply failed'); } catch {}
            }
          } finally {
            setUiBusy(false);
          }
        }
      });
      controlsSlot.appendChild(upBtn); controlsSlot.appendChild(dnBtn);

      if (leafTop) {
        leafTop.appendChild(controls);
      } else {
        renderState.metaContent.appendChild(controls);
      }

      if (renderState.pendingMetaLeafScroll !== null) {
        window.requestAnimationFrame(() => {
          try {
            const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
            if (pane) pane.scrollTop = renderState.pendingMetaLeafScroll!;
          } catch {}
        });
        renderState.pendingMetaLeafScroll = null;
      } else if (prevScroll && renderState.metaContent) {
        // Preserve general metadata scroll when possible
        window.requestAnimationFrame(() => {
          try { renderState.metaContent!.scrollTop = prevScroll; } catch {}
        });
      }

      return; // handled normalized path
    }
    // Legacy path fallback removed; normalized path handled above
  }

  function renderMetadata() {
    if (!renderState.metaArea || !renderState.metaContent || !controlsSlot) {
      cancelPendingMetadataRender();
      releaseMetadataCover();
      return;
    }
    if (!state.treeRoot || !state.selectedId) {
      cancelPendingMetadataRender();
      releaseMetadataCover();
      return;
    }

    cancelPendingMetadataRender();
    ensureMetadataCover();
    metadataRenderFrame = window.requestAnimationFrame(() => {
      metadataRenderFrame = null;
      try {
        renderMetadataImpl();
      } finally {
        releaseMetadataCover();
      }
    });
  }

  // Legacy key-path resolver removed; normalized model uses resolveNormPath

  // Legacy sibling helpers removed; normalized model uses siblingOrder/swapChildren + createNormElement

  // Legacy sibling helpers removed; normalized model uses siblingOrder/swapChildren
  renderState.refreshTreeLabelsForLocaleFn = () => {
    try {
      rebuildElementTitles();
      rerenderTreeWithElements();
      if (isDocLayoutInitialized()) {
        const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
        if (docTreeRoot) renderDocTree(docTreeRoot);
      }
    } catch {}
  };
};

const resetVariableCache = () => {
  renderState.cachedVariableNamesGlobal = null;
  renderState.cachedVariableMetadataGlobal = null;
  renderState.datasetSelectionKindGlobal = null;
  renderState.datasetSelectedVariableGlobal = null;
  renderState.lastDatasetSelectedVariableGlobal = null;
  renderState.varsLoading = false;
  renderState.varsPrefetchPromise = null;
};
