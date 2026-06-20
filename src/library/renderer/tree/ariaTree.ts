import { invokeTypedMain } from '../../../transport/appClient';
import { IpcInvoke } from '../../../transport/ipcRoutes';
import Sortable = require('sortablejs');
import { i18n } from '../../../i18n';
import { coms } from '../../../modules/coms';
import * as inputfilters from '../inputfilters';
import * as utils from '../../utils';
import { I18N_BASE } from '../constants';
import { showDataEditorView, showDatasetView } from '../dataset';
import { ensureDocLayout } from '../docLayout';
import { setDatasetLoading } from '../datasetLoading';
import { getDocSelectedElementName, isDocTabActive } from '../docTree';
import { renderDocMeta } from '../docMeta';
import { renderLabelsArea } from '../labels';
import { getCurrentStatsVariable } from '../stats';
import { setRefreshVariableListHandler } from '../variableListRefresh';
import {
  getLastRendererDatasetSelectedVariable,
  getRendererDatasetSelectedVariable,
  getRendererDatasetSelectionKind,
  setLastRendererDatasetSelectedVariable,
  setRendererDatasetSelectedVariable,
  setRendererDatasetSelectionKind,
} from '../datasetSelectionState';
import { shouldSuppressCommit } from '../commitControlState';
import {
  getRendererVariableMetadataCache,
  getRendererVariableNamesCache,
  getRendererVariablePrefetchPromise,
  setRendererVariableListLoading,
  setRendererVariableMetadataCache,
  setRendererVariableNamesCache,
  setRendererVariablePrefetchPromise,
} from '../variableCacheState';
import {
  getRendererWeightVariableName,
  setRendererWeightVariableName,
} from '../weightVariableState';
import { loadVariableDetails } from '../stats';
import { updateDocAddButtons } from './toolbar';
import { createLifecycleOwnerRegistry } from '../lifecycleOwners';
import { runOwnedMutation, runOwnedTask } from '../ownedAsync';
import type { DatasetTreeUiState, TreeNode, TreeUiSnapshot, VariableMeta } from './tree.types';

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
  let bottomTab: 'stats' | 'doc' = prevDataset?.bottomTab ?? 'stats';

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
  const variableColumns = [
    { key: 'rownum', label: '#', min: 25, default: 25 },
    { key: 'name', label: i18n.t('page.variables.name'), min: 90, default: 160 },
    { key: 'label', label: i18n.t('page.variables.label'), min: 120, default: 200 },
    { key: 'type', label: i18n.t('page.variables.type'), min: 70, default: 100 },
    { key: 'width', label: i18n.t('page.variables.width'), min: 60, default: 60 },
    { key: 'decimals', label: i18n.t('page.variables.decimals'), min: 60, default: 90 },
    { key: 'measure', label: i18n.t('page.variables.measure'), min: 90, default: 120 },
    { key: 'weight', label: i18n.t('page.variables.weight'), min: 60, default: 60 },
  ] as const;

  const columnWidthStorageKey = 'variableTableWidths';
  const loadColumnWidths = (): number[] => {
    try {
      const raw = localStorage.getItem(columnWidthStorageKey);
      if (!raw) throw new Error('no widths');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('invalid widths');
      const numeric = parsed.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
      if (numeric.some((n) => n === null)) throw new Error('invalid width entry');
      if (numeric.length !== variableColumns.length) throw new Error('width length mismatch');
      return numeric as number[];
    } catch {
      return variableColumns.map((col) => col.default);
    }
  };
  let variableColumnWidths = loadColumnWidths();
  const persistColumnWidths = () => {
    try {
      localStorage.setItem(columnWidthStorageKey, JSON.stringify(variableColumnWidths));
    } catch {}
  };

  const normalizeVariableMetadata = (payload: unknown): VariableMeta[] => {
    const normalizeMissing = (val: unknown): string | number | null => {
      if (val === null || val === undefined) return null;
      if (typeof val === 'string') {
        const t = val.trim();
        if (!t) return null;
        const u = t.toUpperCase();
        if (u === 'NA' || u === 'NAN' || u === 'NULL' || u === 'UNDEFINED') return null;
        return t;
      }
      if (typeof val === 'number') return Number.isFinite(val) ? val : null;
      if (typeof val === 'boolean') return val ? 1 : 0;
      return String(val);
    };
    const asBool = (val: unknown): boolean | undefined => {
      if (typeof val === 'boolean') return val;
      if (typeof val === 'number') return !Number.isNaN(val) && val !== 0;
      if (typeof val === 'string') {
        const t = val.trim().toLowerCase();
        if (t === 'true' || t === '1' || t === 'yes') return true;
        if (t === 'false' || t === '0' || t === 'no') return false;
      }
      return undefined;
    };
    const normalizeMeasure = (val: unknown): string => {
      if (val === null || val === undefined) return '';
      const s = String(val).trim().toLowerCase();
      if (!s || s === 'na' || s === 'null' || s === 'undefined' || s === 'unspecified') return '';
      if (s === 'nominal' || s === 'ordinal' || s === 'interval' || s === 'ratio' || s === 'percent' || s === 'other') return s;
      return '';
    };

    if (Array.isArray(payload)) {
      return payload
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return null;

          const obj = entry as Record<string, unknown>;
          const name = obj.name ?? (obj.Name as unknown);
          if (typeof name !== 'string') return null;

          const possibleWeight = asBool(obj.possible_weight ?? (obj as any).Possible_weight ?? (obj as any).possible_weight);
          const hasExtraDoc = asBool((obj as any).has_more_doc ?? (obj as any).Has_more_doc ?? (obj as any).hasExtraDoc);
          return {
            name,
            label: typeof obj.label === 'string' ? obj.label : (typeof obj.Label === 'string' ? obj.Label : ''),
            type: typeof obj.type === 'string' ? obj.type : (typeof obj.Type === 'string' ? obj.Type : ''),
            width: normalizeMissing(obj.width ?? (obj.Width as unknown ?? null)),
            decimals: normalizeMissing(obj.decimals ?? (obj.Decimals as unknown ?? null)),
            measure: normalizeMeasure(obj.measure ?? (obj.Measure as unknown ?? '')),
            possible_weight: possibleWeight,
            has_more_doc: hasExtraDoc ?? null,
          } as VariableMeta;
        })
        .filter((v): v is VariableMeta => !!v && !!v.name);
    }
    if (payload && typeof payload === 'object') {
      const obj = payload as Record<string, unknown>;
      const names = Array.isArray(obj.name) ? obj.name : (Array.isArray((obj as any).Name) ? (obj as any).Name : []);
      if (Array.isArray(names) && names.length) {
        const getField = (key: string) => (Array.isArray((obj as any)[key]) ? (obj as any)[key] : []);
        const labels = getField('label').length ? getField('label') : getField('Label');
        const types = getField('type').length ? getField('type') : getField('Type');
        const widths = getField('width').length ? getField('width') : getField('Width');
        const decimals = getField('decimals').length ? getField('decimals') : getField('Decimals');
        const measures = getField('measure').length ? getField('measure') : getField('Measure');
        const possibleWeights = getField('possible_weight').length ? getField('possible_weight') : getField('Possible_weight');
        const hasMoreDocs = getField('has_more_doc').length ? getField('has_more_doc') : getField('Has_more_doc');
        const len = names.length;
        const rows: VariableMeta[] = [];
        for (let i = 0; i < len; i += 1) {
          rows.push({
            name: String(names[i] ?? ''),
            label: labels[i] !== undefined ? String(labels[i]) : '',
            type: types[i] !== undefined ? String(types[i]) : '',
            width: widths[i] !== undefined ? normalizeMissing(widths[i]) : null,
            decimals: decimals[i] !== undefined ? normalizeMissing(decimals[i]) : null,
            measure: normalizeMeasure(measures[i]),
            possible_weight: possibleWeights[i] !== undefined ? asBool(possibleWeights[i]) : undefined,
            has_more_doc: hasMoreDocs[i] !== undefined ? (asBool(hasMoreDocs[i]) ?? null) : null,
          });
        }
        return rows.filter((r) => !!r.name);
      }
    }
    return [];
  };

  const updateVariableCache = (variables: VariableMeta[]) => {
    cachedVariableMetadata = variables;
    cachedVariableNames = variables.map((v) => v.name);
    setRendererVariableMetadataCache([...variables]);
    setRendererVariableNamesCache([...cachedVariableNames]);
  };

  const renderVariableTable = (vars: VariableMeta[]) => {
    const tableOwner = ariaTreeOwners.begin(`${ownerKey}:variable-table`);
    if (!variableAreaEl) return;
    const ownedTimers = new Set<ReturnType<typeof setTimeout>>();
    const scheduleOwnedTimeout = (callback: () => void, delay: number) => {
      const timer = setTimeout(() => {
        ownedTimers.delete(timer);
        if (!tableOwner.signal.aborted) callback();
      }, delay);
      ownedTimers.add(timer);
      return timer;
    };
    tableOwner.onDispose(() => {
      for (const timer of ownedTimers) clearTimeout(timer);
      ownedTimers.clear();
    });
    let varsOrder: VariableMeta[] = [...vars];
    variableAreaEl.innerHTML = '';
    variableAreaEl.classList.add('variables-table-area');
    const table = document.createElement('div');
    table.className = 'vars-table';
    table.style.setProperty('--vars-grid-template', variableColumnWidths.map((w) => `${w}px`).join(' '));

    const header = document.createElement('div');
    header.className = 'vars-table__header';
    variableColumns.forEach((col, idx) => {
      const cell = document.createElement('div');
      cell.className = 'vars-table__cell vars-table__cell--head';
      cell.dataset.column = col.key;
      cell.textContent = col.label;
      const resizer = document.createElement('span');
      resizer.className = 'vars-table__resizer';
      let startX = 0;
      let startWidth = 0;
      const onMouseMove = (event: MouseEvent) => {
        const delta = event.clientX - startX;
        const next = Math.max(col.min, Math.round(startWidth + delta));
        variableColumnWidths[idx] = next;
        table.style.setProperty('--vars-grid-template', variableColumnWidths.map((w) => `${w}px`).join(' '));
      };
      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        persistColumnWidths();
      };
      tableOwner.onDispose(() => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      });
      resizer.addEventListener('mousedown', (event) => {
        event.preventDefault();
        startX = event.clientX;
        startWidth = variableColumnWidths[idx];
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
      });
      cell.appendChild(resizer);
      header.appendChild(cell);
    });
    table.appendChild(header);

    const body = document.createElement('div');
    body.className = 'vars-table__body';

    if (!vars.length) {
      const empty = document.createElement('p');
      empty.className = 'vars-table__empty';
      empty.textContent = i18n.t('page.variables.none') || 'No variables available.';
      body.appendChild(empty);
    } else {
      let varsOrder = [...vars];
      const typeOptions: Array<{ value: string; label: string }> = [
        { value: 'string', label: i18n.t('page.variables.type.string') },
        { value: 'numeric', label: i18n.t('page.variables.type.numeric') },
        { value: 'date', label: i18n.t('page.variables.type.date') },
      ];
      const measureOptions: Array<{ value: string; label: string }> = [
        { value: 'nominal', label: i18n.t('page.variables.measure.nominal') },
        { value: 'ordinal', label: i18n.t('page.variables.measure.ordinal') },
        { value: 'interval', label: i18n.t('page.variables.measure.interval') },
        { value: 'ratio', label: i18n.t('page.variables.measure.ratio') },
        { value: 'percent', label: i18n.t('page.variables.measure.percent') },
        { value: 'other', label: i18n.t('page.variables.measure.other') },
      ];

      const refreshVariableList = async (selectedName?: string) => {
        const bodyElBefore = document.querySelector('.vars-table__body') as HTMLElement | null;
        const prevScrollTop = bodyElBefore?.scrollTop ?? 0;
        const metadata = await runOwnedTask(
          tableOwner,
          () => invokeTypedMain(IpcInvoke.variableMetadata),
        );
        if (metadata.status === 'completed') {
          const variables = normalizeVariableMetadata(metadata.value);
          if (variables.length) {
            updateVariableCache(variables);
            renderVariableTable(variables);
            const bodyElAfter = document.querySelector('.vars-table__body') as HTMLElement | null;
            if (bodyElAfter) bodyElAfter.scrollTop = prevScrollTop;
            if (selectedName) {
              datasetSelectionKind = 'variable';
              datasetSelectedVariable = selectedName;
              setRendererDatasetSelectionKind(datasetSelectionKind);
              setRendererDatasetSelectedVariable(datasetSelectedVariable);
              setLastRendererDatasetSelectedVariable(datasetSelectedVariable);
              persistTreeState();
              void loadVariableDetails(selectedName, { statsOnly: true });
            }
          }
        } else if (metadata.status === 'failed') {
          const message = metadata.error instanceof Error ? metadata.error.message : String(metadata.error);
          try { coms.sendTo('main', 'showMessageBox', 'error', 'Variable Metadata Failed', message); } catch {}
        }
      };

      // Allow other panes (e.g. Documentation edits) to refresh the variables list.
      setRefreshVariableListHandler(refreshVariableList);
      tableOwner.onDispose(() => setRefreshVariableListHandler(null));

      vars.forEach((v) => {
        const row = document.createElement('div');
        row.className = 'vars-table__row';
        row.setAttribute('role', 'row');
        row.tabIndex = 0;
        row.dataset.varName = v.name;
        row.dataset.possibleWeightHydrated = typeof v.possible_weight === 'boolean' ? 'true' : 'false';
        if (datasetSelectionKind === 'variable' && datasetSelectedVariable === v.name) {
          row.classList.add('is-selected');
        }

        const makeInputCell = (key: string, value: string) => {
          const cell = document.createElement('div');
          cell.className = 'vars-table__cell vars-table__cell--input';
          cell.dataset.column = key;
          const input = document.createElement('input');
          input.type = 'text';
          input.value = value;
          input.dataset.committedValue = value;
          input.className = 'vars-table__input';
          if (key === 'label') {
            input.title = value || '';
            input.addEventListener('input', () => {
              input.title = input.value || '';
            });
          }
          cell.appendChild(input);
          return cell;
        };

        const makeNumberCell = (key: string, value: string) => {
          const cell = document.createElement('div');
          cell.className = 'vars-table__cell vars-table__cell--input';
          cell.dataset.column = key;
          const input = document.createElement('input');
          input.type = 'number';
          input.type = 'text';
          input.value = value;
          input.dataset.committedValue = value;
          input.className = 'vars-table__input vars-table__input--number';
          inputfilters.setIntegers([input]);
          cell.appendChild(input);
          return cell;
        };

        const makeSelectCell = (
          key: string,
          value: string,
          options: Array<{ value: string; label: string }>
        ) => {
          const cell = document.createElement('div');
          cell.className = 'vars-table__cell vars-table__cell--input';
          cell.dataset.column = key;
          const select = document.createElement('select') as HTMLSelectElement;
          select.className = 'custom-select';
          select.classList.add('vars-table__select');
          if (key === 'measure' || key === 'type') {
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = '---';
            placeholder.selected = !value;
            select.appendChild(placeholder);
          }
          options.forEach((opt) => {
            const option = document.createElement('option');
            option.value = opt.value;
            option.textContent = opt.label;
            if (opt.value.toLowerCase() === (value || '').toLowerCase()) option.selected = true;
            select.appendChild(option);
          });
          select.dataset.committedValue = select.value;
          cell.appendChild(select);
          const arrow = document.createElement('span');
          arrow.className = 'vars-select-arrow';
          arrow.textContent = '\u25BC';
          cell.appendChild(arrow);
          return cell;
        };

        const rowNumCell = document.createElement('div');
        rowNumCell.className = 'vars-table__cell vars-table__cell--rownum';
        rowNumCell.dataset.column = 'rownum';
        row.appendChild(rowNumCell);

        row.appendChild(makeInputCell('name', v.name ?? ''));
        row.appendChild(makeInputCell('label', v.label ?? ''));
        const typeCell = makeSelectCell('type', v.type ?? '', typeOptions);
        row.appendChild(typeCell);
        const widthCell = makeNumberCell('width', v.width !== undefined && v.width !== null ? String(v.width) : '');
        row.appendChild(widthCell);
        const decimalsCell = makeNumberCell('decimals', v.decimals !== undefined && v.decimals !== null ? String(v.decimals) : '');
        row.appendChild(decimalsCell);
        row.appendChild(makeSelectCell('measure', v.measure ?? '', measureOptions));

        const typeSelect = typeCell.querySelector('select') as HTMLSelectElement | null;
        const decimalsInput = decimalsCell.querySelector('input') as HTMLInputElement | null;
        const syncDecimalsDisabled = () => {
          if (!typeSelect || !decimalsInput) return;
          const t = (typeSelect.value || '').toLowerCase();
          const isString = t === 'string';
          decimalsInput.readOnly = isString;
          decimalsInput.classList.toggle('vars-table__input--readonly', isString);
        };
        syncDecimalsDisabled();
        if (typeSelect) {
          typeSelect.addEventListener('change', syncDecimalsDisabled);
        }

        const weightCell = document.createElement('div');
        weightCell.className = 'vars-table__cell vars-table__cell--weight';
        const weightCheckbox = utils.makeCheckbox(getRendererWeightVariableName() === v.name);
        const applyWeightAvailability = (weightAllowed: boolean) => {
          weightCell.classList.toggle('vars-table__cell--readonly', !weightAllowed);
          weightCheckbox.classList.toggle('custom-checkbox--disabled', !weightAllowed);
          weightCheckbox.setAttribute('aria-disabled', weightAllowed ? 'false' : 'true');
          weightCheckbox.tabIndex = weightAllowed ? 0 : -1;
        };
        applyWeightAvailability(v.possible_weight === true);
        const toggleWeight = () => {
          if (weightCheckbox.getAttribute('aria-disabled') === 'true') return;
          const next = weightCheckbox.getAttribute('aria-checked') === 'true';
          const newState = !next;
          weightCheckbox.setAttribute('aria-checked', newState ? 'true' : 'false');
          const currentWeightVariableName = getRendererWeightVariableName();
          setRendererWeightVariableName(newState ? v.name : (currentWeightVariableName === v.name ? null : currentWeightVariableName));
          const currentStatsVar = getCurrentStatsVariable();
          if (currentStatsVar) {
            void loadVariableDetails(currentStatsVar, { statsOnly: true });
          }
        };
        weightCheckbox.addEventListener('click', (event) => {
          if (weightCheckbox.getAttribute('aria-disabled') === 'true') {
            // Let the row click handler treat this as a normal variable selection.
            return;
          }
          event.stopPropagation();
          toggleWeight();
        });
        weightCheckbox.addEventListener('keydown', (event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            toggleWeight();
          }
        });
        weightCell.appendChild(weightCheckbox);
        row.appendChild(weightCell);

        const selectRow = () => {
          if (datasetSelectionKind === 'variable' && datasetSelectedVariable === v.name) return;
          const allRows = body.querySelectorAll('.vars-table__row');
          allRows.forEach((r) => r.classList.remove('is-selected'));
          row.classList.add('is-selected');
          datasetSelectionKind = 'variable';
          datasetSelectedVariable = v.name;
          setRendererDatasetSelectionKind(datasetSelectionKind);
          setRendererDatasetSelectedVariable(datasetSelectedVariable);
          setLastRendererDatasetSelectedVariable(datasetSelectedVariable);
          persistTreeState();
          showDatasetView();
          void loadVariableDetails(v.name);
          if (isDocTabActive()) {
            ensureDocLayout();
            coms.send('docVarChanged');
          }
          updateDocAddButtons();
        };

        // No special click handler needed for the Dec. cell:
        // clicks on a readonly input still bubble to the row and trigger selectRow().

        row.addEventListener('click', (event) => {
          const target = event.target as HTMLElement | null;
          const weightAllowed = weightCheckbox.getAttribute('aria-disabled') !== 'true';
          if (weightAllowed && target && target.closest('.vars-table__cell--weight')) return;
          selectRow();
        });
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selectRow();
          }
        });

        body.appendChild(row);

        const applyVarPatch = async (currentName: string, patch: Record<string, unknown>) => {
          let nextName = currentName;
          const outcome = await runOwnedMutation(tableOwner, {
            execute: () => invokeTypedMain(IpcInvoke.updateVariableMeta, currentName, patch),
            isSuccess: (res) => !!res && typeof res === 'object' && (res as any).ok === true,
            reject: (res) => {
              const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
              try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
            },
            fail: () => {
              try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', 'apply failed'); } catch {}
            },
            commit: (res) => {
              nextName = typeof (res as any).name === 'string' ? String((res as any).name) : currentName;
            },
          });
          return outcome.status === 'committed'
            ? { ok: true as const, name: nextName, stale: false }
            : { ok: false as const, stale: outcome.status === 'stale' };
        };

        // Wire variable metadata edits -> backend updates
        try {
          const nameInput = row.querySelector('.vars-table__cell[data-column="name"] input') as HTMLInputElement | null;
          const labelInput = row.querySelector('.vars-table__cell[data-column="label"] input') as HTMLInputElement | null;
          const typeSelect = row.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
          const widthInput = row.querySelector('.vars-table__cell[data-column="width"] input') as HTMLInputElement | null;
          const decimalsInput2 = row.querySelector('.vars-table__cell[data-column="decimals"] input') as HTMLInputElement | null;
          const measureSelect = row.querySelector('.vars-table__cell[data-column="measure"] select') as HTMLSelectElement | null;

          const originalName = v.name;

          if (labelInput) {
            let commitInFlight = false;
            // Fast UI sync: while typing a variable label, mirror into Documentation var/labl
            // (no backend roundtrip). The backend apply still happens on blur/change.
            let patchTimer: any = null;
            tableOwner.onDispose(() => { if (patchTimer) clearTimeout(patchTimer); });
            const scheduleDocPatch = () => {
              try {
                if (!isDocTabActive()) return;
                if (getRendererDatasetSelectionKind() !== 'variable' || getRendererDatasetSelectedVariable() !== originalName) return;
                if (patchTimer) clearTimeout(patchTimer);
                patchTimer = scheduleOwnedTimeout(() => {
                  try { coms.send('docPatchVarLabel', { varName: originalName, label: String(labelInput.value ?? '') }); } catch {}
                }, 40);
              } catch {}
            };
            labelInput.addEventListener('input', () => scheduleDocPatch());
            const apply = async () => {
              if (commitInFlight) return;
              if (shouldSuppressCommit()) return;
              const prev = String(labelInput.dataset.committedValue ?? '');
              const next = String(labelInput.value ?? '').trim();
              if (next === String(prev ?? '').trim()) return;
              commitInFlight = true;
              try {
                const r = await applyVarPatch(originalName, { label: next });
                if (r.stale) return;
                if (!r.ok) {
                  labelInput.value = prev;
                  labelInput.title = prev || '';
                  try { coms.send('docPatchVarLabel', { varName: originalName, label: prev }); } catch {}
                  return;
                }
                labelInput.dataset.committedValue = next;
                void refreshVariableList(r.name);
                // Keep Documentation view in sync immediately when editing in Variables area.
                try { coms.send('docVarChanged'); } catch {}
              } finally {
                commitInFlight = false;
              }
            };
            labelInput.addEventListener('blur', () => { void apply(); });
            labelInput.addEventListener('change', () => { void apply(); });
          }

          if (typeSelect) {
            let commitInFlight = false;
            const apply = async () => {
              if (commitInFlight) return;
              const prev = String(typeSelect.dataset.committedValue ?? '');
              const next = String(typeSelect.value ?? '').trim();
              if (!next || next === prev) return;
              try {
                if (isDocTabActive()) {
                  coms.send('docPatchVarType', { varName: originalName, type: next });
                }
              } catch {}
              commitInFlight = true;
              try {
                const r = await applyVarPatch(originalName, { type: next });
                if (r.stale) return;
                if (!r.ok) {
                  typeSelect.value = prev;
                  syncDecimalsDisabled();
                  try { coms.send('docPatchVarType', { varName: originalName, type: prev }); } catch {}
                  return;
                }
                typeSelect.dataset.committedValue = next;
                void refreshVariableList(r.name);
              } finally {
                commitInFlight = false;
              }
            };
            typeSelect.addEventListener('change', () => { void apply(); });
          }

          if (measureSelect) {
            let commitInFlight = false;
            const apply = async () => {
              if (commitInFlight) return;
              const prev = String(measureSelect.dataset.committedValue ?? '');
              const next = String(measureSelect.value ?? '').trim();
              if (next === prev) return;
              try {
                if (isDocTabActive()) {
                  coms.send('docPatchVarNature', { varName: originalName, nature: next });
                }
              } catch {}
              commitInFlight = true;
              try {
                const r = await applyVarPatch(originalName, { measure: next });
                if (r.stale) return;
                if (!r.ok) {
                  measureSelect.value = prev;
                  try { coms.send('docPatchVarNature', { varName: originalName, nature: prev }); } catch {}
                  return;
                }
                const nextName = r.name || originalName;
                // Avoid full table reload for measure edits; patch row/cache in place.
                try {
                  const nextMeasure = next.toLowerCase();
                  if (measureSelect.value !== nextMeasure) measureSelect.value = nextMeasure;
                  measureSelect.dataset.committedValue = nextMeasure;
                  if (cachedVariableMetadata) {
                    const idx = cachedVariableMetadata.findIndex((x) => x.name === nextName || x.name === originalName);
                    if (idx >= 0) {
                      cachedVariableMetadata[idx] = { ...cachedVariableMetadata[idx], measure: nextMeasure, name: nextName };
                      setRendererVariableMetadataCache([...cachedVariableMetadata]);
                    }
                  }
                } catch {}
              } finally {
                commitInFlight = false;
              }
            };
            measureSelect.addEventListener('change', () => { void apply(); });
          }

        const wireIntField = (input: HTMLInputElement | null, key: 'width' | 'decimals') => {
          if (!input) return;
            let commitInFlight = false;
            if (key === 'width') {
              let patchTimer: any = null;
              tableOwner.onDispose(() => { if (patchTimer) clearTimeout(patchTimer); });
              const scheduleDocPatch = () => {
                try {
                  if (!isDocTabActive()) return;
                  if (getRendererDatasetSelectionKind() !== 'variable' || getRendererDatasetSelectedVariable() !== originalName) return;
                  if (patchTimer) clearTimeout(patchTimer);
                  patchTimer = scheduleOwnedTimeout(() => {
                    try { coms.send('docPatchVarWidth', { varName: originalName, width: String(input.value ?? '') }); } catch {}
                  }, 40);
                } catch {}
              };
              input.addEventListener('input', () => scheduleDocPatch());
            }
            // Fast UI sync: while typing Decimals, mirror into Documentation var@dcml
            // (no backend roundtrip). Backend commit still happens on blur/change.
            if (key === 'decimals') {
              let patchTimer: any = null;
              tableOwner.onDispose(() => { if (patchTimer) clearTimeout(patchTimer); });
              const scheduleDocPatch = () => {
                try {
                  if (!isDocTabActive()) return;
                  if (getRendererDatasetSelectionKind() !== 'variable' || getRendererDatasetSelectedVariable() !== originalName) return;
                  if (patchTimer) clearTimeout(patchTimer);
                  patchTimer = scheduleOwnedTimeout(() => {
                    try { coms.send('docPatchVarDcml', { varName: originalName, dcml: String(input.value ?? '') }); } catch {}
                  }, 40);
                } catch {}
              };
              input.addEventListener('input', () => scheduleDocPatch());
            }
            const apply = async () => {
              if (commitInFlight) return;
              if (shouldSuppressCommit()) return;
              const prev = String(input.dataset.committedValue ?? '');
              const raw = String(input.value ?? '').trim();
              if (raw === String(prev ?? '').trim()) return;
              const patch: Record<string, unknown> = {};
              patch[key] = raw === '' ? '' : Number(raw);
              commitInFlight = true;
              try {
                const r = await applyVarPatch(originalName, patch);
                if (r.stale) return;
                if (!r.ok) {
                  input.value = prev;
                  const eventName = key === 'width' ? 'docPatchVarWidth' : 'docPatchVarDcml';
                  try { coms.send(eventName, { varName: originalName, [key === 'width' ? 'width' : 'dcml']: prev }); } catch {}
                  return;
                }
                const nextName = r.name || originalName;
                try {
                  const normalizedValue = raw === '' ? '' : String(Number(raw));
                  input.value = normalizedValue;
                  input.dataset.committedValue = normalizedValue;
                  if (cachedVariableMetadata) {
                    const idx = cachedVariableMetadata.findIndex((x) => x.name === nextName || x.name === originalName);
                    if (idx >= 0) {
                      cachedVariableMetadata[idx] = {
                        ...cachedVariableMetadata[idx],
                        [key]: normalizedValue === '' ? null : Number(normalizedValue),
                        name: nextName,
                      } as VariableMeta;
                      setRendererVariableMetadataCache([...cachedVariableMetadata]);
                    }
                  }
                } catch {}
              } finally {
                commitInFlight = false;
              }
            };
            input.addEventListener('blur', () => { void apply(); });
            input.addEventListener('change', () => { void apply(); });
          };
          wireIntField(widthInput, 'width');
          wireIntField(decimalsInput2, 'decimals');

          if (nameInput) {
            let commitInFlight = false;
            // Fast UI sync: while typing a variable name, mirror into Documentation var@name
            // (no backend roundtrip). The backend rename still happens on blur/change.
            let patchTimer: any = null;
            tableOwner.onDispose(() => { if (patchTimer) clearTimeout(patchTimer); });
            const scheduleDocPatch = () => {
              try {
                if (!isDocTabActive()) return;
                if (getRendererDatasetSelectionKind() !== 'variable' || getRendererDatasetSelectedVariable() !== originalName) return;
                if (patchTimer) clearTimeout(patchTimer);
                patchTimer = scheduleOwnedTimeout(() => {
                  try { coms.send('docPatchVarName', { varName: originalName, name: String(nameInput.value ?? '') }); } catch {}
                }, 40);
              } catch {}
            };
            nameInput.addEventListener('input', () => scheduleDocPatch());
            const apply = async () => {
              if (commitInFlight) return;
              if (shouldSuppressCommit()) return;
              const prev = String(nameInput.dataset.committedValue ?? originalName);
              const next = String(nameInput.value ?? '').trim();
              if (!next || next === prev) return;
              commitInFlight = true;
              try {
                const r = await applyVarPatch(originalName, { name: next });
                if (r.stale) return;
                if (!r.ok) {
                  nameInput.value = prev;
                  try { coms.send('docPatchVarName', { varName: originalName, name: prev }); } catch {}
                  return;
                }
                nameInput.dataset.committedValue = r.name;
                // Keep selection in sync with rename
                if (getRendererWeightVariableName() === originalName) {
                  setRendererWeightVariableName(r.name);
                }
                void refreshVariableList(r.name);
              } finally {
                commitInFlight = false;
              }
            };
            nameInput.addEventListener('blur', () => { void apply(); });
            nameInput.addEventListener('change', () => { void apply(); });
          }
        } catch {}
      });
      // Progressive hydration: if user scrolls fast and visible rows still show placeholder/incomplete
      // metadata, trigger a throttled refresh immediately.
      try {
        let visibleProbeTimer: any = null;
        let visibleProbeInFlight = false;
        let pauseVisibleProbeUntil = 0;
        const visibleProbeBatchSize = 20;
        const attemptedOneShot = new Set<string>();
        const inFlightOneShot = new Set<string>();
        const visibleProbeRetries = new Map<string, number>();
        const maxVisibleProbeRetries = 3;
        const parseNumberCell = (row: HTMLElement, col: 'width' | 'decimals'): string => {
          const input = row.querySelector(`.vars-table__cell[data-column="${col}"] input`) as HTMLInputElement | null;
          return String(input?.value ?? '').trim();
        };
        const patchRowFromMeta = (row: HTMLElement, meta: VariableMeta) => {
          const setInput = (col: string, value: string) => {
            const input = row.querySelector(`.vars-table__cell[data-column="${col}"] input`) as HTMLInputElement | null;
            if (!input) return;
            input.dataset.committedValue = value;
            if (document.activeElement !== input) input.value = value;
          };
          const setSelect = (col: string, value: string) => {
            const sel = row.querySelector(`.vars-table__cell[data-column="${col}"] select`) as HTMLSelectElement | null;
            if (!sel) return;
            const raw = String(value ?? '').trim();
            if (!raw) return;
            const target = raw.toLowerCase();
            const opt = Array.from(sel.options).find((o) => String(o.value || '').trim().toLowerCase() === target);
            if (opt) {
              sel.dataset.committedValue = opt.value;
              if (document.activeElement !== sel && sel.value !== opt.value) sel.value = opt.value;
            }
          };
          if (typeof meta.name === 'string' && meta.name) row.dataset.varName = meta.name;
          if (typeof meta.label === 'string') setInput('label', meta.label);
          if (typeof meta.type === 'string') setSelect('type', meta.type);
          if (meta.width !== undefined && meta.width !== null) setInput('width', String(meta.width));
          if (meta.decimals !== undefined && meta.decimals !== null) setInput('decimals', String(meta.decimals));
          if (typeof meta.measure === 'string') setSelect('measure', meta.measure);
          if (typeof meta.possible_weight === 'boolean') {
            row.dataset.possibleWeightHydrated = 'true';
            const weightCell = row.querySelector('.vars-table__cell--weight') as HTMLElement | null;
            const weightCheckbox = weightCell?.querySelector('.custom-checkbox') as HTMLElement | null;
            if (weightCell && weightCheckbox) {
              const weightAllowed = meta.possible_weight === true;
              weightCell.classList.toggle('vars-table__cell--readonly', !weightAllowed);
              weightCheckbox.classList.toggle('custom-checkbox--disabled', !weightAllowed);
              weightCheckbox.setAttribute('aria-disabled', weightAllowed ? 'false' : 'true');
              weightCheckbox.tabIndex = weightAllowed ? 0 : -1;
            }
          }
          // Keep Dec. readonly state aligned when type changes programmatically.
          const typeSel = row.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
          const decInput = row.querySelector('.vars-table__cell[data-column="decimals"] input') as HTMLInputElement | null;
          if (typeSel && decInput) {
            const t = String(typeSel.value || '').toLowerCase();
            const isString = t === 'string';
            decInput.readOnly = isString;
            decInput.classList.toggle('vars-table__input--readonly', isString);
          }
        };
        const isVisibleRowIncomplete = (row: HTMLElement): boolean => {
          if (row.dataset.possibleWeightHydrated !== 'true') return true;
          const typeSel = row.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
          if (!typeSel) return true;
          const t = String(typeSel.value ?? '').trim();
          if (!t) return true;
          const isString = t.toLowerCase() === 'string';
          const width = parseNumberCell(row, 'width');
          const decimals = parseNumberCell(row, 'decimals');
          if (!width) return true;
          if (!isString && !decimals) return true;
          return false;
        };
        const probeVisibleRows = async () => {
          if (tableOwner.signal.aborted || visibleProbeInFlight) return;
          if (Date.now() < pauseVisibleProbeUntil) {
            scheduleOwnedTimeout(() => { void probeVisibleRows(); }, Math.max(40, pauseVisibleProbeUntil - Date.now()));
            return;
          }
          const viewportTop = body.scrollTop;
          const viewportBottom = viewportTop + body.clientHeight;
          const viewportGeometryAvailable = body.clientHeight > 0;
          const rows = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'));
          const targets: Array<{ row: HTMLElement; name: string }> = [];
          for (const row of rows) {
            const top = row.offsetTop;
            const bottom = top + row.offsetHeight;
            const visible = !viewportGeometryAvailable || (bottom > viewportTop && top < viewportBottom);
            if (!visible) continue;
            const name = String(row.dataset.varName ?? '').trim();
            if (!name) continue;
            const retries = visibleProbeRetries.get(name) ?? 0;
            if (isVisibleRowIncomplete(row) && retries < maxVisibleProbeRetries && !attemptedOneShot.has(name) && !inFlightOneShot.has(name)) {
              targets.push({ row, name });
            }
          }
          if (!targets.length) return;
          visibleProbeInFlight = true;
          let processed = 0;
          let shouldRetry = false;
          try {
            const batch = targets.slice(0, visibleProbeBatchSize);
            for (const { name } of batch) inFlightOneShot.add(name);
            try {
              const names = batch.map((x) => x.name);
              const rowsPayload: unknown = await invokeTypedMain(IpcInvoke.variableMetaBatch, names);
              if (tableOwner.signal.aborted) return;
              const normalized = normalizeVariableMetadata(rowsPayload);
              const byName = new Map<string, VariableMeta>();
              normalized.forEach((m) => byName.set(String(m.name || ''), m));
              for (const { row, name } of batch) {
                const meta = byName.get(name);
                if (!meta) {
                  const retries = (visibleProbeRetries.get(name) ?? 0) + 1;
                  visibleProbeRetries.set(name, retries);
                  shouldRetry = shouldRetry || retries < maxVisibleProbeRetries;
                  if (retries >= maxVisibleProbeRetries) {
                    row.dataset.metadataState = 'error';
                    row.title = 'Variable metadata could not be loaded.';
                  }
                  continue;
                }
                patchRowFromMeta(row, meta);
                visibleProbeRetries.delete(name);
                delete row.dataset.metadataState;
                row.removeAttribute('title');
                if (cachedVariableMetadata) {
                  const idx = cachedVariableMetadata.findIndex((x) => x.name === name);
                  if (idx >= 0) cachedVariableMetadata[idx] = { ...cachedVariableMetadata[idx], ...meta };
                }
                const orderIdx = varsOrder.findIndex((x) => x.name === name);
                if (orderIdx >= 0) varsOrder[orderIdx] = { ...varsOrder[orderIdx], ...meta };
                processed += 1;
                attemptedOneShot.add(name);
              }
              if (cachedVariableMetadata) {
                setRendererVariableMetadataCache([...cachedVariableMetadata]);
              }
            } catch {
              for (const { row, name } of batch) {
                visibleProbeRetries.set(name, maxVisibleProbeRetries);
                row.dataset.metadataState = 'error';
                row.title = 'Variable metadata could not be loaded.';
              }
            } finally {
              for (const { name } of batch) inFlightOneShot.delete(name);
            }
          } finally {
            visibleProbeInFlight = false;
            // Drain viewport progressively even without additional user scroll events.
            if (processed > 0 || shouldRetry) {
              scheduleOwnedTimeout(() => { void probeVisibleRows(); }, shouldRetry ? 250 : 40);
            }
          }
        };
        const scheduleVisibleProbe = () => {
          if (visibleProbeTimer) clearTimeout(visibleProbeTimer);
          visibleProbeTimer = scheduleOwnedTimeout(() => { void probeVisibleRows(); }, 90);
        };
        body.addEventListener('scroll', () => scheduleVisibleProbe());
        const frame = requestAnimationFrame(() => {
          if (!tableOwner.signal.aborted) scheduleVisibleProbe();
        });
        tableOwner.onDispose(() => cancelAnimationFrame(frame));

        // Deprioritize visible-row hydration immediately after explicit variable selection,
        // so describe-variable (labels + stats/frequencies) is not delayed behind one-shot reads.
        try {
          body.addEventListener('click', (event) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            const row = target.closest('.vars-table__row') as HTMLElement | null;
            if (!row) return;
            pauseVisibleProbeUntil = Date.now() + 1500;
          }, true);
        } catch {}
      } catch {}
    }

    table.appendChild(body);
    variableAreaEl.appendChild(table);

    const updateRowNumbers = () => {
      const rows = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'));
      rows.forEach((r, idx) => {
        const numCell = r.querySelector<HTMLElement>('.vars-table__cell--rownum');
        if (numCell) numCell.textContent = String(idx + 1);
      });
    };

    const syncOrderFromDom = async () => {
      if (tableOwner.signal.aborted) return;
      const previousOrder = [...varsOrder];
      const orderedNames = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'))
        .map((r) => r.dataset.varName)
        .filter((n): n is string => !!n);
      const metaByName = new Map<string, VariableMeta>(varsOrder.map((item: VariableMeta) => [item.name, item]));
      const reordered = orderedNames
        .map((name) => metaByName.get(name))
        .filter((meta): meta is VariableMeta => !!meta);
      if (reordered.length === varsOrder.length) {
        const outcome = await runOwnedMutation(tableOwner, {
          execute: () => invokeTypedMain(IpcInvoke.variableOrderSet, reordered.map((x) => x.name)),
          isSuccess: (result) => result?.ok === true,
          reject: (result) => {
            renderVariableTable(previousOrder);
            try { coms.sendTo('main', 'showMessageBox', 'error', 'Reorder Failed', String(result?.error ?? result?.reason ?? 'apply failed')); } catch {}
          },
          fail: () => {
            renderVariableTable(previousOrder);
            try { coms.sendTo('main', 'showMessageBox', 'error', 'Reorder Failed', 'apply failed'); } catch {}
          },
          commit: () => {},
        });
        if (outcome.status !== 'committed') return;
        varsOrder = reordered;
        updateVariableCache(reordered);
        persistTreeState();
      }
      updateRowNumbers();
    };

    const sortable = Sortable.create(body, {
      handle: '.vars-table__cell--rownum',
      draggable: '.vars-table__row',
      animation: 120,
      ghostClass: 'vars-table__row--ghost',
      chosenClass: 'vars-table__row--dragging',
      onEnd: () => { void syncOrderFromDom(); },
    });
    tableOwner.onDispose(() => sortable.destroy());
    updateRowNumbers();
  };

  const root = document.createElement('ul');
  root.className = 'tree';
  root.setAttribute('role', 'tree');
  container.appendChild(root);
  clearTreeSelectionDom = () => {
    selectedId = null;
    if (opts?.onTreeSelectionCleared) opts.onTreeSelectionCleared();
    try { container.querySelectorAll('.tree__item.is-selected').forEach((el) => el.classList.remove('is-selected')); } catch {}
    };
  let indicator: HTMLDivElement | null = null;
  const datasetMissing = !!opts?.datasetMissing;
  if (!datasetMissing) {
    indicator = document.createElement('div');
    indicator.className = 'tree-indicator';
    indicator.setAttribute('aria-label', 'Dataset indicator');
    const icon = document.createElement('img');
    icon.className = 'tree-indicator__icon';
    icon.src = '../assets/database.svg';
    icon.alt = '';
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'tree-indicator__label tree__label';
    label.setAttribute('data-i18n', 'page.main.dataset');
    label.textContent = i18n.t('page.main.dataset');
    indicator.appendChild(icon);
    indicator.appendChild(label);
    container.appendChild(indicator);
  }
  i18n.translateDocument(document, I18N_BASE);

  // Add extra bottom spacing so the tree and inline variables
  // don't feel cramped against the scroll edge
  try {
    const spacer = document.createElement('div');
    spacer.className = 'tree-bottom-spacer';
    container.appendChild(spacer);
  } catch {}

  // Allow switching to dataset view when indicator is clicked or activated via keyboard
  if (indicator) try {
    indicator.classList.add('is-clickable');
    indicator.tabIndex = 0;
    // Insert a disclosure arrow before the label for collapsible behavior
    const arrow = document.createElement('span');
    arrow.className = 'tree__disclosure';
    indicator.insertBefore(arrow, indicator.querySelector('.tree-indicator__label'));
    const childrenHost = document.createElement('ul');
    childrenHost.className = 'tree__group tree-ds-children';
    childrenHost.setAttribute('role', 'group');
    childrenHost.style.display = 'none';
    indicator.setAttribute('aria-expanded', 'false');
    indicator.insertAdjacentElement('afterend', childrenHost);

    const clearDatasetSelection = () => {
      datasetSelectionKind = null;
      datasetSelectedVariable = null;
      setRendererDatasetSelectionKind(null);
      setRendererDatasetSelectedVariable(null);
      try { childrenHost.querySelectorAll('.tree__item.is-selected').forEach((el) => el.classList.remove('is-selected')); } catch {}
      updateDocAddButtons();
    };
    clearDatasetSelectionDom = clearDatasetSelection;

    const applyChildrenExpandedState = () => {
      indicator?.classList.toggle('is-open', dsChildrenExpanded);
      indicator?.setAttribute('aria-expanded', dsChildrenExpanded ? 'true' : 'false');
      childrenHost.style.display = dsChildrenExpanded ? 'block' : 'none';
    };

    const setChildrenExpanded = (next: boolean, skipPersist = false) => {
      dsChildrenExpanded = next;
      applyChildrenExpandedState();
      if (!skipPersist) persistTreeState();
    };

    const toggleChildren = () => {
      setChildrenExpanded(!dsChildrenExpanded);
    };

    const editorItem = document.createElement('li');
    editorItem.className = 'tree__item';
    editorItem.setAttribute('role', 'treeitem');
    const editorRow = document.createElement('div'); editorRow.className = 'tree__row';
    const editorDisc = document.createElement('span'); editorDisc.className = 'tree__disclosure is-leaf';
    const editorLabel = document.createElement('span');
    editorLabel.className = 'tree__label';
    editorLabel.setAttribute('data-i18n', 'page.main.dataEditor');
    const editorLabelText = document.createElement('span');
    editorLabelText.className = 'tree__label-text';
    editorLabelText.textContent = i18n.t('page.main.dataEditor');
    editorLabel.appendChild(editorLabelText);
    editorRow.appendChild(editorDisc); editorRow.appendChild(editorLabel);
    editorItem.appendChild(editorRow);
    editorRow.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      clearDatasetSelection();
      if (clearTreeSelectionDom) clearTreeSelectionDom();
      datasetSelectionKind = 'editor';
      datasetSelectedVariable = null;
      setRendererDatasetSelectionKind(datasetSelectionKind);
      setRendererDatasetSelectedVariable(datasetSelectedVariable);
      editorItem.classList.add('is-selected');
      showDataEditorView();
      persistTreeState();
    });
    if (datasetSelectionKind === 'editor') editorItem.classList.add('is-selected');
    childrenHost.appendChild(editorItem);

    const varsItem = document.createElement('li');
    varsItem.className = 'tree__item';
    varsItem.setAttribute('role', 'treeitem');
    const varsRow = document.createElement('div'); varsRow.className = 'tree__row';
    const varsDisc = document.createElement('span'); varsDisc.className = 'tree__disclosure is-leaf';
    varsDisc.style.visibility = 'hidden';
    const varsLabel = document.createElement('span');
    varsLabel.className = 'tree__label';
    varsLabel.setAttribute('data-i18n', 'page.main.variables');
    const varsLabelText = document.createElement('span');
    varsLabelText.className = 'tree__label-text';
    varsLabelText.textContent = i18n.t('page.main.variables');
    varsLabel.appendChild(varsLabelText);
    varsRow.appendChild(varsDisc); varsRow.appendChild(varsLabel);
    varsItem.appendChild(varsRow);
    varsItem.setAttribute('aria-expanded', 'false');
    const varsHost = document.createElement('ul');
    varsHost.className = 'tree__group tree-ds-vars';
    varsHost.setAttribute('role', 'group');
    varsHost.style.display = 'none';
    varsItem.appendChild(varsHost);
    childrenHost.appendChild(varsItem);

    let varsLoaded = Array.isArray(cachedVariableMetadata);

    const applyVarsExpandedState = () => {
      varsItem.setAttribute('aria-expanded', varsExpanded ? 'true' : 'false');
      varsHost.style.display = varsExpanded ? 'block' : 'none';
    };

    const populateVarsHost = (variables: VariableMeta[]) => {
      varsHost.innerHTML = '';
      updateVariableCache(variables);
      renderVariableTable(variables);
    };
    if (cachedVariableMetadata) populateVarsHost(cachedVariableMetadata);

    const loadVariables = async (withCover: boolean): Promise<void> => {
      if (varsLoaded) return;
      const prefetchPromise = getRendererVariablePrefetchPromise();
      if (prefetchPromise) {
        if (withCover) {
          setDatasetLoading(true);
          try { await prefetchPromise; } finally {
            if (!owner.signal.aborted) setDatasetLoading(false);
          }
        } else {
          await prefetchPromise;
        }
        if (owner.signal.aborted) return;
        const cachedMetadata = getRendererVariableMetadataCache();
        const prefetched = cachedMetadata
          ? normalizeVariableMetadata(cachedMetadata as unknown)
          : [];
        if (prefetched.length) {
          varsLoaded = true;
          populateVarsHost(prefetched);
          persistTreeState();
          return;
        }
        // Prefetch may have failed or produced empty output; fall through to direct load.
      }
      const cachedMetadata = getRendererVariableMetadataCache();
      if (cachedMetadata) {
        const cached = normalizeVariableMetadata(cachedMetadata as unknown);
        if (cached.length) {
          varsLoaded = true;
          populateVarsHost(cached);
          persistTreeState();
          return;
        }
      }
      setRendererVariableListLoading(true);
      let runner!: Promise<void>;
      runner = (async () => {
        if (withCover) setDatasetLoading(true);
        try {
          const names: unknown = await invokeTypedMain(IpcInvoke.variableNames);
          if (owner.signal.aborted) return;
          const arr = Array.isArray(names) ? (names as string[]) : [];
          const variables = arr.map((name) => ({ name: String(name) }));
          varsLoaded = true;
          populateVarsHost(variables);
          persistTreeState();
        } catch (error) {
          if (owner.signal.aborted) return;
          varsLoaded = false;
          varsHost.textContent = '';
          if (variableAreaEl) {
            variableAreaEl.innerHTML = '';
            const errorEl = document.createElement('p');
            errorEl.className = 'vars-table__empty';
            errorEl.textContent = `Variable metadata could not be loaded: ${error instanceof Error ? error.message : String(error)}`;
            variableAreaEl.appendChild(errorEl);
          }
        } finally {
          if (getRendererVariablePrefetchPromise() === runner) {
            if (withCover) setDatasetLoading(false);
            setRendererVariableListLoading(false);
            setRendererVariablePrefetchPromise(null);
          }
        }
      })();
      setRendererVariablePrefetchPromise(runner);
      await runner;
    };

    const ensureVarsLoaded = async (): Promise<void> => {
      // UX requirement: when metadata is not ready, opening Variables must show loading.
      await loadVariables(true);
    };

    const setVarsExpanded = async (nextState: boolean, skipPersist = false) => {
      if (nextState) await ensureVarsLoaded();
      if (owner.signal.aborted) return;
      varsExpanded = nextState;
      applyVarsExpandedState();
      if (nextState) {
        const bodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
        bodyEl?.dispatchEvent(new Event('scroll'));
        scheduleMountFrame(() => {
          const currentBodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
          currentBodyEl?.dispatchEvent(new Event('scroll'));
        });
      }
      if (!skipPersist) persistTreeState();
    };

    const toggleVars = async () => {
      await setVarsExpanded(!varsExpanded);
    };

    indicator.addEventListener('click', (e) => {
      e.preventDefault();
      showDatasetView();
    });
    indicator.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showDatasetView();
      }
    });

    arrow.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggleChildren(); });
    arrow.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleChildren(); }
      if (e.key === 'ArrowRight' && !dsChildrenExpanded) { e.preventDefault(); e.stopPropagation(); toggleChildren(); }
      if (e.key === 'ArrowLeft' && dsChildrenExpanded) { e.preventDefault(); e.stopPropagation(); toggleChildren(); }
    });

    varsRow.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      clearDatasetSelection();
      if (clearTreeSelectionDom) clearTreeSelectionDom();
      datasetSelectionKind = 'variable';
      if (getLastRendererDatasetSelectedVariable()) {
        datasetSelectedVariable = getLastRendererDatasetSelectedVariable();
        setRendererDatasetSelectedVariable(getLastRendererDatasetSelectedVariable());
      } else {
        datasetSelectedVariable = null;
        setRendererDatasetSelectedVariable(null);
      }
      setRendererDatasetSelectionKind(datasetSelectionKind);
      varsItem.classList.add('is-selected');
      showDatasetView();
      await setVarsExpanded(true);
      if (datasetSelectionKind === 'variable' && datasetSelectedVariable) {
        const bodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
        if (bodyEl) {
          const rows = Array.from(bodyEl.querySelectorAll<HTMLElement>('.vars-table__row'));
          rows.forEach((r) => r.classList.remove('is-selected'));
          const rowMatch = rows.find((r) => r.dataset.varName === datasetSelectedVariable);
          if (rowMatch) rowMatch.classList.add('is-selected');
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
      }
    });

    // No disclosure arrow handling for Variables; expansion managed via row click.
    applyChildrenExpandedState();
    applyVarsExpandedState();
    if (varsExpanded) void setVarsExpanded(true, true);
    if (datasetSelectionKind === 'variable') {
      varsItem.classList.add('is-selected');
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) statsBtn.disabled = false;
      if (docBtn) docBtn.disabled = false;
    }
    // Kick off background variable metadata load to avoid later cover flashes
    if (!varsLoaded && !getRendererVariablePrefetchPromise()) {
      void loadVariables(false);
    }
  } catch {}

  const renderNode = (node: TreeNode): HTMLElement => {
    const li = document.createElement('li');
    li.className = 'tree__item';
    li.setAttribute('role', 'treeitem');
    li.id = `tree-${node.id}`;
    const hasChildren = !!(node.children && node.children.length);
    if (hasChildren) {
      li.setAttribute('aria-expanded', expanded.has(node.id) ? 'true' : 'false');
    }

    // Roving tabindex
    li.tabIndex = (focusedId === node.id) ? 0 : -1;
    if (selectedId === node.id) li.classList.add('is-selected');

    const row = document.createElement('div');
    row.className = 'tree__row';
    const disclosure = document.createElement('span');
    disclosure.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
    const label = document.createElement('span');
    label.className = 'tree__label';
    const labelText = document.createElement('span');
    labelText.className = 'tree__label-text';
    labelText.textContent = node.label;
    label.appendChild(labelText);
    if (node.repeatable) label.dataset.repeatable = 'true';
    row.appendChild(disclosure);
    row.appendChild(label);
    li.appendChild(row);

    // Mouse interactions
    // 1) Clicking the disclosure arrow only expands/collapses, no metadata change
    disclosure.addEventListener('click', (e) => {
      e.stopPropagation();
      if (hasChildren) { toggle(node.id); rerender(); }
    });

    // 2) Clicking the label selects the node and updates metadata, without toggling
    label.addEventListener('click', (e) => {
      e.stopPropagation();
      if (clearDatasetSelectionDom) clearDatasetSelectionDom();
      focusedId = node.id;
      selectedId = node.id;
      rerender();
      try { onSelect && onSelect(node.id, node.pathIdx); } catch {}
    });

    // Keyboard interactions
    li.addEventListener('keydown', (e) => {
      const visible = visibleNodes();
      const idx = visible.findIndex(n => n.id === node.id);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = visible[idx + 1];
        if (next) { focusedId = next.id; focusRow(next.id); }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = visible[idx - 1];
        if (prev) { focusedId = prev.id; focusRow(prev.id); }
      } else if (e.key === 'ArrowRight') {
        if (hasChildren) {
          if (!expanded.has(node.id)) { toggle(node.id); rerender(); }
          else { // move to first child
            const first = node.children![0];
            focusedId = first.id; rerender();
          }
        }
      } else if (e.key === 'ArrowLeft') {
        if (hasChildren && expanded.has(node.id)) { toggle(node.id); rerender(); }
        else { // move to parent
          const parentId = parentOf(node.id);
          if (parentId) { focusedId = parentId; rerender(); }
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = visible[0];
        if (first) { focusedId = first.id; rerender(); }
      } else if (e.key === 'End') {
        e.preventDefault();
        const last = visible[visible.length - 1];
        if (last) { focusedId = last.id; rerender(); }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (clearDatasetSelectionDom) clearDatasetSelectionDom();
        selectedId = node.id;
        if (hasChildren) toggle(node.id);
        rerender();
        try { onSelect && onSelect(node.id, node.pathIdx); } catch {}
      }
    });

    if (hasChildren && expanded.has(node.id)) {
      const group = document.createElement('ul');
      group.className = 'tree__group';
      group.setAttribute('role', 'group');
      for (const child of node.children!) group.appendChild(renderNode(child));
      li.appendChild(group);
    }
    return li;
  };

  const parentOf = (id: string): string | null => {
    const idx = id.lastIndexOf('.');
    return idx > 0 ? id.slice(0, idx) : null;
  };

  const toggle = (id: string) => {
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
  };

  const visibleNodes = (): TreeNode[] => {
    const out: TreeNode[] = [];
    const walk = (n: TreeNode) => {
      out.push(n);
      if (n.children && expanded.has(n.id)) n.children.forEach(walk);
    };
    walk(data);
    return out;
  };

  const focusRow = (id: string) => {
    const el = container.querySelector(`#tree-${CSS.escape(id)}`) as HTMLElement | null;
    if (!el) return;
    el.focus();
  };

  const rerender = () => {
    root.innerHTML = '';
    root.appendChild(renderNode(data));
    // Save UI state for this container so remounts can restore it
    persistTreeState();
    // Avoid initial focus ring, but keep focus on subsequent rerenders
    if (!firstRender) {
      // Restore focus to the newly rendered focused node
      scheduleMountTimeout(() => focusRow(focusedId || data.id), 0);
    }
    firstRender = false;
  };

  rerender();

}
