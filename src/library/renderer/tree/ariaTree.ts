/** Adds keyboard navigation, focus management, and ARIA semantics to tree widgets. */

import { i18n } from '../../../i18n';
import { h } from 'preact';
import { I18N_BASE } from '../constants';
import { showDataEditorView, showDatasetView } from '../dataset';
import { ensureDocLayout, isDocLayoutInitialized } from '../docLayout';
import { getDocSelectedElementName, isDocTabActive, renderDocTree } from '../docTree';
import { renderDocMeta } from '../docMeta';
import { getCurrentStatsVariable, loadVariableDetails } from '../stats';
import { captureDocScrollRestore, restorePendingDocScroll, getLastDocVarName } from '../docRenderState';
import {
  getLastRendererDatasetSelectedVariable,
  getRendererDatasetSelectedVariable,
  getRendererDatasetSelectionKind,
  setRendererDatasetSelectedVariable,
  setRendererDatasetSelectionKind,
} from '../datasetSelectionState';
import {
  getRendererVariableMetadataCache,
  getRendererVariableNamesCache,
  setRendererVariableMetadataCache,
  setRendererVariableNamesCache,
} from '../variableCacheState';
import { updateDocAddButtons } from './toolbar';
import { createLifecycleOwnerRegistry } from '../lifecycleOwners';
import { coms } from '../../../modules/coms';
import type { DatasetTreeUiState, TreeNode, TreeUiSnapshot, VariableMeta } from './tree.types';
import {
  buildVariableColumns,
  createVariableLoadingController,
  createVariableTableController,
  loadVariableColumnWidths,
  persistVariableColumnWidths,
} from './datasetVariablesController';
import { MainTreeView, mountMainTreeView } from './mainTreeView';

// Preserve expand/selection state across remounts
export const treeUiState = new WeakMap<HTMLElement, TreeUiSnapshot>();
const ariaTreeOwners = createLifecycleOwnerRegistry();
const ariaTreeOwnerKeys = new WeakMap<HTMLElement, string>();
let ariaTreeOwnerSequence = 0;

// When a node is deleted, collapse its subtree and shift expanded ids of following siblings
export const adjustExpandedAfterDeletion = (expanded: Set<string>, deletedPath: number[]) => {
  if (!expanded || !deletedPath.length) return;
  const toRemove: string[] = [];
  const toAdd: string[] = [];
  expanded.forEach((id) => {
    if (!id.startsWith('root')) return;
    const parts = id.split('.').slice(1).map((p) => Number(p));
    if (parts.some((n) => !Number.isInteger(n))) return;

    // Check if the path shares the same parent as the deleted node
    let sameParent = true;
    for (let i = 0; i < deletedPath.length - 1; i++) {
      if (parts[i] !== deletedPath[i]) { sameParent = false; break; }
    }
    if (!sameParent) return;

    const delIdx = deletedPath[deletedPath.length - 1];

    // If this id is inside the deleted subtree, drop it
    if (parts.length >= deletedPath.length && parts[deletedPath.length - 1] === delIdx) {
      toRemove.push(id);
      return;
    }

    // If this id is a sibling that was after the deleted node, shift its index
    if (parts.length >= deletedPath.length && parts[deletedPath.length - 1] > delIdx) {
      const newParts = [...parts];
      newParts[deletedPath.length - 1] -= 1;
      const newId = 'root' + newParts.map((n) => `.${n}`).join('');
      toRemove.push(id);
      toAdd.push(newId);
    }
  });

  toRemove.forEach((id) => expanded.delete(id));
  toAdd.forEach((id) => expanded.add(id));
};

export function mountAriaTree(
  container: HTMLElement,
  data: TreeNode,
  onSelect?: (id: string, path: number[]) => void,
  initialSelectedId?: string,
  opts?: { datasetMissing?: boolean; onTreeSelectionCleared?: () => void }
) {
  let ownerKey = ariaTreeOwnerKeys.get(container);
  if (!ownerKey) {
    ownerKey = `aria-tree:${++ariaTreeOwnerSequence}`;
    ariaTreeOwnerKeys.set(container, ownerKey);
  }
  const owner = ariaTreeOwners.begin(ownerKey);
  owner.onDispose(() => ariaTreeOwners.dispose(`${ownerKey}:variable-table`));
  const mountTimers = new Set<ReturnType<typeof setTimeout>>();
  const mountFrames = new Set<number>();
  const scheduleMountTimeout = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
      mountTimers.delete(timer);
      if (!owner.signal.aborted) callback();
    }, delay);
    mountTimers.add(timer);
    return timer;
  };
  const scheduleMountFrame = (callback: () => void) => {
    const frame = requestAnimationFrame(() => {
      mountFrames.delete(frame);
      if (!owner.signal.aborted) callback();
    });
    mountFrames.add(frame);
    return frame;
  };
  owner.onDispose(() => {
    for (const timer of mountTimers) clearTimeout(timer);
    for (const frame of mountFrames) cancelAnimationFrame(frame);
    mountTimers.clear();
    mountFrames.clear();
  });
  container.innerHTML = '';
  const prev = treeUiState.get(container);
  const expanded = prev?.expanded ? new Set(prev.expanded) : new Set<string>([data.id]);
  let focusedId: string | null = initialSelectedId ?? prev?.focusedId ?? data.id;
  let selectedId: string | null = initialSelectedId ?? prev?.selectedId ?? null;
  const prevDataset = prev?.dataset;
  let dsChildrenExpanded = prevDataset?.indicatorExpanded ?? false;
  let varsExpanded = prevDataset?.varsExpanded ?? false;
  let datasetSelectionKind: 'editor' | 'variable' | null = prevDataset?.selectedKind ?? getRendererDatasetSelectionKind() ?? null;
  let datasetSelectedVariable: string | null = prevDataset?.selectedVariable ?? getRendererDatasetSelectedVariable() ?? null;
  let cachedVariableNames: string[] | null = prevDataset?.variableNames
    ? [...prevDataset.variableNames]
    : getRendererVariableNamesCache();
  let cachedVariableMetadata: VariableMeta[] | null = prevDataset?.variableMetadata
    ? [...prevDataset.variableMetadata]
    : getRendererVariableMetadataCache<VariableMeta>();
  const bottomTab: 'stats' | 'doc' = prevDataset?.bottomTab ?? 'stats';

  const snapshotDatasetState = (): DatasetTreeUiState => ({
    indicatorExpanded: dsChildrenExpanded,
    varsExpanded,
    selectedKind: datasetSelectionKind,
    selectedVariable: datasetSelectedVariable,
    variableNames: cachedVariableNames,
    variableMetadata: cachedVariableMetadata,
    bottomTab,
  });

  const persistTreeState = () => {
    treeUiState.set(container, {
      expanded,
      focusedId,
      selectedId,
      dataset: snapshotDatasetState(),
    });
    setRendererDatasetSelectionKind(datasetSelectionKind);
    setRendererDatasetSelectedVariable(datasetSelectedVariable);
  };

  let firstRender = true;
  let clearDatasetSelectionDom: (() => void) | null = null;
  let clearTreeSelectionDom: (() => void) | null = null;

  const variableAreaEl = document.getElementById('variableArea') as HTMLElement | null;
  const variableColumns = buildVariableColumns((key) => i18n.t(key));
  const variableColumnWidths = loadVariableColumnWidths(variableColumns);
  const persistColumnWidths = () => {
    persistVariableColumnWidths(variableColumnWidths);
  };

  const updateVariableCache = (variables: VariableMeta[]) => {
    cachedVariableMetadata = variables;
    cachedVariableNames = variables.map((v) => v.name);
    setRendererVariableMetadataCache([...variables]);
    setRendererVariableNamesCache([...cachedVariableNames]);
  };

  const variableTableController = createVariableTableController({
    ownerKey,
    beginOwner: (key) => ariaTreeOwners.begin(key),
    variableAreaEl,
    columns: variableColumns,
    columnWidths: variableColumnWidths,
    persistColumnWidths,
    getDatasetSelectionKind: () => datasetSelectionKind,
    setDatasetSelectionKind: (kind) => { datasetSelectionKind = kind; },
    getDatasetSelectedVariable: () => datasetSelectedVariable,
    setDatasetSelectedVariable: (name) => { datasetSelectedVariable = name; },
    getCachedVariableMetadata: () => cachedVariableMetadata,
    updateVariableCache,
    persistTreeState,
    showDatasetView,
    ensureDocLayout,
    isDocTabActive,
    updateDocAddButtons,
    getCurrentStatsVariable,
    loadVariableDetails,
  });
  const { renderVariableTable } = variableTableController;

  const codebookTreeHost = document.createElement('div');
  codebookTreeHost.className = 'main-tree-view-host';
  container.appendChild(codebookTreeHost);
  clearTreeSelectionDom = () => {
    selectedId = null;
    if (opts?.onTreeSelectionCleared) opts.onTreeSelectionCleared();
  };
  const datasetMissing = !!opts?.datasetMissing;
  const clearDatasetSelection = () => {
    datasetSelectionKind = null;
    datasetSelectedVariable = null;
    setRendererDatasetSelectionKind(null);
    setRendererDatasetSelectedVariable(null);
    updateDocAddButtons();
  };
  clearDatasetSelectionDom = clearDatasetSelection;

  const setChildrenExpanded = (next: boolean, skipPersist = false) => {
    dsChildrenExpanded = next;
    if (!skipPersist) persistTreeState();
    rerender();
  };

  const selectDataEditor = () => {
    captureDocScrollRestore();
    clearDatasetSelection();
    if (clearTreeSelectionDom) clearTreeSelectionDom();
    datasetSelectionKind = 'editor';
    datasetSelectedVariable = null;
    setRendererDatasetSelectionKind(datasetSelectionKind);
    setRendererDatasetSelectedVariable(datasetSelectedVariable);
    rerender();
    showDataEditorView();
    persistTreeState();
  };

  let selectVariables = async () => {};
  if (!datasetMissing) {
    let varsLoaded = Array.isArray(cachedVariableMetadata);
    const variableLoadingController = createVariableLoadingController({
      ownerSignal: owner.signal,
      variableAreaEl,
      getVarsLoaded: () => varsLoaded,
      setVarsLoaded: (loaded) => { varsLoaded = loaded; },
      getVarsExpanded: () => varsExpanded,
      setVarsExpandedState: (expandedState) => { varsExpanded = expandedState; },
      onExpansionChange: () => { rerender(); },
      renderVariableTable,
      updateVariableCache,
      persistTreeState,
      scheduleFrame: scheduleMountFrame,
    });
    if (cachedVariableMetadata) variableLoadingController.populateVarsHost(cachedVariableMetadata);
    const setVarsExpanded = variableLoadingController.setVarsExpanded;
    selectVariables = async () => {
      clearDatasetSelection();
      if (clearTreeSelectionDom) clearTreeSelectionDom();
      datasetSelectionKind = 'variable';
      datasetSelectedVariable = getLastRendererDatasetSelectedVariable();
      setRendererDatasetSelectedVariable(datasetSelectedVariable);
      setRendererDatasetSelectionKind(datasetSelectionKind);
      rerender();
      showDatasetView();
      await setVarsExpanded(true);
      if (owner.signal.aborted) return;
      if (datasetSelectionKind === 'variable' && datasetSelectedVariable) {
        const bodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
        if (bodyEl) {
          const rows = Array.from(bodyEl.querySelectorAll<HTMLElement>('.vars-table__row'));
          rows.forEach((r) => r.classList.remove('is-selected'));
          const rowMatch = rows.find((r) => r.dataset.varName === datasetSelectedVariable);
          if (rowMatch) rowMatch.classList.add('is-selected');
        }
        void loadVariableDetails(datasetSelectedVariable);
        const prevVarName = getLastDocVarName();
        const sameVar = !!(datasetSelectedVariable && prevVarName && String(prevVarName) === String(datasetSelectedVariable));
        if (!sameVar) {
          coms.emit('docVarChanged');
        } else {
          const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
          if (docTreeRoot) renderDocTree(docTreeRoot);
        }
      }
      persistTreeState();
      // Enable bottom segmented button once Variables is selected
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) statsBtn.disabled = false;
      if (docBtn) docBtn.disabled = false;
      updateDocAddButtons();
      // Refresh documentation UI for the currently selected doc node so global attributes (e.g., xml:lang) reflect current state
      if (isDocTabActive()) {
        ensureDocLayout();
        renderDocMeta(getDocSelectedElementName() || 'var');
        restorePendingDocScroll();
      }
      if (!isDocLayoutInitialized()) {
        restorePendingDocScroll();
      }
    };

    if (varsExpanded) void setVarsExpanded(true, true);
    if (datasetSelectionKind === 'variable') {
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) statsBtn.disabled = false;
      if (docBtn) docBtn.disabled = false;
    }
    variableLoadingController.startBackgroundLoadIfIdle();
  }

  const toggle = (id: string) => {
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
  };

  const focusRow = (id: string) => {
    const el = container.querySelector(`#tree-${CSS.escape(id)}`) as HTMLElement | null;
    if (!el) return;
    el.focus();
  };

  const mainTreeView = () => h(MainTreeView, {
    codebook: {
      root: data,
      expandedIds: expanded,
      focusedId,
      selectedId,
      onToggle: (id) => { toggle(id); rerender(true); },
      onFocusChange: (id) => { focusedId = id; rerender(true); },
      onSelect: (node, toggleIfParent) => {
        if (clearDatasetSelectionDom) clearDatasetSelectionDom();
        focusedId = node.id;
        selectedId = node.id;
        if (toggleIfParent) toggle(node.id);
        rerender(true);
        try { onSelect?.(node.id, node.pathIdx); } catch {}
      },
    },
    dataset: {
      visible: !datasetMissing,
      childrenExpanded: dsChildrenExpanded,
      variablesExpanded: varsExpanded,
      selectionKind: datasetSelectionKind,
      text: {
        dataset: i18n.t('page.main.dataset'),
        dataEditor: i18n.t('page.main.dataEditor'),
        variables: i18n.t('page.main.variables'),
      },
      onOpenDataset: showDatasetView,
      onToggleChildren: () => { setChildrenExpanded(!dsChildrenExpanded); },
      onSelectEditor: selectDataEditor,
      onSelectVariables: () => { void selectVariables(); },
    },
  });
  let updateMainTree: ((view: ReturnType<typeof mainTreeView>) => void) | null = null;

  const rerender = (restoreCodebookFocus = false) => {
    const view = mainTreeView();
    if (updateMainTree) updateMainTree(view);
    else updateMainTree = mountMainTreeView(owner, codebookTreeHost, view);
    // Save UI state for this container so remounts can restore it
    persistTreeState();
    // Avoid initial focus ring, but keep focus on subsequent rerenders
    if (!firstRender && restoreCodebookFocus) {
      // Restore focus to the newly rendered focused node
      scheduleMountTimeout(() => focusRow(focusedId || data.id), 0);
    }
    firstRender = false;
  };

  rerender();
  i18n.translateDocument(document, I18N_BASE);

}
