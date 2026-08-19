/** Applies the selected DDI content language to backend-generated statistics. */

import type { VariableStatsDetails, VariableTableDetails } from './stats.types';

export type LocalizedCategoryLabels = {
  values: string[];
  labels: string[];
};

const overlayTableLabels = (
  table: VariableTableDetails | null,
  categories: LocalizedCategoryLabels,
): VariableTableDetails | null => {
  if (!table) return null;
  const labelsByValue = new Map<string, string>();
  categories.values.forEach((value, index) => {
    const label = categories.labels[index];
    if (label !== undefined) labelsByValue.set(String(value), String(label));
  });
  return {
    ...table,
    names: table.values.map((value, index) => (
      labelsByValue.has(String(value))
        ? (labelsByValue.get(String(value)) ?? '')
        : (table.names[index] ?? '')
    )),
  };
};

export const overlayStatsCategoryLabels = (
  stats: VariableStatsDetails | null,
  categories: LocalizedCategoryLabels | null,
): VariableStatsDetails | null => {
  if (!stats || !categories) return stats;
  return {
    ...stats,
    unweightedTable: overlayTableLabels(stats.unweightedTable, categories),
    weightedTable: overlayTableLabels(stats.weightedTable, categories),
  };
};
