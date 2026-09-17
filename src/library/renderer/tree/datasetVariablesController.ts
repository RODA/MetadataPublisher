/** Coordinates dataset-variable loading, selection, reordering, and metadata caches. */

import { invokeTypedMain, sendMain } from '../../../transport/appClient';
import { IpcInvoke, IpcSend } from '../../../transport/ipcRoutes';
import { h } from 'preact';
import { i18n } from '../../../i18n';
import { setDatasetLoading } from '../datasetLoading';
import { setRefreshVariableListHandler } from '../variableListRefresh';
import {
  getRendererDatasetSelectedVariable,
  getRendererDatasetSelectionKind,
  setLastRendererDatasetSelectedVariable,
  setRendererDatasetSelectedVariable,
  setRendererDatasetSelectionKind,
} from '../datasetSelectionState';
import { shouldSuppressCommit } from '../commitControlState';
import {
  getRendererVariableMetadataCache,
  getRendererVariablePrefetchPromise,
  setRendererVariableListLoading,
  setRendererVariableMetadataCache,
  setRendererVariablePrefetchPromise,
} from '../variableCacheState';
import {
  getRendererWeightVariableName,
  setRendererWeightVariableName,
} from '../weightVariableState';
import { runOwnedMutation, runOwnedTask } from '../ownedAsync';
import type { LifecycleOwner } from '../lifecycleOwners';
import {
  mountVariableTableView,
  VariablePatch,
  VariableTableView,
} from './variableTableView';
import type { VariableColumn, VariableOption } from './variableTableView';
import type { VariableMeta } from './tree.types';

export const variableColumnWidthStorageKey = 'variableTableWidths';

export const buildVariableColumns = (
  translate: (key: string) => string,
): readonly VariableColumn[] => [
  { key: 'rownum', label: '#', min: 25, default: 25 },
  { key: 'name', label: translate('page.variables.name'), min: 90, default: 160 },
  { key: 'label', label: translate('page.variables.label'), min: 120, default: 200 },
  { key: 'type', label: translate('page.variables.type'), min: 70, default: 100 },
  { key: 'width', label: translate('page.variables.width'), min: 60, default: 60 },
  { key: 'decimals', label: translate('page.variables.decimals'), min: 60, default: 90 },
  { key: 'measure', label: translate('page.variables.measure'), min: 90, default: 120 },
  { key: 'weight', label: translate('page.variables.weight'), min: 60, default: 60 },
];

export const buildVariableTypeOptions = (
  translate: (key: string) => string,
): VariableOption[] => [
  { value: 'string', label: translate('page.variables.type.string') },
  { value: 'numeric', label: translate('page.variables.type.numeric') },
  { value: 'date', label: translate('page.variables.type.date') },
];

export const buildVariableMeasureOptions = (
  translate: (key: string) => string,
): VariableOption[] => [
  { value: 'nominal', label: translate('page.variables.measure.nominal') },
  { value: 'ordinal', label: translate('page.variables.measure.ordinal') },
  { value: 'interval', label: translate('page.variables.measure.interval') },
  { value: 'ratio', label: translate('page.variables.measure.ratio') },
  { value: 'percent', label: translate('page.variables.measure.percent') },
  { value: 'other', label: translate('page.variables.measure.other') },
];

export const loadVariableColumnWidths = (
  columns: readonly VariableColumn[],
  storage: Storage | null | undefined = typeof localStorage === 'undefined' ? null : localStorage,
): number[] => {
  try {
    const raw = storage?.getItem(variableColumnWidthStorageKey);
    if (!raw) throw new Error('no widths');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('invalid widths');
    const numeric = parsed.map((value) => (typeof value === 'number' && Number.isFinite(value) ? value : null));
    if (numeric.some((value) => value === null)) throw new Error('invalid width entry');
    if (numeric.length !== columns.length) throw new Error('width length mismatch');
    return numeric as number[];
  } catch {
    return columns.map((column) => column.default);
  }
};

export const persistVariableColumnWidths = (
  widths: readonly number[],
  storage: Storage | null | undefined = typeof localStorage === 'undefined' ? null : localStorage,
): void => {
  try {
    storage?.setItem(variableColumnWidthStorageKey, JSON.stringify(widths));
  } catch {}
};

export const buildLanguageProjectionBatches = (
  variableNames: readonly string[],
  visibleNames: readonly string[],
  selectedName?: string,
  batchSize = 40,
): string[][] => {
  const available = new Set(variableNames);
  const priority = [...visibleNames, selectedName ?? '']
    .map((name) => String(name ?? '').trim())
    .filter((name, index, names) => !!name && available.has(name) && names.indexOf(name) === index);
  const prioritized = new Set(priority);
  const remaining = variableNames.filter((name) => !prioritized.has(name));
  const batches: string[][] = [];
  if (priority.length) batches.push(priority);
  const size = Math.max(1, Math.floor(batchSize));
  for (let index = 0; index < remaining.length; index += size) {
    batches.push(remaining.slice(index, index + size));
  }
  return batches;
};

const normalizeMissing = (value: unknown): string | number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const upper = trimmed.toUpperCase();
    if (upper === 'NA' || upper === 'NAN' || upper === 'NULL' || upper === 'UNDEFINED') return null;
    return trimmed;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return String(value);
};

const normalizeBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return !Number.isNaN(value) && value !== 0;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === 'true' || trimmed === '1' || trimmed === 'yes') return true;
    if (trimmed === 'false' || trimmed === '0' || trimmed === 'no') return false;
  }
  return undefined;
};

const normalizeMeasure = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const normalized = String(value).trim().toLowerCase();
  if (!normalized || normalized === 'na' || normalized === 'null' || normalized === 'undefined' || normalized === 'unspecified') return '';
  if (
    normalized === 'nominal'
    || normalized === 'ordinal'
    || normalized === 'interval'
    || normalized === 'ratio'
    || normalized === 'percent'
    || normalized === 'other'
  ) {
    return normalized;
  }
  return '';
};

export const normalizeVariableMetadata = (payload: unknown): VariableMeta[] => {
  if (Array.isArray(payload)) {
    return payload
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return null;

        const obj = entry as Record<string, unknown>;
        const name = obj.name ?? (obj.Name as unknown);
        if (typeof name !== 'string') return null;

        const possibleWeight = normalizeBoolean(
          obj.possible_weight ?? (obj as any).Possible_weight ?? (obj as any).possible_weight,
        );
        const hasExtraDoc = normalizeBoolean(
          (obj as any).has_more_doc ?? (obj as any).Has_more_doc ?? (obj as any).hasExtraDoc,
        );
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
      .filter((value): value is VariableMeta => !!value && !!value.name);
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
      const rows: VariableMeta[] = [];
      for (let index = 0; index < names.length; index += 1) {
        rows.push({
          name: String(names[index] ?? ''),
          label: labels[index] !== undefined ? String(labels[index]) : '',
          type: types[index] !== undefined ? String(types[index]) : '',
          width: widths[index] !== undefined ? normalizeMissing(widths[index]) : null,
          decimals: decimals[index] !== undefined ? normalizeMissing(decimals[index]) : null,
          measure: normalizeMeasure(measures[index]),
          possible_weight: possibleWeights[index] !== undefined ? normalizeBoolean(possibleWeights[index]) : undefined,
          has_more_doc: hasMoreDocs[index] !== undefined ? (normalizeBoolean(hasMoreDocs[index]) ?? null) : null,
        });
      }
      return rows.filter((row) => !!row.name);
    }
  }

  return [];
};

type DatasetSelectionKind = 'editor' | 'variable' | null;

export type VariableTableController = {
  renderVariableTable: (vars: VariableMeta[]) => void;
};

export type VariableLoadingController = {
  applyVarsExpandedState: () => void;
  populateVarsHost: (variables: VariableMeta[]) => void;
  loadVariables: (withCover: boolean) => Promise<void>;
  ensureVarsLoaded: () => Promise<void>;
  setVarsExpanded: (nextState: boolean, skipPersist?: boolean) => Promise<void>;
  startBackgroundLoadIfIdle: () => void;
  isVarsLoaded: () => boolean;
};

export type CreateVariableTableControllerOptions = {
  ownerKey: string;
  beginOwner: (key: string) => LifecycleOwner;
  variableAreaEl: HTMLElement | null;
  columns: readonly VariableColumn[];
  columnWidths: number[];
  persistColumnWidths: () => void;
  getDatasetSelectionKind: () => DatasetSelectionKind;
  setDatasetSelectionKind: (kind: DatasetSelectionKind) => void;
  getDatasetSelectedVariable: () => string | null;
  setDatasetSelectedVariable: (name: string | null) => void;
  getCachedVariableMetadata: () => VariableMeta[] | null;
  updateVariableCache: (variables: VariableMeta[]) => void;
  persistTreeState: () => void;
  showDatasetView: () => void;
  ensureDocLayout: () => void;
  isDocTabActive: () => boolean;
  updateDocAddButtons: () => void;
  getCurrentStatsVariable: () => string | null;
  loadVariableDetails: (name: string, options?: { statsOnly?: boolean }) => unknown;
};

export type CreateVariableLoadingControllerOptions = {
  ownerSignal: AbortSignal;
  variableAreaEl: HTMLElement | null;
  getVarsLoaded: () => boolean;
  setVarsLoaded: (loaded: boolean) => void;
  getVarsExpanded: () => boolean;
  setVarsExpandedState: (expanded: boolean) => void;
  onExpansionChange: (expanded: boolean) => void;
  renderVariableTable: (variables: VariableMeta[]) => void;
  updateVariableCache: (variables: VariableMeta[]) => void;
  persistTreeState: () => void;
  scheduleFrame: (callback: () => void) => void;
};

export const createVariableTableController = ({
  ownerKey,
  beginOwner,
  variableAreaEl,
  columns,
  columnWidths,
  persistColumnWidths,
  getDatasetSelectionKind,
  setDatasetSelectionKind,
  getDatasetSelectedVariable,
  setDatasetSelectedVariable,
  getCachedVariableMetadata,
  updateVariableCache,
  persistTreeState,
  showDatasetView,
  ensureDocLayout,
  isDocTabActive,
  updateDocAddButtons,
  getCurrentStatsVariable,
  loadVariableDetails,
}: CreateVariableTableControllerOptions): VariableTableController => {
  const renderVariableTable = (vars: VariableMeta[]) => {
    const tableOwner = beginOwner(`${ownerKey}:variable-table`);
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
    let visibleProbeTimer: ReturnType<typeof setTimeout> | null = null;
    let visibleProbeInFlight = false;
    let pauseVisibleProbeUntil = 0;
    const visibleProbeBatchSize = 20;
    const attemptedOneShot = new Set<string>();
    const inFlightOneShot = new Set<string>();
    const visibleProbeRetries = new Map<string, number>();
    const maxVisibleProbeRetries = 3;

    variableAreaEl.innerHTML = '';
    variableAreaEl.classList.add('variables-table-area');

    const typeOptions = buildVariableTypeOptions((key) => i18n.t(key));
    const measureOptions = buildVariableMeasureOptions((key) => i18n.t(key));

    const refreshVariableList = async (
      selectedName?: string,
      options: { languageOnly?: boolean; refreshSelectedDetails?: boolean } = {},
    ) => {
      const bodyElBefore = document.querySelector('.vars-table__body') as HTMLElement | null;
      const prevScrollTop = bodyElBefore?.scrollTop ?? 0;
      if (options.languageOnly) {
        const current = getCachedVariableMetadata();
        if (!current?.length) return;
        const body = bodyElBefore;
        const visibleNames = body
          ? Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'))
            .filter((row) => {
              if (body.clientHeight <= 0) return false;
              const top = row.offsetTop;
              return top + row.offsetHeight > body.scrollTop && top < body.scrollTop + body.clientHeight;
            })
            .map((row) => String(row.dataset.varName ?? '').trim())
            .filter(Boolean)
          : [];
        const batches = buildLanguageProjectionBatches(
          current.map((row) => row.name),
          visibleNames,
          selectedName,
        );
        let variables = current.map((row) => ({ ...row, label: '' }));
        const publishLabels = (labels: Map<string, string>) => {
          variables = variables.map((row) => (
            labels.has(row.name) ? { ...row, label: labels.get(row.name) ?? '' } : row
          ));
          updateVariableCache(variables);
          try {
            body?.dispatchEvent(new CustomEvent('variable-language-labels', {
              detail: { labels: Object.fromEntries(labels) },
            }));
          } catch {}
        };
        body?.setAttribute('aria-busy', 'true');
        publishLabels(new Map(current.map((row) => [row.name, ''])));
        try {
          for (const batch of batches) {
            const projections = await runOwnedTask(
              tableOwner,
              () => invokeTypedMain(IpcInvoke.variableLanguageProjection, batch),
            );
            if (projections.status !== 'completed') return;
            publishLabels(new Map(
              projections.value.map((row) => [String(row.name ?? ''), String(row.label ?? '')]),
            ));
          }
        } finally {
          body?.setAttribute('aria-busy', 'false');
        }
        if (body) body.scrollTop = prevScrollTop;
        return;
      }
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
            setDatasetSelectionKind('variable');
            setDatasetSelectedVariable(selectedName);
            setRendererDatasetSelectionKind('variable');
            setRendererDatasetSelectedVariable(selectedName);
            setLastRendererDatasetSelectedVariable(selectedName);
            persistTreeState();
            if (options.refreshSelectedDetails !== false) {
              void loadVariableDetails(selectedName, { statsOnly: true });
            }
          }
        }
      } else if (metadata.status === 'failed') {
        const message = metadata.error instanceof Error ? metadata.error.message : String(metadata.error);
        try { sendMain(IpcSend.sendTo, 'main', 'showMessageBox', 'error', 'Variable Metadata Failed', message); } catch {}
      }
    };

    setRefreshVariableListHandler(refreshVariableList);
    tableOwner.onDispose(() => setRefreshVariableListHandler(null));

    const patchDocField = (name: string, field: 'name' | 'label' | 'type' | 'width' | 'decimals', value: string) => {
      try {
        if (!isDocTabActive()) return;
        if (getRendererDatasetSelectionKind() !== 'variable' || getRendererDatasetSelectedVariable() !== name) return;
        const route = field === 'name'
          ? 'docPatchVarName'
          : field === 'label'
            ? 'docPatchVarLabel'
            : field === 'type'
              ? 'docPatchVarType'
              : field === 'width'
                ? 'docPatchVarWidth'
                : 'docPatchVarDcml';
        const key = field === 'decimals' ? 'dcml' : field;
        scheduleOwnedTimeout(() => {
          try { sendMain(IpcSend.sendTo, 'all', route, { varName: name, [key]: value }); } catch {}
        }, 40);
      } catch {}
    };

    const applyVarPatch = async (currentName: string, patch: Record<string, unknown>) => {
      let nextName = currentName;
      const outcome = await runOwnedMutation(tableOwner, {
        execute: () => invokeTypedMain(IpcInvoke.updateVariableMeta, currentName, patch),
        isSuccess: (res) => !!res && typeof res === 'object' && (res as any).ok === true,
        reject: (res) => {
          const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
          try { sendMain(IpcSend.sendTo, 'main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
        },
        fail: () => {
          try { sendMain(IpcSend.sendTo, 'main', 'showMessageBox', 'error', 'Update Failed', 'apply failed'); } catch {}
        },
        commit: (res) => {
          nextName = typeof (res as any).name === 'string' ? String((res as any).name) : currentName;
        },
      });
      return outcome.status === 'committed'
        ? { ok: true as const, name: nextName, stale: false }
        : { ok: false as const, stale: outcome.status === 'stale' };
    };

    const selectVariable = (name: string) => {
      if (getDatasetSelectionKind() === 'variable' && getDatasetSelectedVariable() === name) return;
      setDatasetSelectionKind('variable');
      setDatasetSelectedVariable(name);
      setRendererDatasetSelectionKind('variable');
      setRendererDatasetSelectedVariable(name);
      setLastRendererDatasetSelectedVariable(name);
      persistTreeState();
      showDatasetView();
      void loadVariableDetails(name);
      if (isDocTabActive()) {
        ensureDocLayout();
        sendMain(IpcSend.sendTo, 'all', 'docVarChanged');
      }
      updateDocAddButtons();
    };

    const toggleWeight = (name: string) => {
      const currentWeightVariableName = getRendererWeightVariableName();
      const newState = currentWeightVariableName !== name;
      setRendererWeightVariableName(newState ? name : null);
      const currentStatsVar = getCurrentStatsVariable();
      if (currentStatsVar) void loadVariableDetails(currentStatsVar, { statsOnly: true });
    };

    const updateCachedVariable = (originalName: string, nextName: string, patch: Record<string, unknown>) => {
      const cachedVariableMetadata = getCachedVariableMetadata();
      if (!cachedVariableMetadata) return;
      const idx = cachedVariableMetadata.findIndex((x) => x.name === nextName || x.name === originalName);
      if (idx < 0) return;
      cachedVariableMetadata[idx] = {
        ...cachedVariableMetadata[idx],
        ...patch,
        name: nextName,
      } as VariableMeta;
      setRendererVariableMetadataCache([...cachedVariableMetadata]);
    };

    const patchVariable = async ({ name, field, value, previousValue }: VariablePatch) => {
      if (tableOwner.signal.aborted || shouldSuppressCommit()) return;
      const patch: Record<string, unknown> = {};
      patch[field] = field === 'width' || field === 'decimals'
        ? (value === '' ? '' : Number(value))
        : value;
      const result = await applyVarPatch(name, patch);
      if (result.stale) return;
      if (!result.ok) {
        if (field === 'width') patchDocField(name, 'width', previousValue);
        if (field === 'decimals') patchDocField(name, 'decimals', previousValue);
        if (field === 'name') patchDocField(name, 'name', previousValue);
        if (field === 'label') patchDocField(name, 'label', previousValue);
        if (field === 'type') patchDocField(name, 'type', previousValue);
        renderVariableTable(varsOrder);
        return;
      }

      const nextName = result.name || name;
      if (field === 'name') {
        if (getRendererWeightVariableName() === name) setRendererWeightVariableName(nextName);
        void refreshVariableList(nextName);
        return;
      }

      const normalizedPatch: Record<string, unknown> = { ...patch };
      if (field === 'width' || field === 'decimals') {
        normalizedPatch[field] = value === '' ? null : Number(value);
      }
      updateCachedVariable(name, nextName, normalizedPatch);
    };

    const onVisibleProbe = (body: HTMLElement) => {
      if (visibleProbeTimer) clearTimeout(visibleProbeTimer);
      visibleProbeTimer = scheduleOwnedTimeout(() => { void probeVisibleRows(body); }, 90);
    };

    const patchRowFromMeta = (row: HTMLElement, meta: VariableMeta) => {
      if (typeof meta.name === 'string' && meta.name) row.dataset.varName = meta.name;
      if (typeof meta.possible_weight === 'boolean') row.dataset.possibleWeightHydrated = 'true';
      const current = varsOrder.findIndex((item) => item.name === row.dataset.varName || item.name === meta.name);
      if (current >= 0) varsOrder[current] = { ...varsOrder[current], ...meta };
    };

    const isVisibleRowIncomplete = (row: HTMLElement): boolean => {
      if (row.dataset.possibleWeightHydrated !== 'true') return true;
      const typeSel = row.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
      if (!typeSel) return true;
      const t = String(typeSel.value ?? '').trim();
      if (!t) return true;
      const isString = t.toLowerCase() === 'string';
      const width = String((row.querySelector('.vars-table__cell[data-column="width"] input') as HTMLInputElement | null)?.value ?? '').trim();
      const decimals = String((row.querySelector('.vars-table__cell[data-column="decimals"] input') as HTMLInputElement | null)?.value ?? '').trim();
      if (!width) return true;
      if (!isString && !decimals) return true;
      return false;
    };

    const probeVisibleRows = async (body: HTMLElement) => {
      if (tableOwner.signal.aborted || visibleProbeInFlight) return;
      if (Date.now() < pauseVisibleProbeUntil) {
        scheduleOwnedTimeout(() => { void probeVisibleRows(body); }, Math.max(40, pauseVisibleProbeUntil - Date.now()));
        return;
      }
      const viewportTop = body.scrollTop;
      const viewportBottom = viewportTop + body.clientHeight;
      const viewportGeometryAvailable = body.clientHeight > 0;
      const rows = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'));
      const setRowMetadataState = (row: HTMLElement, name: string, state?: string, title?: string) => {
        if (state) row.dataset.metadataState = state;
        else delete row.dataset.metadataState;
        if (title) row.title = title;
        else row.removeAttribute('title');
        try {
          body.dispatchEvent(new CustomEvent('variable-metadata-state', {
            detail: { name, state, title },
          }));
        } catch {}
      };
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
                setRowMetadataState(row, name, 'error', 'Variable metadata could not be loaded.');
              }
              continue;
            }
            patchRowFromMeta(row, meta);
            visibleProbeRetries.delete(name);
            setRowMetadataState(row, name);
            const cachedVariableMetadata = getCachedVariableMetadata();
            if (cachedVariableMetadata) {
              const idx = cachedVariableMetadata.findIndex((x) => x.name === name);
              if (idx >= 0) cachedVariableMetadata[idx] = { ...cachedVariableMetadata[idx], ...meta };
            }
            processed += 1;
            attemptedOneShot.add(name);
          }
          const cachedVariableMetadata = getCachedVariableMetadata();
          if (cachedVariableMetadata) setRendererVariableMetadataCache([...cachedVariableMetadata]);
        } catch {
          for (const { row, name } of batch) {
            visibleProbeRetries.set(name, maxVisibleProbeRetries);
            setRowMetadataState(row, name, 'error', 'Variable metadata could not be loaded.');
          }
        } finally {
          for (const { name } of batch) inFlightOneShot.delete(name);
        }
      } finally {
        visibleProbeInFlight = false;
        if (processed > 0 || shouldRetry) {
          scheduleOwnedTimeout(() => { void probeVisibleRows(body); }, shouldRetry ? 250 : 40);
        }
      }
    };

    const reorderVariables = async (orderedNames: string[]) => {
      if (tableOwner.signal.aborted) return;
      const previousOrder = [...varsOrder];
      const metaByName = new Map<string, VariableMeta>(varsOrder.map((item) => [item.name, item]));
      const reordered = orderedNames
        .map((name) => metaByName.get(name))
        .filter((meta): meta is VariableMeta => !!meta);
      if (reordered.length !== varsOrder.length) return;
      const outcome = await runOwnedMutation(tableOwner, {
        execute: () => invokeTypedMain(IpcInvoke.variableOrderSet, reordered.map((x) => x.name)),
        isSuccess: (result) => result?.ok === true,
        reject: (result) => {
          renderVariableTable(previousOrder);
          try { sendMain(IpcSend.sendTo, 'main', 'showMessageBox', 'error', 'Reorder Failed', String(result?.error ?? result?.reason ?? 'apply failed')); } catch {}
        },
        fail: () => {
          renderVariableTable(previousOrder);
          try { sendMain(IpcSend.sendTo, 'main', 'showMessageBox', 'error', 'Reorder Failed', 'apply failed'); } catch {}
        },
        commit: () => {},
      });
      if (outcome.status !== 'committed') return;
      varsOrder = reordered;
      updateVariableCache(reordered);
      persistTreeState();
    };

    mountVariableTableView(
      tableOwner,
      variableAreaEl,
      h(VariableTableView, {
        variables: vars,
        columns,
        columnWidths,
        selectedVariable: getDatasetSelectionKind() === 'variable' ? getDatasetSelectedVariable() : null,
        weightVariable: getRendererWeightVariableName(),
        typeOptions,
        measureOptions,
        text: {
          empty: i18n.t('page.variables.none') || 'No variables available.',
          reorder: i18n.t('page.labels.dragToReorder') || 'Reorder',
        },
        onColumnResize: (index, width) => { columnWidths[index] = width; },
        onColumnResizeEnd: persistColumnWidths,
        onSelectVariable: selectVariable,
        onPatchVariable: patchVariable,
        onDraftVariable: (name, field, value) => {
          if (field === 'measure') return;
          if (field === 'type' || field === 'width' || field === 'decimals' || field === 'name' || field === 'label') {
            patchDocField(name, field, value);
          }
        },
        onToggleWeight: toggleWeight,
        onVisibleProbe,
        onPauseVisibleProbe: () => { pauseVisibleProbeUntil = Date.now() + 1500; },
        onReorder: (orderedNames) => { void reorderVariables(orderedNames); },
      }),
    );
  };

  return { renderVariableTable };
};

export const createVariableLoadingController = ({
  ownerSignal,
  variableAreaEl,
  getVarsLoaded,
  setVarsLoaded,
  getVarsExpanded,
  setVarsExpandedState,
  onExpansionChange,
  renderVariableTable,
  updateVariableCache,
  persistTreeState,
  scheduleFrame,
}: CreateVariableLoadingControllerOptions): VariableLoadingController => {
  const applyVarsExpandedState = () => {
    onExpansionChange(getVarsExpanded());
  };

  const populateVarsHost = (variables: VariableMeta[]) => {
    updateVariableCache(variables);
    renderVariableTable(variables);
  };

  const loadVariables = async (withCover: boolean): Promise<void> => {
    if (getVarsLoaded()) return;
    const prefetchPromise = getRendererVariablePrefetchPromise();
    if (prefetchPromise) {
      if (withCover) {
        setDatasetLoading(true);
        try { await prefetchPromise; } finally {
          if (!ownerSignal.aborted) setDatasetLoading(false);
        }
      } else {
        await prefetchPromise;
      }
      if (ownerSignal.aborted) return;
      const cachedMetadata = getRendererVariableMetadataCache();
      const prefetched = cachedMetadata
        ? normalizeVariableMetadata(cachedMetadata as unknown)
        : [];
      if (prefetched.length) {
        setVarsLoaded(true);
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
        setVarsLoaded(true);
        populateVarsHost(cached);
        persistTreeState();
        return;
      }
    }
    setRendererVariableListLoading(true);
    // The promise clears itself from the shared prefetch slot in `finally`.
    let runner!: Promise<void>;
    // eslint-disable-next-line prefer-const
    runner = (async () => {
      if (withCover) setDatasetLoading(true);
      try {
        const names: unknown = await invokeTypedMain(IpcInvoke.variableNames);
        if (ownerSignal.aborted) return;
        const arr = Array.isArray(names) ? (names as string[]) : [];
        const variables = arr.map((name) => ({ name: String(name) }));
        setVarsLoaded(true);
        populateVarsHost(variables);
        persistTreeState();
      } catch (error) {
        if (ownerSignal.aborted) return;
        setVarsLoaded(false);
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
    if (ownerSignal.aborted) return;
    setVarsExpandedState(nextState);
    applyVarsExpandedState();
    if (nextState) {
      const bodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
      bodyEl?.dispatchEvent(new Event('scroll'));
      scheduleFrame(() => {
        const currentBodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
        currentBodyEl?.dispatchEvent(new Event('scroll'));
      });
    }
    if (!skipPersist) persistTreeState();
  };

  const startBackgroundLoadIfIdle = () => {
    if (getVarsLoaded() || getRendererVariablePrefetchPromise()) return;
    void loadVariables(false);
  };

  return {
    applyVarsExpandedState,
    populateVarsHost,
    loadVariables,
    ensureVarsLoaded,
    setVarsExpanded,
    startBackgroundLoadIfIdle,
    isVarsLoaded: getVarsLoaded,
  };
};
