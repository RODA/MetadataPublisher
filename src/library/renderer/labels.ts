import Sortable = require('sortablejs');
import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { i18n } from '../../i18n';
import {
  RenderLabelsArea,
  RerenderLabelsAreaContent,
  VariableCategories,
  LabelRow
} from './labels.types';
import * as utils from '../utils';
import { I18N_BASE } from './constants';
import { coms } from '../../modules/coms';
import { shouldSuppressCommit } from './commitControlState';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';
import { runOwnedMutation } from './ownedAsync';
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
    const prompt = document.createElement('p');
    prompt.className = 'labels-area__message';
    const key = opts?.error ? 'page.labels.loadError' : 'page.labels.selectVariable';
    prompt.textContent = i18n.t(key, undefined, I18N_BASE);
    labelsArea.appendChild(prompt);
    return;
  }

  if (opts?.loading) {
    const loading = document.createElement('p');
    loading.className = 'labels-area__message';
    loading.textContent = i18n.t('page.labels.loading');
    labelsArea.appendChild(loading);
    return;
  }

  if (opts?.error) {
    const msg = document.createElement('p');
    msg.className = 'labels-area__message';
    msg.textContent = i18n.t('page.labels.loadError');
    labelsArea.appendChild(msg);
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
  // Render labels exactly in the order provided by the variable labels payload.
  const orderedRows = rowData;
  let tbody: HTMLTableSectionElement | null = null;
  let table: HTMLTableElement | null = null;
  let thead: HTMLTableSectionElement | null = null;
  let rangeControls: HTMLDivElement | null = null;
  let rangeCheckboxWrapper: HTMLDivElement | null = null;
  let rangeCheckbox: HTMLElement | null = null;
  let rangeRow: HTMLTableRowElement | null = null;
  let rangeInputs: HTMLDivElement | null = null;
  let minInput: HTMLInputElement | null = null;
  let maxInput: HTMLInputElement | null = null;

  let applyTimer: any = null;
  let docPatchTimer: any = null;
  owner.onDispose(() => {
    if (applyTimer) clearTimeout(applyTimer);
    if (docPatchTimer) clearTimeout(docPatchTimer);
  });
  const scheduleDocPatch = (delayMs = 40) => {
    if (!varName || owner.signal.aborted) return;
    if (docPatchTimer) clearTimeout(docPatchTimer);
    docPatchTimer = setTimeout(() => {
      if (owner.signal.aborted) return;
      try {
        const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
        if (!docAreaEl || !docAreaEl.classList.contains('is-active')) return;
        const payload = collectFromDom();
        coms.send('docPatchVariableCategories', { varName, payload });
      } catch {}
    }, delayMs);
  };
  const scheduleApply = (delayMs = 600) => {
    if (!varName || owner.signal.aborted) return;
    if (applyTimer) clearTimeout(applyTimer);
    // Keep Documentation view in sync immediately while the user edits in Labels area.
    scheduleDocPatch(40);
    applyTimer = setTimeout(() => void applyToBackend(), delayMs);
  };

  const collectFromDom = () => {
    const values: string[] = [];
    const labelsOut: string[] = [];
    const missingValuesOut: string[] = [];
    const rows = tbodyEl.querySelectorAll('tr.ds-labels-data-row');
    rows.forEach((tr) => {
      const valueInput = tr.querySelector('td.ds-labels-table__value input') as HTMLInputElement | null;
      const labelInput = tr.querySelector('td.ds-labels-table__label input') as HTMLInputElement | null;
      const missingCb = tr.querySelector('td.ds-labels-table__missing .custom-checkbox') as HTMLElement | null;
      const value = String(valueInput?.value ?? '').trim();
      const label = String(labelInput?.value ?? '').trim();
      if (!value) return; // defer empty rows; value is required
      values.push(value);
      labelsOut.push(label);
      const isMissing = missingCb?.dataset.explicitMissing === 'true';
      if (isMissing) missingValuesOut.push(value);
    });

    let missingRangeOut: { min: string; max: string } | null = null;
    if (rangeAllowed && rangeActive) {
      const mn = String(minInput?.value ?? '').trim();
      const mx = String(maxInput?.value ?? '').trim();
      if (mn && mx) missingRangeOut = { min: mn, max: mx };
    }
    return { values, labels: labelsOut, missing_values: missingValuesOut, missing_range: missingRangeOut };
  };

  const applyToBackend = async () => {
    if (!varName || owner.signal.aborted) return;
    const payload = collectFromDom();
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

  table = document.createElement('table');
  table.className = 'ds-labels-table';
  thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const labelsHeader = i18n.t('page.metadata.label');
  const valueHeader = i18n.t('page.metadata.value');
  const missingHeader = i18n.t('page.metadata.missingFlag');
  ['', missingHeader, valueHeader, labelsHeader, ''].forEach((column, idx) => {
    const th = document.createElement('th');
    if (idx === 0) th.className = 'ds-labels-table__drag';
    if (idx === 1) th.className = 'ds-labels-table__missing';
    if (idx === 2) th.className = 'ds-labels-table__value';
    if (idx === 3) th.className = 'ds-labels-table__label';
    if (idx === 4) th.className = 'ds-labels-table__actions';
    th.textContent = column;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);
  tbody = document.createElement('tbody');
  const tbodyEl = tbody;

  const getActiveRange = () => {
    if (!rangeAllowed || !rangeActive) return null;
    const mn = String(minInput?.value ?? '').trim();
    const mx = String(maxInput?.value ?? '').trim();
    const minNum = utils.asNumeric(mn);
    const maxNum = utils.asNumeric(mx);
    if (Number.isNaN(minNum) || Number.isNaN(maxNum)) return null;
    return {
      min: Math.min(minNum, maxNum),
      max: Math.max(minNum, maxNum),
    };
  };

  const syncRowMissingState = (row: HTMLTableRowElement) => {
    const missingCb = row.querySelector('td.ds-labels-table__missing .custom-checkbox') as HTMLElement | null;
    const valueInput = row.querySelector('td.ds-labels-table__value input') as HTMLInputElement | null;
    if (!missingCb || !valueInput) return;
    const explicitMissing = missingCb.dataset.explicitMissing === 'true';
    const valueText = String(valueInput.value ?? '').trim();
    const inRange = isValueWithinRange(valueText, getActiveRange());
    const disabled = !!inRange;
    const checked = explicitMissing || !!inRange;
    missingCb.classList.toggle('custom-checkbox--disabled', disabled);
    missingCb.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    missingCb.tabIndex = disabled ? -1 : 0;
    missingCb.setAttribute('aria-checked', checked ? 'true' : 'false');
  };

  const syncAllRowMissingStates = () => {
    tbodyEl.querySelectorAll('tr.ds-labels-data-row').forEach((row) => syncRowMissingState(row as HTMLTableRowElement));
  };

  const makeDataRow = (value: string, label: string, isMissing: boolean, isExplicitMissing: boolean) => {
    const tr = document.createElement('tr');
    tr.className = 'ds-labels-data-row';

    const dragCell = document.createElement('td');
    dragCell.className = 'ds-labels-table__drag';
    const dragHandle = document.createElement('button');
    dragHandle.type = 'button';
    dragHandle.className = 'ds-labels-drag';
    const dragLabel = i18n.t('page.labels.dragToReorder');
    dragHandle.title = dragLabel;
    dragHandle.setAttribute('aria-label', dragLabel);
    dragCell.appendChild(dragHandle);
    tr.appendChild(dragCell);

    const missingCell = document.createElement('td');
    missingCell.className = 'ds-labels-table__missing';

    const customCheckbox = utils.makeCheckbox(isMissing);
    customCheckbox.dataset.explicitMissing = isExplicitMissing ? 'true' : 'false';
    const toggleCustomCheckbox = () => {
      if (customCheckbox.getAttribute('aria-disabled') === 'true') return;
      const current = customCheckbox.getAttribute('aria-checked') === 'true';
      const next = current ? 'false' : 'true';
      customCheckbox.dataset.explicitMissing = next;
      customCheckbox.setAttribute('aria-checked', next);
      scheduleDocPatch(0);
      scheduleApply();
    };
    customCheckbox.addEventListener('click', () => toggleCustomCheckbox());
    customCheckbox.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        toggleCustomCheckbox();
      }
    });
    missingCell.appendChild(customCheckbox);
    tr.appendChild(missingCell);

    const valueCell = document.createElement('td');
    valueCell.className = 'ds-labels-table__value';
    const valueInput = document.createElement('input');
    valueInput.type = 'text';
    valueInput.value = value;
    valueInput.className = 'ds-labels-table__input';
    valueInput.addEventListener('input', () => {
      syncRowMissingState(tr);
      scheduleDocPatch(40);
    });
    valueInput.addEventListener('change', () => {
      syncRowMissingState(tr);
      if (shouldSuppressCommit()) return;
      scheduleApply();
    });
    valueInput.addEventListener('blur', () => {
      syncRowMissingState(tr);
      if (shouldSuppressCommit()) return;
      scheduleApply();
    });
    valueCell.appendChild(valueInput);
    tr.appendChild(valueCell);

    const labelCell = document.createElement('td');
    labelCell.className = 'ds-labels-table__label';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.value = label;
    labelInput.className = 'ds-labels-table__input';
    labelInput.addEventListener('input', () => scheduleDocPatch(40));
    labelInput.addEventListener('change', () => {
      if (shouldSuppressCommit()) return;
      scheduleApply();
    });
    labelInput.addEventListener('blur', () => {
      if (shouldSuppressCommit()) return;
      scheduleApply();
    });
    labelCell.appendChild(labelInput);
    tr.appendChild(labelCell);

    const actionsCell = document.createElement('td');
    actionsCell.className = 'ds-labels-table__actions';
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'ds-labels-delete';
    const deleteLabel = i18n.t('page.metadata.deleteCategory');
    deleteBtn.title = deleteLabel;
    deleteBtn.setAttribute('aria-label', deleteLabel);
    const deleteIcon = document.createElement('img');
    deleteIcon.src = '../assets/xcircle.svg';
    deleteIcon.alt = '';
    deleteIcon.setAttribute('aria-hidden', 'true');
    deleteBtn.appendChild(deleteIcon);
    deleteBtn.addEventListener('click', () => {
      tr.remove();
      scheduleDocPatch(0);
      scheduleApply();
    });
    actionsCell.appendChild(deleteBtn);
    tr.appendChild(actionsCell);
    return tr;
  };

  orderedRows.forEach(({ value, label, isMissing, isExplicitMissing }) => {
    const tr = makeDataRow(value, label, isMissing, isExplicitMissing);

    tbodyEl.appendChild(tr);
  });
  table.appendChild(tbodyEl);
  const sortable = Sortable.create(tbodyEl, {
    handle: '.ds-labels-drag',
    draggable: 'tr.ds-labels-data-row',
    animation: 120,
    ghostClass: 'ds-labels-row--dragover',
    chosenClass: 'ds-labels-row--dragging',
    fallbackOnBody: true,
    swapThreshold: 0.5,
    onEnd: () => { scheduleDocPatch(0); scheduleApply(200); },
  });
  owner.onDispose(() => sortable.destroy());
  const addRow = document.createElement('tr');
  addRow.className = 'ds-labels-add-row';
  const addLabelCell = document.createElement('td');
  addLabelCell.className = 'ds-labels-add-row__cell';
  addLabelCell.colSpan = 4;
  const addLabelContent = document.createElement('div');
  addLabelContent.className = 'ds-labels-add-row__content';
  const addCategoryLabel = document.createElement('span');
  addCategoryLabel.className = 'ds-labels-add-row__label';
  addCategoryLabel.textContent = i18n.t('page.metadata.addCategory');
  addLabelContent.appendChild(addCategoryLabel);
  addLabelCell.appendChild(addLabelContent);
  addRow.appendChild(addLabelCell);
  const addButtonCell = document.createElement('td');
  addButtonCell.className = 'ds-labels-table__actions';
  const addCategoryBtn = document.createElement('button');
  addCategoryBtn.type = 'button';
  addCategoryBtn.className = 'ds-labels-add';
  const addCategoryIcon = document.createElement('img');
  addCategoryIcon.src = '../assets/plus.svg';
  addCategoryIcon.alt = '';
  addCategoryIcon.setAttribute('aria-hidden', 'true');
  addCategoryBtn.appendChild(addCategoryIcon);
  addButtonCell.appendChild(addCategoryBtn);
  addRow.appendChild(addButtonCell);
  tbodyEl.appendChild(addRow);

  addCategoryBtn.addEventListener('click', () => {
    if (!tbodyEl) return;
    const newRow = makeDataRow('', '', false, false);
    tbodyEl.insertBefore(newRow, addRow);
    syncAllRowMissingStates();
    scheduleDocPatch(0);
    // don't apply yet; wait for user to fill the row
  });

  labelsArea.appendChild(table);

  const updateRangeUI = () => {
    if (!rangeControls || !rangeCheckbox || !rangeCheckboxWrapper || !rangeInputs || !minInput || !maxInput) return;
    const inputsEnabled = rangeAllowed && rangeActive;
    rangeCheckbox.setAttribute('aria-checked', rangeActive ? 'true' : 'false');
    rangeCheckbox.setAttribute('aria-disabled', rangeAllowed ? 'false' : 'true');
    rangeCheckbox.classList.toggle('custom-checkbox--disabled', !rangeAllowed);
    rangeCheckbox.tabIndex = rangeAllowed ? 0 : -1;
    rangeCheckboxWrapper.setAttribute('aria-disabled', rangeAllowed ? 'false' : 'true');
    rangeControls.setAttribute('aria-disabled', rangeAllowed ? 'false' : 'true');
    rangeControls.classList.toggle('ds-labels-range-controls--disabled', !rangeAllowed);
    minInput.disabled = !inputsEnabled;
    maxInput.disabled = !inputsEnabled;
    rangeInputs.classList.toggle('ds-labels-range-inputs--disabled', !inputsEnabled);
    syncAllRowMissingStates();
  };

  if (tbody) {
    rangeControls = document.createElement('div');
    rangeControls.className = 'ds-labels-range-controls';
    rangeCheckboxWrapper = document.createElement('div');
    rangeCheckboxWrapper.className = 'ds-labels-range-checkbox';
    rangeCheckbox = utils.makeCheckbox(rangeActive);
    const toggleRangeCheckbox = () => {
      if (!rangeAllowed) return;
      rangeActive = !rangeActive;
      updateRangeUI();
      scheduleDocPatch(0);
      scheduleApply();
    };
    rangeCheckbox.addEventListener('click', () => toggleRangeCheckbox());
    rangeCheckboxWrapper.appendChild(rangeCheckbox);
    const rangeLabel = document.createElement('span');
    rangeLabel.className = 'ds-labels-range-label';
    rangeLabel.textContent = i18n.t('page.metadata.range');

    rangeInputs = document.createElement('div');
    rangeInputs.className = 'ds-labels-range-inputs';
    const minWrapper = document.createElement('label');
    minWrapper.className = 'ds-labels-range-inputs__item';
    minInput = document.createElement('input');
    minInput.type = 'text';
    minInput.value = missingRange ? String(missingRange.min) : '';
    minInput.placeholder = i18n.t('page.metadata.rangeMin');
    minInput.className = 'ds-labels-table__input ds-labels-range-input';
    minWrapper.appendChild(minInput);
    minInput.addEventListener('input', () => {
      syncAllRowMissingStates();
      scheduleDocPatch(40);
    });
    minInput.addEventListener('change', () => scheduleApply());
    minInput.addEventListener('blur', () => scheduleApply());

    const maxWrapper = document.createElement('label');
    maxWrapper.className = 'ds-labels-range-inputs__item';
    maxInput = document.createElement('input');
    maxInput.type = 'text';
    maxInput.value = missingRange ? String(missingRange.max) : '';
    maxInput.placeholder = i18n.t('page.metadata.rangeMax');
    maxInput.className = 'ds-labels-table__input ds-labels-range-input';
    maxWrapper.appendChild(maxInput);
    maxInput.addEventListener('input', () => {
      syncAllRowMissingStates();
      scheduleDocPatch(40);
    });
    maxInput.addEventListener('change', () => scheduleApply());
    maxInput.addEventListener('blur', () => scheduleApply());

    rangeInputs.appendChild(minWrapper);
    rangeInputs.appendChild(maxWrapper);

    rangeControls.appendChild(rangeLabel);
    rangeControls.appendChild(rangeInputs);

    rangeRow = document.createElement('tr');
    rangeRow.className = 'ds-labels-range-row';
    const rangeDragSpacer = document.createElement('td');
    rangeDragSpacer.className = 'ds-labels-table__drag';
    rangeRow.appendChild(rangeDragSpacer);
    const rangeMissingCell = document.createElement('td');
    rangeMissingCell.className = 'ds-labels-table__missing ds-labels-table__missing--range';
    rangeMissingCell.appendChild(rangeCheckboxWrapper);
    rangeRow.appendChild(rangeMissingCell);
    const rangeContentCell = document.createElement('td');
    rangeContentCell.className = 'ds-labels-table__range-content';
    rangeContentCell.colSpan = 3;
    rangeContentCell.appendChild(rangeControls);
    rangeRow.appendChild(rangeContentCell);
    tbody.appendChild(rangeRow);
    updateRangeUI();
  }

};

export const rerenderLabelsAreaContent: RerenderLabelsAreaContent = () => {
  renderLabelsArea(
    labelsState.currentVar,
    labelsState.categories ?? undefined,
    labelsState.lastOptions,
  );
};
