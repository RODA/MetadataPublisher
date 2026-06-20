import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { i18n } from '../../i18n';
import { VariableCategories } from './labels.types';
import { CheckboxControl } from './shared.types';
import {
  StatsColumnConfig,
  SummaryFieldConfig,
  GetStatsColumnDefs,
  GetSummaryFieldDefs,
  RerenderStatsAreaContent,
  RenderStatsArea,
  VariableStatsDetails,
  StatsColumnControls,
  VariableSummaryDetails,
  VariableTableDetails,
  SummaryFieldDef,
  LoadVariableDetails,
  StatsOptions,
} from './stats.types';
import * as utils from '../utils';
import { renderLabelsArea } from './labels';
import { coms } from '../../modules/coms';
import { getRendererWeightVariableName } from './weightVariableState';
import { normalizeOptionalBoolean } from '../../modules/metadata/core/optionalBoolean';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';
import {
  createOptionCheckbox,
  normalizeSummaryDetails,
  normalizeTableDetails,
} from './shared';

const STATS_COLUMN_CONFIGS: StatsColumnConfig[] = [
  { key: 'cpd', labelKey: 'page.stats.frequency.cumulative' },
];
const statsOwners = createLifecycleOwnerRegistry();

const SUMMARY_FIELD_CONFIGS: SummaryFieldConfig[] = [
  {
    key: 'min',
    dataKey: 'Min.',
    labelKey: 'page.summary.min.label',
    extraDataKeys: ['Minimum', 'Min'],
    dataKeyI18nKey: 'page.summary.min.key',
  },
  {
    key: 'q1',
    dataKey: '1st Qu.',
    labelKey: 'page.summary.q1.label',
    extraDataKeys: ['1st Quartile', 'Q1'],
    dataKeyI18nKey: 'page.summary.q1.key',
  },
  {
    key: 'median',
    dataKey: 'Median',
    labelKey: 'page.summary.median.label',
    extraDataKeys: ['2nd Quartile', 'Q2'],
    dataKeyI18nKey: 'page.summary.median.key',
  },
  {
    key: 'q3',
    dataKey: '3rd Qu.',
    labelKey: 'page.summary.q3.label',
    extraDataKeys: ['3rd Quartile', 'Q3'],
    dataKeyI18nKey: 'page.summary.q3.key',
  },
  {
    key: 'max',
    dataKey: 'Max.',
    labelKey: 'page.summary.max.label',
    extraDataKeys: ['Maximum', 'Max'],
    dataKeyI18nKey: 'page.summary.max.key',
  },
  {
    key: 'mean',
    dataKey: 'Mean',
    labelKey: 'page.summary.mean.label',
    extraDataKeys: ['Average', 'Avg', 'x̄'],
    cardLabel: 'x',
    cardLabelClass: 'ds-stats-summary__label--mean',
  },
  {
    key: 'stddev',
    dataKey: 'St.Dev.',
    labelKey: 'page.summary.stddev.label',
    extraDataKeys: ['Std. Dev.', 'Std Dev', 'StdDev', 'StDev', 'Std Deviation', 'Standard deviation'],
    dataKeyI18nKey: 's',
  },
];

let statsArea: HTMLElement | null = null;
const statsOptions: StatsOptions = {
  weighted: false,
  rOutput: false,
  validMode: false,
  showBarChart: true,
  showLabels: true,
  showPercent: true,
  showMissing: true,
  columns: {
    cpd: false,
  },
  summary: {
    min: true,
    q1: true,
    median: true,
    q3: true,
    max: true,
    mean: true,
    stddev: true,
  },
};
const statsState: {
  currentVar: string | null;
  data: VariableStatsDetails | null;
  lastOpts?: { loading?: boolean; error?: boolean };
} = {
  currentVar: null,
  data: null,
  lastOpts: undefined,
};
let variableDetailsNonce = 0;
let variableStatsNonce = 0;

export const setStatsArea = (element: HTMLElement | null): void => {
  statsArea = element;
};

export const getStatsArea = (): HTMLElement | null => statsArea;

export const getCurrentStatsVariable = (): string | null => statsState.currentVar;

export const getStatsColumnDefs: GetStatsColumnDefs = () => (
  STATS_COLUMN_CONFIGS.map((def) => ({
    key: def.key,
    label: i18n.t(def.labelKey),
  }))
);

export const getSummaryFieldDefs: GetSummaryFieldDefs = () => (
  SUMMARY_FIELD_CONFIGS.map((def) => {
    const dataKeys = new Set<string>();
    const pushKey = (value?: string | null) => {
      if (!value) return;
      const text = value.trim();
      if (text) dataKeys.add(text);
    };
    pushKey(def.dataKey);
    def.extraDataKeys?.forEach((key) => pushKey(key));
    const labelText = i18n.t(def.labelKey);
    pushKey(labelText);
    const cardLabelTextRaw = def.cardLabel ?? (def.dataKeyI18nKey ? i18n.t(def.dataKeyI18nKey) : def.dataKey);
    const cardLabelText = cardLabelTextRaw?.trim() || def.dataKey;
    pushKey(cardLabelText);
    return {
      key: def.key,
      label: labelText,
      cardLabel: cardLabelText,
      dataKeys: Array.from(dataKeys),
      cardLabelClass: def.cardLabelClass,
    };
  })
);

const formatNumberValue = (numeric: number, opts?: Intl.NumberFormatOptions): string => (
  numeric.toLocaleString(undefined, { maximumFractionDigits: 3, ...opts })
);

const formatStatDisplay = (value: string | null, fallbackDash = false): string => {
  if (value === null || value === undefined) return fallbackDash ? '—' : '';
  const text = String(value).trim();
  if (!text) return fallbackDash ? '—' : '';
  const numeric = utils.asNumeric(text);
  if (Number.isNaN(numeric)) return text;
  return formatNumberValue(numeric);
};

export const rerenderStatsAreaContent: RerenderStatsAreaContent = () => {
  renderStatsArea(statsState.currentVar, statsState.data ?? undefined, statsState.lastOpts);
};

export const renderStatsArea: RenderStatsArea = (
  varName: string | null,
  statsData?: VariableStatsDetails | null,
  opts?: { loading?: boolean; error?: boolean }
) => {
  const ensureStatsArea = (): HTMLElement | null => {
    if (statsArea && document.body.contains(statsArea)) return statsArea;
    statsArea = document.getElementById('statsArea') as HTMLElement | null;
    return statsArea;
  };

  const ensureDatasetSplitDefaults = () => {
    try {
      const area = document.getElementById('datasetArea') as HTMLElement | null;
      if (!area) return;
      const rect = area.getBoundingClientRect();
      if (rect.height < 10 || rect.width < 10) return; // likely hidden
      const styles = getComputedStyle(area);
      const parsePx = (v: string | null | undefined) => {
        const n = Number.parseFloat((v || '').replace('px', '').trim());
        return Number.isFinite(n) ? n : 0;
      };
      const topPx = parsePx(styles.getPropertyValue('--ds-top-height'));
      const leftPx = parsePx(styles.getPropertyValue('--ds-left-width'));
      const splitPx = parsePx(styles.getPropertyValue('--splitter-width')) || 2;
      const minTop = 120;
      const minLeft = 320;
      const minRight = 280;
      const targetTop = Math.max(minTop, Math.round(rect.height * 0.5));
      const maxLeft = Math.max(minLeft, rect.width - splitPx - minRight);
      const targetLeft = Math.min(maxLeft, Math.max(minLeft, Math.round(rect.width * 0.65)));
      if (topPx <= 0) area.style.setProperty('--ds-top-height', `${targetTop}px`);
      if (leftPx <= 0) area.style.setProperty('--ds-left-width', `${targetLeft}px`);
    } catch {}
  };

  const appendFallbackError = (err?: unknown) => {
    try {
      const area = ensureStatsArea();
      if (!area) return;
      const msg = document.createElement('p');
      msg.className = 'labels-area__message';
      msg.textContent = i18n.t('page.stats.renderError');
      area.innerHTML = '';
      area.appendChild(msg);
    } catch {}
  };

  const area = ensureStatsArea();
  if (!area) {
    appendFallbackError();
    return;
  }
  ensureDatasetSplitDefaults();

  area.innerHTML = '';
  const summaryFieldDefs = getSummaryFieldDefs();
  const statsColumnDefs = getStatsColumnDefs();

  const makeMessage = (text: string) => {
    const p = document.createElement('p');
    p.className = 'labels-area__message';
    p.textContent = text;
    return p;
  };

  if (!varName) {
    statsState.currentVar = null;
    statsState.data = null;
    statsState.lastOpts = undefined;
    area.appendChild(makeMessage(i18n.t('page.stats.selectVariable')));
    return;
  }

  if (opts?.loading) {
    statsState.lastOpts = { loading: true };
    area.appendChild(makeMessage(i18n.t('page.stats.loading')));
    return;
  }

  if (opts?.error || !statsData) {
    statsState.currentVar = varName;
    statsState.data = null;
    statsState.lastOpts = opts;
    const msg = opts?.error ? i18n.t('page.stats.error') : i18n.t('page.stats.none');
    area.appendChild(makeMessage(msg));
    return;
  }

  try {
    statsState.currentVar = varName;
    statsState.data = statsData;
    statsState.lastOpts = undefined;

    const weightVariableName = getRendererWeightVariableName();
    const weightModeAllowed = !!(weightVariableName && varName && weightVariableName !== varName);
    if (statsOptions.weighted && !weightModeAllowed) statsOptions.weighted = false;

    const layout = document.createElement('div');
    layout.className = 'ds-stats-layout';
    const optionsCol = document.createElement('div');
    optionsCol.className = 'ds-stats-options';
    const contentCol = document.createElement('div');
    contentCol.className = 'ds-stats-content';
    layout.appendChild(optionsCol);
    layout.appendChild(contentCol);
    area.appendChild(layout);

    createOptionCheckbox(
      optionsCol,
      i18n.t('page.stats.weighted'),
      statsOptions.weighted,
      (next) => {
        statsOptions.weighted = next;
        const targetVar = statsState.currentVar;
        if (targetVar) {
          void loadVariableDetails(targetVar, { statsOnly: true });
        } else {
          rerenderStatsAreaContent();
        }
      }, { disabled: !weightModeAllowed }
    );

    const summaryHeading = document.createElement('div');
    summaryHeading.className = 'ds-stats-options__heading';
    summaryHeading.textContent = i18n.t('page.stats.heading.summaryMetrics');
    summaryHeading.style.marginTop = '15px';
    optionsCol.appendChild(summaryHeading);
    const summaryAvailable = !!statsData.unweightedSummary || !!statsData.weightedSummary;
    summaryFieldDefs.forEach((def) => {
      createOptionCheckbox(
        optionsCol,
        def.label,
        statsOptions.summary[def.key],
        (next) => {
          statsOptions.summary[def.key] = next;
          rerenderStatsAreaContent();
        }, { disabled: !summaryAvailable }
      );
    });

    const columnsHeading = document.createElement('div');
    columnsHeading.className = 'ds-stats-options__heading';
    columnsHeading.textContent = i18n.t('page.stats.heading.frequencyOptions');
    columnsHeading.style.marginTop = '15px';
    optionsCol.appendChild(columnsHeading);

    const columnControls: StatsColumnControls = {};
    const frequencyControls: {
      rOutput?: CheckboxControl;
      labels?: CheckboxControl;
      showMissing?: CheckboxControl;
      showBar?: CheckboxControl;
      valid?: CheckboxControl;
      percent?: CheckboxControl;
    } = {};
    let frequencyDataAvailable = true;
    const applyCumulativeGuard = () => {
      const control = columnControls.cpd;
      if (!control) return;
      const percentEnabled = statsOptions.showPercent;
      const allow = percentEnabled;
      control.setDisabled(!allow);
      if (!allow) {
        statsOptions.columns.cpd = false;
        control.setChecked(false);
      }
    };

    const updateFrequencyLocks = () => {
      const unavailable = !frequencyDataAvailable;
      const disableFrequencies = unavailable || statsOptions.rOutput;
      frequencyControls.rOutput?.setDisabled(unavailable);
      frequencyControls.labels?.setDisabled(unavailable);
      frequencyControls.showMissing?.setDisabled(disableFrequencies);
      frequencyControls.showBar?.setDisabled(disableFrequencies);
      frequencyControls.valid?.setDisabled(disableFrequencies);
      frequencyControls.percent?.setDisabled(disableFrequencies);
      if (disableFrequencies) {
        columnControls.cpd?.setDisabled(true);
      } else {
        applyCumulativeGuard();
      }
    };

    frequencyControls.rOutput = createOptionCheckbox(optionsCol, i18n.t('page.stats.frequency.rOutput'), statsOptions.rOutput, (next) => {
      statsOptions.rOutput = next;
      updateFrequencyLocks();
      rerenderStatsAreaContent();
    });

    frequencyControls.labels = createOptionCheckbox(optionsCol, i18n.t('page.stats.frequency.labels'), statsOptions.showLabels, (next) => {
      statsOptions.showLabels = next;
      rerenderStatsAreaContent();
    });

    frequencyControls.showMissing = createOptionCheckbox(optionsCol, i18n.t('page.stats.frequency.showMissing'), statsOptions.showMissing, (next) => {
      statsOptions.showMissing = next;
      rerenderStatsAreaContent();
    });

    frequencyControls.showBar = createOptionCheckbox(optionsCol, i18n.t('page.stats.frequency.barChart'), statsOptions.showBarChart, (next) => {
      statsOptions.showBarChart = next;
      rerenderStatsAreaContent();
    });

    frequencyControls.valid = createOptionCheckbox(optionsCol, i18n.t('page.stats.frequency.valid'), statsOptions.validMode, (next) => {
      statsOptions.validMode = next;
      rerenderStatsAreaContent();
    });

    frequencyControls.percent = createOptionCheckbox(optionsCol, i18n.t('page.stats.frequency.percent'), statsOptions.showPercent, (next) => {
      statsOptions.showPercent = next;
      applyCumulativeGuard();
      rerenderStatsAreaContent();
    });

    statsColumnDefs.forEach((def) => {
      columnControls[def.key] = createOptionCheckbox(optionsCol, def.label, statsOptions.columns[def.key], (next) => {
        statsOptions.columns[def.key] = next;
        rerenderStatsAreaContent();
      });
    });
    applyCumulativeGuard();
    updateFrequencyLocks();

    const resolveSummary = (): VariableSummaryDetails | null => {
      const preferred = statsOptions.weighted ? statsData.weightedSummary : statsData.unweightedSummary;
      if (preferred) return preferred;
      return statsOptions.weighted ? statsData.unweightedSummary : statsData.weightedSummary;
    };

    const resolveTable = (): VariableTableDetails | null => {
      const preferred = statsOptions.weighted ? statsData.weightedTable : statsData.unweightedTable;
      if (preferred) return preferred;
      return statsOptions.weighted ? statsData.unweightedTable : statsData.weightedTable;
    };

    const summarySection = document.createElement('div');
    summarySection.className = 'ds-stats-section';

    const summaryData = resolveSummary();
    const activeFields = summaryFieldDefs.filter((def) => statsOptions.summary[def.key]);
    if (!summaryData || !activeFields.length) {
      const msg = !activeFields.length
        ? i18n.t('page.stats.summary.noMetricsSelected')
        : i18n.t('page.stats.summary.notAvailable');
      summarySection.appendChild(makeMessage(msg));
    } else {
      const summaryMap = new Map<string, string | null>();
      const normalizedSummaryMap = new Map<string, string | null>();
      const normalizeSummaryName = (name: string): string => (
        name.replace(/[\s.]+/g, ' ').trim().toLowerCase()
      );
      summaryData.names.forEach((name, idx) => {
        const key = name ?? '';
        if (!key) return;
        const value = summaryData.values[idx] ?? null;
        summaryMap.set(key, value);
        normalizedSummaryMap.set(normalizeSummaryName(key), value);
      });
      const resolveSummaryValue = (field: SummaryFieldDef): string | null | undefined => {
        for (const candidate of field.dataKeys) {
          if (!candidate) continue;
          const direct = summaryMap.get(candidate);
          if (direct !== undefined) return direct;
          const normalized = normalizedSummaryMap.get(normalizeSummaryName(candidate));
          if (normalized !== undefined) return normalized;
        }
        return undefined;
      };
      const summaryGrid = document.createElement('div');
      summaryGrid.className = 'ds-stats-summary';
      activeFields.forEach((field) => {
        const value = resolveSummaryValue(field);
        if (value === undefined) return;
        const item = document.createElement('div');
        item.className = 'ds-stats-summary__item';
        const label = document.createElement('span');
        label.className = 'ds-stats-summary__label';
        if (field.cardLabelClass) label.classList.add(field.cardLabelClass);
        label.textContent = field.cardLabel;
        const val = document.createElement('span');
        val.className = 'ds-stats-summary__value';
        val.textContent = formatStatDisplay(value ?? null, true);
        item.appendChild(label);
        item.appendChild(val);
        summaryGrid.appendChild(item);
      });
      if (!summaryGrid.children.length) summarySection.appendChild(makeMessage('Selected summary metrics are unavailable.'));
      else summarySection.appendChild(summaryGrid);
    }
    contentCol.appendChild(summarySection);

    const tableSection = document.createElement('div');
    tableSection.className = 'ds-stats-section ds-stats-section--frequencies';

    const tableData = resolveTable();
    frequencyDataAvailable = !!tableData;
    updateFrequencyLocks();
    if (!tableData) {
      tableSection.appendChild(makeMessage(i18n.t('page.stats.table.unavailable')));
      contentCol.appendChild(tableSection);
      return;
    }

    if (statsOptions.rOutput) {
      const outputText = statsOptions.showLabels ? (tableData.output ?? '') : (tableData.outputNoLabels ?? tableData.output ?? '');
      if (outputText) {
        const pre = document.createElement('pre');
        pre.className = 'ds-stats-output';
        pre.textContent = outputText;
        tableSection.appendChild(pre);
      } else {
        tableSection.appendChild(makeMessage('R output not available for this variable.'));
      }
      contentCol.appendChild(tableSection);
      return;
    }

    const showLabelColumn = !!statsOptions.showLabels;

    const values = tableData.values;
    const labels = tableData.names;
    const rowCount = Math.max(
      values.length,
      labels.length,
      tableData.fre.length,
      tableData.rel.length,
      tableData.per.length,
      tableData.cpd.length,
    );
    if (!rowCount) {
      tableSection.appendChild(makeMessage('No frequency information available.'));
      contentCol.appendChild(tableSection);
      return;
    }

    const valueBoundary = values.length;
    const tableEl = document.createElement('table');
    tableEl.className = 'ds-stats-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const headerLabels: string[] = [i18n.t('page.metadata.value')];
    if (showLabelColumn) headerLabels.push(i18n.t('page.metadata.label'));
    headerLabels.push(i18n.t('page.stats.table.cases'));
    headerLabels.forEach((labelText, idx) => {
      const th = document.createElement('th');
      if (idx === 0) th.className = 'ds-stats-table__value';
      if (showLabelColumn && idx === 1) th.className = 'ds-stats-table__label';
      const casesIndex = showLabelColumn ? 2 : 1;
      if (idx === casesIndex) th.className = 'ds-stats-table__cases';
      th.textContent = labelText;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    tableEl.appendChild(thead);
    const tbody = document.createElement('tbody');
    const detectMissingRow = (idx: number): boolean => {
      const beyondValues = valueBoundary > 0 && idx >= valueBoundary;
      const vldArray = tableData.vld;
      const hasVldData = Array.isArray(vldArray) && vldArray.length > idx;
      const vldEntry = hasVldData ? vldArray[idx] : undefined;
      const vldMissing = hasVldData && (vldEntry === null || vldEntry === undefined);
      return beyondValues || vldMissing;
    };

    const validPercentTotal = (() => {
      let total = 0;
      for (let idx = 0; idx < rowCount; idx += 1) {
        if (detectMissingRow(idx)) continue;
        const raw = tableData.fre[idx];
        if (raw === undefined || raw === null) continue;
        const numeric = utils.asNumeric(raw);
        if (!Number.isNaN(numeric)) total += numeric;
      }
      return total;
    })();

    const computePercentValue = (idx: number, isMissing: boolean): number | null => {
      if (isMissing && statsOptions.validMode) return null;
      if (statsOptions.columns.cpd) {
        const raw = tableData.cpd[idx];
        if (raw === undefined || raw === null) return null;
        const numeric = utils.asNumeric(raw);
        if (Number.isNaN(numeric)) return null;
        return numeric;
      }
      if (statsOptions.validMode) {
        const countRaw = tableData.fre[idx];
        if (countRaw === undefined || countRaw === null) return null;
        const countValue = utils.asNumeric(countRaw);
        if (Number.isNaN(countValue) || validPercentTotal <= 0) return null;
        return (countValue / validPercentTotal) * 100;
      }
      const raw = tableData.rel[idx];
      if (raw === undefined || raw === null) return null;
      const numeric = utils.asNumeric(raw);
      if (Number.isNaN(numeric)) return null;
      return numeric * 100;
    };

    const formatPercentLabel = (value: number | null): string => {
      if (value === null || Number.isNaN(value)) return '';
      const formatted = formatNumberValue(value, {
        useGrouping: false,
        minimumFractionDigits: value > 0 && value < 1 ? 1 : 0,
        maximumFractionDigits: 1,
      });
      return `${formatted}%`;
    };

    type RowRenderInfo = {
      idx: number;
      valueText: string;
      labelText: string;
      isMissing: boolean;
      percentValue: number | null;
    };
    const rowsToRender: RowRenderInfo[] = [];
    for (let idx = 0; idx < rowCount; idx += 1) {
      const isMissing = detectMissingRow(idx);
      if (!statsOptions.showMissing && isMissing) continue;
      const valueText = values[idx] ?? (isMissing ? '—' : '');
      const resolvedLabel = labels[idx] ?? '';
      const labelText = isMissing ? resolvedLabel : (resolvedLabel || valueText);
      const percentValue = computePercentValue(idx, isMissing);
      rowsToRender.push({ idx, valueText, labelText, isMissing, percentValue });
    }
    const maxPercent = rowsToRender.reduce((max, row) => {
      if (row.percentValue === null || Number.isNaN(row.percentValue)) return max;
      return Math.max(max, row.percentValue);
    }, 0);

    let previousRowMissing = false;
    rowsToRender.forEach((rowInfo) => {
      const { idx, valueText, labelText, isMissing, percentValue } = rowInfo;
      const row = document.createElement('tr');
      row.classList.add('ds-stats-table__row');
      if (isMissing) {
        row.classList.add('ds-stats-row--missing');
        if (!previousRowMissing) row.classList.add('ds-stats-row--missing-start');
      }
      const valueCell = document.createElement('td');
      valueCell.className = 'ds-stats-table__value';
      valueCell.textContent = valueText;
      row.appendChild(valueCell);
      if (showLabelColumn) {
        const labelCell = document.createElement('td');
        labelCell.className = 'ds-stats-table__label';
        labelCell.textContent = labelText;
        row.appendChild(labelCell);
      }
      const caseCell = document.createElement('td');
      caseCell.className = 'ds-stats-table__cases';
      const wrapper = document.createElement('div');
      wrapper.className = 'ds-stats-table__cases-wrapper';
      const caseValue = document.createElement('span');
      caseValue.className = 'ds-stats-table__cases-value';
      caseValue.textContent = formatStatDisplay(tableData.fre[idx] ?? null, false);
      wrapper.appendChild(caseValue);
      const barArea = document.createElement('div');
      barArea.className = 'ds-stats-bar-area';
      if (statsOptions.showBarChart && percentValue !== null && maxPercent > 0) {
        const relativePercent = Math.max(0, Math.min(100, (percentValue / maxPercent) * 100));
        const bar = document.createElement('div');
        bar.className = 'ds-stats-bar';
        const fill = document.createElement('div');
        fill.className = 'ds-stats-bar__fill';
        fill.style.width = `${relativePercent}%`;
        bar.appendChild(fill);
        barArea.appendChild(bar);
      }
      const percentText = statsOptions.showPercent ? formatPercentLabel(percentValue) : '';
      if (statsOptions.showPercent && percentText) {
        const pctLabel = document.createElement('span');
        pctLabel.className = 'ds-stats-bar__percent';
        pctLabel.textContent = percentText;
        barArea.appendChild(pctLabel);
      }
      wrapper.appendChild(barArea);
      caseCell.appendChild(wrapper);
      row.appendChild(caseCell);
      tbody.appendChild(row);
      previousRowMissing = isMissing;
    });

    if (!tbody.children.length) {
      tableSection.appendChild(makeMessage('No rows to display with the current selections.'));
    } else {
      tableEl.appendChild(tbody);
      tableSection.appendChild(tableEl);
    }
    contentCol.appendChild(tableSection);
  } catch (err) {
    appendFallbackError(err);
  }
};

export const loadVariableDetails: LoadVariableDetails = async (varName, opts) => {
  const statsOnly = opts?.statsOnly === true;
  const detailsNonce = statsOnly ? variableDetailsNonce : ++variableDetailsNonce;
  const statsNonce = ++variableStatsNonce;
  if (!statsOnly) {
    renderLabelsArea(varName, undefined, { loading: true });
    renderStatsArea(varName, null, { loading: true });
  }
  let fragmentCategories: VariableCategories | null = null;
  if (!statsOnly) {
    try {
      const fastPayload: unknown = await invokeTypedMain(IpcInvoke.variableCategoriesFromFragment, varName);
      if (detailsNonce !== variableDetailsNonce) return;
      if (fastPayload && typeof fastPayload === 'object') {
        const raw = fastPayload as Record<string, unknown>;
        fragmentCategories = {
          values: raw.values,
          labels: raw.labels,
          na_values: raw.na_values,
          na_range: raw.na_range,
          type: raw.type,
          possibleWeight: normalizeOptionalBoolean(raw.possible_weight),
        };
        renderLabelsArea(varName, fragmentCategories, { statsAvailable: false });
      }
    } catch {
      // ignore fast-path errors and continue with backend response
    }
  }
  try {
    const payload: unknown = await invokeTypedMain(IpcInvoke.describeVariableStats, varName, getRendererWeightVariableName());
    if (!statsOnly && detailsNonce !== variableDetailsNonce) return;
    let categories: VariableCategories | null = null;
    let statsDetails: VariableStatsDetails | null = null;
    let possibleWeightRaw: boolean | undefined;
    if (payload && typeof payload === 'object') {
      const payloadObj = payload as Record<string, unknown>;
      possibleWeightRaw = normalizeOptionalBoolean(
        (payloadObj as any).possible_weight ?? (payloadObj as any).possible_numeric
      );
      const rawCategories = payloadObj.categories && typeof payloadObj.categories === 'object'
        ? payloadObj.categories as Record<string, unknown>
        : null;
      if (rawCategories) {
        const typeInfo = payloadObj.type ?? (rawCategories as { type?: unknown }).type;
        categories = {
          values: rawCategories.values,
          labels: rawCategories.labels,
          na_values: payloadObj.na_values ?? rawCategories.na_values,
          na_range: payloadObj.na_range ?? rawCategories.na_range,
          type: typeInfo,
          possibleWeight: normalizeOptionalBoolean(
            (rawCategories as any).possible_weight ?? possibleWeightRaw
          ),
        };
      }
      const statsCandidate: VariableStatsDetails = {
        unweightedTable: normalizeTableDetails(payloadObj['unweighted_table']),
        weightedTable: normalizeTableDetails(payloadObj['weighted_table']),
        unweightedSummary: normalizeSummaryDetails(payloadObj['unweighted_summary']),
        weightedSummary: normalizeSummaryDetails(payloadObj['weighted_summary']),
      };
      if (statsCandidate.unweightedTable || statsCandidate.weightedTable || statsCandidate.unweightedSummary || statsCandidate.weightedSummary) {
        statsDetails = statsCandidate;
      }
    }
    if (!statsOnly) {
      const resolvedCategories = fragmentCategories
        ? {
            ...fragmentCategories,
            possibleWeight: categories?.possibleWeight ?? possibleWeightRaw,
          }
        : categories || { possibleWeight: possibleWeightRaw } as VariableCategories;
      renderLabelsArea(
        varName,
        resolvedCategories,
        { statsAvailable: !!statsDetails }
      );
    }
    if (statsNonce === variableStatsNonce) {
      renderStatsArea(varName, statsDetails);
    }
  } catch (error) {
    if (!statsOnly && detailsNonce !== variableDetailsNonce) return;
    if (!statsOnly) renderLabelsArea(varName, undefined, { error: true });
    if (statsNonce === variableStatsNonce) {
      renderStatsArea(varName, null, { error: true });
    }
  }
};

// Allow other UI parts (e.g. Labels editor) to refresh only the stats pane
try {
  const owner = statsOwners.begin('stats-subscriptions');
  owner.onDispose(coms.on('loadVariableDetailsStatsOnly', (name: unknown) => {
    const varName = typeof name === 'string' ? name : '';
    if (!varName) return;
    void loadVariableDetails(varName, { statsOnly: true });
  }));
} catch {}
