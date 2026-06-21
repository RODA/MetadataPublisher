/** Statistics request, response, control, and renderer-state contracts. */

import type { CheckboxControl } from './shared.types';

export type StatsColumnKey = 'cpd';
export type SummaryFieldKey = 'min' | 'q1' | 'median' | 'q3' | 'max' | 'mean' | 'stddev';

export type StatsColumnDef = { key: StatsColumnKey; label: string };
export type StatsColumnConfig = { key: StatsColumnKey; labelKey: string };

export type SummaryFieldDef = {
  key: SummaryFieldKey;
  label: string;
  cardLabel: string;
  dataKeys: string[];
  cardLabelClass?: string;
};

export type SummaryFieldConfig = {
  key: SummaryFieldKey;
  dataKey: string;
  labelKey: string;
  extraDataKeys?: string[];
  dataKeyI18nKey?: string;
  cardLabel?: string;
  cardLabelClass?: string;
};

export type VariableTableDetails = {
  output: string | null;
  outputNoLabels: string | null;
  values: string[];
  names: string[];
  fre: (string | null)[];
  rel: (string | null)[];
  per: (string | null)[];
  vld: (string | null)[];
  cpd: (string | null)[];
};

export type VariableSummaryDetails = {
  names: string[];
  values: (string | null)[];
};

export type VariableStatsDetails = {
  unweightedTable: VariableTableDetails | null;
  weightedTable: VariableTableDetails | null;
  unweightedSummary: VariableSummaryDetails | null;
  weightedSummary: VariableSummaryDetails | null;
};

export type StatsOptions = {
  weighted: boolean;
  rOutput: boolean;
  validMode: boolean;
  showBarChart: boolean;
  showLabels: boolean;
  showPercent: boolean;
  showMissing: boolean;
  columns: Record<StatsColumnKey, boolean>;
  summary: Record<SummaryFieldKey, boolean>;
};

export type GetStatsColumnDefs = () => StatsColumnDef[];

export type GetSummaryFieldDefs = () => SummaryFieldDef[];

export type RenderStatsArea = (
  varName: string | null,
  statsData?: VariableStatsDetails | null,
  opts?: { loading?: boolean; error?: boolean }
) => void;

export type RerenderStatsAreaContent = () => void;

export type LoadVariableDetails = (varName: string, opts?: { statsOnly?: boolean }) => Promise<void>;

export type StatsColumnControls = Partial<Record<StatsColumnKey, CheckboxControl>>;
