/** Coordinates variable statistics requests, option state, and statistics rendering. */

import { h } from 'preact';
import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { i18n } from '../../i18n';
import { VariableCategories } from './labels.types';
import {
  StatsColumnConfig,
  SummaryFieldConfig,
  GetStatsColumnDefs,
  GetSummaryFieldDefs,
  RerenderStatsAreaContent,
  RenderStatsArea,
  VariableStatsDetails,
  LoadVariableDetails,
  StatsOptions,
} from './stats.types';
import { renderLabelsArea } from './labels';
import { coms } from '../../modules/coms';
import { getRendererWeightVariableName } from './weightVariableState';
import { normalizeOptionalBoolean } from '../../modules/metadata/core/optionalBoolean';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';
import { normalizeStringList, normalizeSummaryDetails, normalizeTableDetails } from './shared';
import { runOwnedTask } from './ownedAsync';
import { mountStatsView, StatsMessage, StatsView } from './statsView';
import { overlayStatsCategoryLabels } from './statsLanguage';

const STATS_COLUMN_CONFIGS: StatsColumnConfig[] = [
  { key: 'cpd', labelKey: 'page.stats.frequency.cumulative' },
];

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

const statsOwners = createLifecycleOwnerRegistry();
let statsArea: HTMLElement | null = null;
const statsOptions: StatsOptions = {
  weighted: false,
  rOutput: false,
  validMode: false,
  showBarChart: true,
  showLabels: true,
  showPercent: true,
  showMissing: true,
  columns: { cpd: false },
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
  categories: VariableCategories | null;
  lastOpts?: { loading?: boolean; error?: boolean };
} = {
  currentVar: null,
  data: null,
  categories: null,
  lastOpts: undefined,
};

export const setStatsArea = (element: HTMLElement | null): void => {
  if (statsArea !== element) statsOwners.dispose('stats-render');
  statsArea = element;
};

export const getStatsArea = (): HTMLElement | null => statsArea;
export const getCurrentStatsVariable = (): string | null => statsState.currentVar;

export const getStatsColumnDefs: GetStatsColumnDefs = () => (
  STATS_COLUMN_CONFIGS.map((def) => ({ key: def.key, label: i18n.t(def.labelKey) }))
);

export const getSummaryFieldDefs: GetSummaryFieldDefs = () => (
  SUMMARY_FIELD_CONFIGS.map((def) => {
    const dataKeys = new Set<string>();
    const pushKey = (value?: string | null) => {
      const text = value?.trim();
      if (text) dataKeys.add(text);
    };
    pushKey(def.dataKey);
    def.extraDataKeys?.forEach(pushKey);
    const label = i18n.t(def.labelKey);
    pushKey(label);
    const cardLabel = (def.cardLabel ?? (def.dataKeyI18nKey ? i18n.t(def.dataKeyI18nKey) : def.dataKey)).trim() || def.dataKey;
    pushKey(cardLabel);
    return {
      key: def.key,
      label,
      cardLabel,
      dataKeys: Array.from(dataKeys),
      cardLabelClass: def.cardLabelClass,
    };
  })
);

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
    if (rect.height < 10 || rect.width < 10) return;
    const styles = getComputedStyle(area);
    const parsePx = (value: string) => {
      const numeric = Number.parseFloat(value.replace('px', '').trim());
      return Number.isFinite(numeric) ? numeric : 0;
    };
    const topPx = parsePx(styles.getPropertyValue('--ds-top-height'));
    const leftPx = parsePx(styles.getPropertyValue('--ds-left-width'));
    const splitPx = parsePx(styles.getPropertyValue('--splitter-width')) || 2;
    const targetTop = Math.max(120, Math.round(rect.height * 0.5));
    const maxLeft = Math.max(320, rect.width - splitPx - 280);
    const targetLeft = Math.min(maxLeft, Math.max(320, Math.round(rect.width * 0.65)));
    if (topPx <= 0) area.style.setProperty('--ds-top-height', `${targetTop}px`);
    if (leftPx <= 0) area.style.setProperty('--ds-left-width', `${targetLeft}px`);
  } catch {}
};

const snapshotOptions = (): StatsOptions => ({
  ...statsOptions,
  columns: { ...statsOptions.columns },
  summary: { ...statsOptions.summary },
});

export const rerenderStatsAreaContent: RerenderStatsAreaContent = () => {
  renderStatsArea(statsState.currentVar, statsState.data ?? undefined, statsState.lastOpts);
};

export const renderStatsArea: RenderStatsArea = (
  varName,
  statsData,
  opts,
) => {
  const area = ensureStatsArea();
  if (!area) return;
  const owner = statsOwners.begin('stats-render');
  ensureDatasetSplitDefaults();

  const mountMessage = (text: string) => mountStatsView(owner, area, h(StatsMessage, { text }));
  if (!varName) {
    statsState.currentVar = null;
    statsState.data = null;
    statsState.lastOpts = undefined;
    mountMessage(i18n.t('page.stats.selectVariable'));
    return;
  }
  if (opts?.loading) {
    statsState.lastOpts = { loading: true };
    mountMessage(i18n.t('page.stats.loading'));
    return;
  }
  if (opts?.error || !statsData) {
    statsState.currentVar = varName;
    statsState.data = null;
    statsState.lastOpts = opts;
    mountMessage(opts?.error ? i18n.t('page.stats.error') : i18n.t('page.stats.none'));
    return;
  }

  statsState.currentVar = varName;
  statsState.data = statsData;
  statsState.lastOpts = undefined;
  const weightName = getRendererWeightVariableName();
  const weightModeAllowed = !!(weightName && weightName !== varName);
  if (!weightModeAllowed) statsOptions.weighted = false;

  try {
    mountStatsView(owner, area, h(StatsView, {
      data: statsData,
      options: snapshotOptions(),
      summaryFields: getSummaryFieldDefs(),
      columns: getStatsColumnDefs(),
      weightModeAllowed,
      t: (key) => i18n.t(key),
      onWeightedChange: (value) => {
        statsOptions.weighted = value;
        const target = statsState.currentVar;
        if (target) void loadVariableDetails(target, { statsOnly: true });
        else rerenderStatsAreaContent();
      },
      onBooleanOptionChange: (key, value) => {
        statsOptions[key] = value;
        if (key === 'showPercent' && !value) statsOptions.columns.cpd = false;
        rerenderStatsAreaContent();
      },
      onSummaryChange: (key, value) => {
        statsOptions.summary[key] = value;
        rerenderStatsAreaContent();
      },
      onColumnChange: (key, value) => {
        statsOptions.columns[key] = value;
        rerenderStatsAreaContent();
      },
    }));
  } catch {
    mountMessage(i18n.t('page.stats.renderError'));
  }
};

const normalizeStatsPayload = (payload: unknown): {
  categories: VariableCategories | null;
  stats: VariableStatsDetails | null;
  possibleWeight: boolean | undefined;
} => {
  let categories: VariableCategories | null = null;
  let stats: VariableStatsDetails | null = null;
  if (!payload || typeof payload !== 'object') return { categories, stats, possibleWeight: undefined };
  const source = payload as Record<string, unknown>;
  const possibleWeight = normalizeOptionalBoolean((source as any).possible_weight ?? (source as any).possible_numeric);
  const rawCategories = source.categories && typeof source.categories === 'object'
    ? source.categories as Record<string, unknown>
    : null;
  if (rawCategories) {
    categories = {
      values: rawCategories.values,
      labels: rawCategories.labels,
      na_values: source.na_values ?? rawCategories.na_values,
      na_range: source.na_range ?? rawCategories.na_range,
      type: source.type ?? rawCategories.type,
      possibleWeight: normalizeOptionalBoolean((rawCategories as any).possible_weight ?? possibleWeight),
    };
  }
  const candidate: VariableStatsDetails = {
    unweightedTable: normalizeTableDetails(source.unweighted_table),
    weightedTable: normalizeTableDetails(source.weighted_table),
    unweightedSummary: normalizeSummaryDetails(source.unweighted_summary),
    weightedSummary: normalizeSummaryDetails(source.weighted_summary),
  };
  if (candidate.unweightedTable || candidate.weightedTable || candidate.unweightedSummary || candidate.weightedSummary) {
    stats = candidate;
  }
  return { categories, stats, possibleWeight };
};

const normalizeFragmentCategories = (payload: unknown): VariableCategories | null => {
  if (!payload || typeof payload !== 'object') return null;
  const source = payload as Record<string, unknown>;
  return {
    values: source.values,
    labels: source.labels,
    na_values: source.na_values,
    na_range: source.na_range,
    type: source.type,
    possibleWeight: normalizeOptionalBoolean(source.possible_weight),
  };
};

export const loadVariableDetails: LoadVariableDetails = async (varName, opts) => {
  const statsOnly = opts?.statsOnly === true;
  const detailsOwner = statsOnly ? null : statsOwners.begin('stats-details-load');
  const statsOwner = statsOwners.begin('stats-data-load');
  if (!statsOnly) {
    statsState.categories = null;
    renderLabelsArea(varName, undefined, { loading: true });
    renderStatsArea(varName, null, { loading: true });
  }

  let fragmentCategories: VariableCategories | null = null;
  if (detailsOwner) {
    const fragment = await runOwnedTask(
      detailsOwner,
      () => invokeTypedMain(IpcInvoke.variableCategoriesFromFragment, varName),
    );
    if (fragment.status === 'stale') return;
    if (fragment.status === 'completed') {
      fragmentCategories = normalizeFragmentCategories(fragment.value);
      if (fragmentCategories) renderLabelsArea(varName, fragmentCategories, { statsAvailable: false });
    }
  }

  const response = await runOwnedTask(
    detailsOwner || statsOwner,
    () => invokeTypedMain(IpcInvoke.describeVariableStats, varName, getRendererWeightVariableName()),
  );
  if (response.status === 'stale') return;
  if (response.status === 'failed') {
    if (detailsOwner && !detailsOwner.signal.aborted) renderLabelsArea(varName, undefined, { error: true });
    if (!statsOwner.signal.aborted) renderStatsArea(varName, null, { error: true });
    return;
  }

  const normalized = normalizeStatsPayload(response.value);
  if (detailsOwner && !detailsOwner.signal.aborted) {
    const resolvedCategories = fragmentCategories
      ? { ...fragmentCategories, possibleWeight: normalized.categories?.possibleWeight ?? normalized.possibleWeight }
      : normalized.categories || { possibleWeight: normalized.possibleWeight } as VariableCategories;
    statsState.categories = resolvedCategories;
    renderLabelsArea(varName, resolvedCategories, { statsAvailable: !!normalized.stats });
  }
  if (!statsOwner.signal.aborted) {
    const localizedStats = overlayStatsCategoryLabels(
      normalized.stats,
      fragmentCategories
        ? {
            values: normalizeStringList(fragmentCategories.values),
            labels: normalizeStringList(fragmentCategories.labels),
          }
        : null,
    );
    renderStatsArea(varName, localizedStats);
  }
};

try {
  const owner = statsOwners.begin('stats-subscriptions');
  owner.onDispose(coms.on('reloadVariableLanguage', (name: unknown) => {
    const varName = typeof name === 'string' ? name : '';
    if (!varName) return;
    void (async () => {
      const languageOwner = statsOwners.begin('stats-language-load');
      const fragment = await runOwnedTask(
        languageOwner,
        () => invokeTypedMain(IpcInvoke.variableCategoriesFromFragment, varName),
      );
      if (fragment.status !== 'completed' || languageOwner.signal.aborted) return;
      const localized = normalizeFragmentCategories(fragment.value);
      const categories = localized
        ? {
            ...localized,
            possibleWeight: statsState.categories?.possibleWeight,
          }
        : statsState.categories;
      statsState.categories = categories;
      renderLabelsArea(varName, categories ?? undefined, {
        statsAvailable: !!statsState.data,
      });
      if (statsState.currentVar === varName && statsState.data) {
        const next = overlayStatsCategoryLabels(
          statsState.data,
          categories
            ? {
                values: normalizeStringList(categories.values),
                labels: normalizeStringList(categories.labels),
              }
            : null,
        );
        renderStatsArea(varName, next);
      }
    })();
  }));
  owner.onDispose(coms.on('loadVariableDetailsStatsOnly', (name: unknown) => {
    const varName = typeof name === 'string' ? name : '';
    if (varName) void loadVariableDetails(varName, { statsOnly: true });
  }));
  owner.onDispose(coms.on('reloadVariableDetails', (name: unknown) => {
    const varName = typeof name === 'string' ? name : '';
    if (varName) void loadVariableDetails(varName, { statsOnly: false });
  }));
} catch {}
