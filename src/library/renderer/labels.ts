import Sortable = require('sortablejs');
import { i18n } from '../../i18n';
import {
  RenderLabelsArea,
  RerenderLabelsAreaContent,
  VariableCategories,
  LabelRow
} from './labels.types';
import * as utils from '../utils';
import { I18N_BASE } from './constants';
import { renderState } from './state';
import {
  isValueWithinRange,
  normalizeNumericRange,
  normalizeStringList,
  typeIncludesCharacter,
} from './shared';

export const renderLabelsArea: RenderLabelsArea = (
  varName: string | null,
  categories?: VariableCategories | null,
  opts?: { loading?: boolean; error?: boolean; statsAvailable?: boolean }
) => {
  if (!renderState.labelsArea) return;
  renderState.labelsArea.innerHTML = '';
  renderState.labelsState.currentVar = varName;
  renderState.labelsState.categories = categories ?? null;
  renderState.labelsState.lastOptions = opts ? { ...opts } : undefined;

  if (!varName) {
    const prompt = document.createElement('p');
    prompt.className = 'labels-area__message';
    const key = opts?.error ? 'page.labels.loadError' : 'page.labels.selectVariable';
    prompt.textContent = i18n.t(key, undefined, I18N_BASE);
    renderState.labelsArea.appendChild(prompt);
    return;
  }

  if (opts?.loading) {
    const loading = document.createElement('p');
    loading.className = 'labels-area__message';
    loading.textContent = i18n.t('page.labels.loading');
    renderState.labelsArea.appendChild(loading);
    return;
  }

  if (opts?.error) {
    const msg = document.createElement('p');
    msg.className = 'labels-area__message';
    msg.textContent = i18n.t('page.labels.loadError');
    renderState.labelsArea.appendChild(msg);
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
  const labelCheckboxes: HTMLElement[] = [];
  const setLabelCheckboxesDisabled = (disabled: boolean) => {
    labelCheckboxes.forEach((checkbox) => {
      checkbox.classList.toggle('custom-checkbox--disabled', disabled);
      checkbox.setAttribute('aria-disabled', disabled ? 'true' : 'false');
      const nextTabIndex = disabled ? -1 : 0;
      if (checkbox.tabIndex !== nextTabIndex) checkbox.tabIndex = nextTabIndex;
    });
  };
  const isMissingValue = (valueText: string): boolean => (
    missingSet.has(valueText) || isValueWithinRange(valueText, missingRange)
  );
  const rowData: LabelRow[] = [];
  for (let i = 0; i < rows; i += 1) {
    const valueStr = values[i] ?? '';
    const labelStr = labels[i] ?? '';
    rowData.push({
      value: valueStr,
      label: labelStr,
      isMissing: isMissingValue(valueStr),
    });
  }
  const parseNegativeNumber = (value: string): number | null => {
    const numericValue = utils.asNumeric(value);
    if (Number.isNaN(numericValue) || numericValue >= 0) return null;
    return numericValue;
  };
  const nonMissingRows = rowData.filter((row) => !row.isMissing);
  const missingRows = rowData.filter((row) => row.isMissing);
  const missingRowsWithNumbers = missingRows.map((row) => ({
    row,
    numericValue: parseNegativeNumber(row.value),
  }));
  const missingNegativeRows = missingRowsWithNumbers
    .filter((entry): entry is { row: LabelRow; numericValue: number } => entry.numericValue !== null)
    .sort((a, b) => b.numericValue - a.numericValue)
    .map((entry) => entry.row);
  const missingOtherRows = missingRowsWithNumbers
    .filter((entry) => entry.numericValue === null)
    .map((entry) => entry.row);
  const orderedRows = [
    ...nonMissingRows,
    ...missingNegativeRows,
    ...missingOtherRows,
  ];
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

  const makeDataRow = (value: string, label: string, isMissing: boolean) => {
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
    const toggleCustomCheckbox = () => {
      if (rangeActive) return;
      const current = customCheckbox.getAttribute('aria-checked') === 'true';
      customCheckbox.setAttribute('aria-checked', current ? 'false' : 'true');
    };
    customCheckbox.addEventListener('click', () => toggleCustomCheckbox());
    customCheckbox.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        toggleCustomCheckbox();
      }
    });
    labelCheckboxes.push(customCheckbox);
    missingCell.appendChild(customCheckbox);
    tr.appendChild(missingCell);

    const valueCell = document.createElement('td');
    valueCell.className = 'ds-labels-table__value';
    const valueInput = document.createElement('input');
    valueInput.type = 'text';
    valueInput.value = value;
    valueInput.className = 'ds-labels-table__input';
    valueCell.appendChild(valueInput);
    tr.appendChild(valueCell);

    const labelCell = document.createElement('td');
    labelCell.className = 'ds-labels-table__label';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.value = label;
    labelInput.className = 'ds-labels-table__input';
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
      const checkboxIndex = labelCheckboxes.indexOf(customCheckbox);
      if (checkboxIndex !== -1) labelCheckboxes.splice(checkboxIndex, 1);
    });
    actionsCell.appendChild(deleteBtn);
    tr.appendChild(actionsCell);
    return tr;
  };

  orderedRows.forEach(({ value, label, isMissing }) => {
    const tr = makeDataRow(value, label, isMissing);

    tbodyEl.appendChild(tr);
  });
  table.appendChild(tbodyEl);
  Sortable.create(tbodyEl, {
    handle: '.ds-labels-drag',
    draggable: 'tr.ds-labels-data-row',
    animation: 120,
    ghostClass: 'ds-labels-row--dragover',
    chosenClass: 'ds-labels-row--dragging',
    fallbackOnBody: true,
    swapThreshold: 0.5,
  });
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
    const newRow = makeDataRow('', '', false);
    tbodyEl.insertBefore(newRow, addRow);
    setLabelCheckboxesDisabled(rangeAllowed && rangeActive);
  });

  renderState.labelsArea.appendChild(table);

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
    setLabelCheckboxesDisabled(inputsEnabled);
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

    const maxWrapper = document.createElement('label');
    maxWrapper.className = 'ds-labels-range-inputs__item';
    maxInput = document.createElement('input');
    maxInput.type = 'text';
    maxInput.value = missingRange ? String(missingRange.max) : '';
    maxInput.placeholder = i18n.t('page.metadata.rangeMax');
    maxInput.className = 'ds-labels-table__input ds-labels-range-input';
    maxWrapper.appendChild(maxInput);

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
    renderState.labelsState.currentVar,
    renderState.labelsState.categories ?? undefined,
    renderState.labelsState.lastOptions,
  );
};
