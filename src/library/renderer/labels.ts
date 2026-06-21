/** Coordinates variable labels, categories, missing values, and their editor view. */

import { h } from 'preact';
import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { i18n } from '../../i18n';
import {
  RenderLabelsArea,
  RerenderLabelsAreaContent,
  VariableCategories,
  LabelRow
} from './labels.types';
import { I18N_BASE } from './constants';
import { coms } from '../../modules/coms';
import { shouldSuppressCommit } from './commitControlState';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';
import { runOwnedMutation } from './ownedAsync';
import {
  LabelsMessage,
  LabelsPayload,
  LabelsRowViewModel,
  LabelsTable,
  mountLabelsView,
} from './labelsView';
import {
  isValueWithinRange,
  normalizeNumericRange,
  normalizeStringList,
  typeIncludesCharacter,
} from './shared';

type LabelsRenderOptions = { loading?: boolean; error?: boolean; statsAvailable?: boolean };

let labelsArea: HTMLElement | null = null;
const labelsRenderOwners = createLifecycleOwnerRegistry();
const labelsState: {
  currentVar: string | null;
  categories: VariableCategories | null;
  lastOptions?: LabelsRenderOptions;
} = {
  currentVar: null,
  categories: null,
  lastOptions: undefined,
};

export const setLabelsArea = (element: HTMLElement | null): void => {
  if (labelsArea !== element) labelsRenderOwners.dispose('labels-render');
  labelsArea = element;
};

export const isLabelsCurrentVariable = (varName: string | null | undefined): boolean => {
  return !!varName && labelsState.currentVar === String(varName);
};

const sendDocPatch = (varName: string, payload: LabelsPayload) => {
  try {
    const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
    if (!docAreaEl || !docAreaEl.classList.contains('is-active')) return;
    coms.send('docPatchVariableCategories', { varName, payload });
  } catch {}
};

export const renderLabelsArea: RenderLabelsArea = (
  varName: string | null,
  categories?: VariableCategories | null,
  opts?: LabelsRenderOptions
) => {
  const owner = labelsRenderOwners.begin('labels-render');
  if (!labelsArea) return;
  labelsArea.innerHTML = '';
  labelsState.currentVar = varName;
  labelsState.categories = categories ?? null;
  labelsState.lastOptions = opts ? { ...opts } : undefined;

  if (!varName) {
    const key = opts?.error ? 'page.labels.loadError' : 'page.labels.selectVariable';
    mountLabelsView(owner, labelsArea, LabelsMessage({ text: i18n.t(key, undefined, I18N_BASE) }));
    return;
  }

  if (opts?.loading) {
    mountLabelsView(owner, labelsArea, LabelsMessage({ text: i18n.t('page.labels.loading') }));
    return;
  }

  if (opts?.error) {
    mountLabelsView(owner, labelsArea, LabelsMessage({ text: i18n.t('page.labels.loadError') }));
    return;
  }

  const values = normalizeStringList(categories?.values);
  const labels = normalizeStringList(categories?.labels);
  const missingValues = normalizeStringList(categories?.na_values);
  const missingRange = normalizeNumericRange(categories?.na_range);
  let rangeActive = !!missingRange;
  const rangeAllowed = !typeIncludesCharacter(categories?.type);
  if (!rangeAllowed) rangeActive = false;
  const rows = Math.max(values.length, labels.length);

  const missingSet = new Set(missingValues);
  const isMissingValue = (valueText: string): boolean => (
    missingSet.has(valueText) || isValueWithinRange(valueText, missingRange)
  );
  const rowData: Array<LabelRow & { isExplicitMissing: boolean }> = [];
  for (let i = 0; i < rows; i += 1) {
    const valueStr = values[i] ?? '';
    const labelStr = labels[i] ?? '';
    const isExplicitMissing = missingSet.has(valueStr);
    rowData.push({
      value: valueStr,
      label: labelStr,
      isMissing: isMissingValue(valueStr),
      isExplicitMissing,
    });
  }

  const viewRows: LabelsRowViewModel[] = rowData.map((row, index) => ({
    ...row,
    id: `row-${index}`,
  }));

  let applyTimer: ReturnType<typeof setTimeout> | null = null;
  let docPatchTimer: ReturnType<typeof setTimeout> | null = null;
  let latestPayload: LabelsPayload = {
    values: [...values],
    labels: [...labels],
    missing_values: [...missingValues],
    missing_range: missingRange
      ? { min: String(missingRange.min), max: String(missingRange.max) }
      : null,
  };

  owner.onDispose(() => {
    if (applyTimer) clearTimeout(applyTimer);
    if (docPatchTimer) clearTimeout(docPatchTimer);
  });

  const scheduleDocPatch = (payload: LabelsPayload, delayMs = 40) => {
    if (!varName || owner.signal.aborted) return;
    latestPayload = payload;
    if (docPatchTimer) clearTimeout(docPatchTimer);
    docPatchTimer = setTimeout(() => {
      if (owner.signal.aborted) return;
      sendDocPatch(varName, latestPayload);
    }, delayMs);
  };

  const applyToBackend = async (payload: LabelsPayload) => {
    if (!varName || owner.signal.aborted) return;
    latestPayload = payload;
    await runOwnedMutation(owner, {
      execute: () => invokeTypedMain(IpcInvoke.updateVariableCategories, varName, payload),
      isSuccess: (res) => !!res && typeof res === 'object' && (res as any).ok === true,
      reject: (res) => {
        const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
        try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
      },
      fail: () => {
        try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', 'apply failed'); } catch {}
      },
      commit: () => {
        // Refresh stats only; keep the labels editor as-is while the user is typing.
        try { coms.send('loadVariableDetailsStatsOnly', varName); } catch {}
        // If Documentation tab is open, refresh its tree so categories/labels are visible there too.
        try {
          const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
          if (docAreaEl && docAreaEl.classList.contains('is-active')) {
            coms.send('docVarChanged');
          }
        } catch {}
      },
    });
  };

  const scheduleApply = (payload: LabelsPayload, delayMs = 600) => {
    if (!varName || owner.signal.aborted || shouldSuppressCommit()) return;
    latestPayload = payload;
    // Keep Documentation view in sync immediately while the user edits in Labels area.
    scheduleDocPatch(payload, 40);
    if (applyTimer) clearTimeout(applyTimer);
    applyTimer = setTimeout(() => { void applyToBackend(latestPayload); }, delayMs);
  };

  mountLabelsView(
    owner,
    labelsArea,
    h(LabelsTable, {
      rows: viewRows,
      rangeAllowed,
      rangeActive,
      rangeMin: missingRange ? String(missingRange.min) : '',
      rangeMax: missingRange ? String(missingRange.max) : '',
      text: {
        missingHeader: i18n.t('page.metadata.missingFlag'),
        valueHeader: i18n.t('page.metadata.value'),
        labelHeader: i18n.t('page.metadata.label'),
        dragToReorder: i18n.t('page.labels.dragToReorder'),
        deleteCategory: i18n.t('page.metadata.deleteCategory'),
        addCategory: i18n.t('page.metadata.addCategory'),
        range: i18n.t('page.metadata.range'),
        rangeMin: i18n.t('page.metadata.rangeMin'),
        rangeMax: i18n.t('page.metadata.rangeMax'),
      },
      onDraftChange: scheduleDocPatch,
      onCommit: scheduleApply,
    }),
  );
};

export const rerenderLabelsAreaContent: RerenderLabelsAreaContent = () => {
  renderLabelsArea(
    labelsState.currentVar,
    labelsState.categories ?? undefined,
    labelsState.lastOptions,
  );
};
