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
