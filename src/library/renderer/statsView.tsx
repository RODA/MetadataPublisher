/** Preact view for summaries, frequency tables, and statistics configuration controls. */

import { ComponentChildren, render } from 'preact';
import * as utils from '../utils';
import type { LifecycleOwner } from './lifecycleOwners';
import type {
  StatsColumnDef,
  StatsColumnKey,
  StatsOptions,
  SummaryFieldDef,
  SummaryFieldKey,
  VariableStatsDetails,
  VariableSummaryDetails,
  VariableTableDetails,
} from './stats.types';

type Translate = (key: string) => string;

export type StatsViewProps = {
  data: VariableStatsDetails;
  options: StatsOptions;
  summaryFields: SummaryFieldDef[];
  columns: StatsColumnDef[];
  weightModeAllowed: boolean;
  t: Translate;
  onWeightedChange: (value: boolean) => void;
  onBooleanOptionChange: (
    key: 'rOutput' | 'validMode' | 'showBarChart' | 'showLabels' | 'showPercent' | 'showMissing',
    value: boolean,
  ) => void;
  onSummaryChange: (key: SummaryFieldKey, value: boolean) => void;
  onColumnChange: (key: StatsColumnKey, value: boolean) => void;
};

export const StatsMessage = ({ text }: { text: string }) => (
  <p class="labels-area__message" data-stats-view="preact">{text}</p>
);

const CheckboxGraphic = ({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onToggle: () => void;
}) => (
  <div
    class={`custom-checkbox ds-labels-table__checkbox ds-stats-checkbox__box${disabled ? ' custom-checkbox--disabled' : ''}`}
    role="checkbox"
    tabIndex={disabled ? -1 : 0}
    aria-checked={checked ? 'true' : 'false'}
    aria-disabled={disabled ? 'true' : 'false'}
    aria-label={label}
    data-fill="true"
    style="--active-color: #7bb798"
    onClick={(event) => {
      event.preventDefault();
      event.stopPropagation();
      onToggle();
    }}
    onKeyDown={(event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }
    }}
  >
    <svg
      viewBox="0 0 100 100"
      width="100%"
      height="100%"
      style="overflow: visible; position: absolute; top: -2px; left: -1px"
    >
      <path d="M17 45 L45 80 L92 -15" stroke="black" fill="none" class="tick-mark" />
    </svg>
  </div>
);

const StatsCheckbox = ({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) => {
  const toggle = () => {
    if (!disabled) onChange(!checked);
  };
  return (
    <label
      class={`ds-stats-checkbox${disabled ? ' is-disabled' : ''}`}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('.custom-checkbox')) return;
        event.preventDefault();
        toggle();
      }}
    >
      <CheckboxGraphic checked={checked} disabled={disabled} label={label} onToggle={toggle} />
      <span class="ds-stats-checkbox__text">{label}</span>
    </label>
  );
};

const formatNumberValue = (numeric: number, opts?: Intl.NumberFormatOptions): string => (
  numeric.toLocaleString(undefined, { maximumFractionDigits: 3, ...opts })
);

const formatStatDisplay = (value: string | null, fallbackDash = false): string => {
  if (value === null || value === undefined) return fallbackDash ? '—' : '';
  const text = String(value).trim();
  if (!text) return fallbackDash ? '—' : '';
  const numeric = utils.asNumeric(text);
  return Number.isNaN(numeric) ? text : formatNumberValue(numeric);
};

const resolveSummaryValue = (
  data: VariableSummaryDetails,
  field: SummaryFieldDef,
): string | null | undefined => {
  const normalize = (name: string) => name.replace(/[\s.]+/g, ' ').trim().toLowerCase();
  const direct = new Map<string, string | null>();
  const normalized = new Map<string, string | null>();
  data.names.forEach((name, index) => {
    if (!name) return;
    const value = data.values[index] ?? null;
    direct.set(name, value);
    normalized.set(normalize(name), value);
  });
  for (const candidate of field.dataKeys) {
    if (direct.has(candidate)) return direct.get(candidate);
    const key = normalize(candidate);
    if (normalized.has(key)) return normalized.get(key);
  }
  return undefined;
};

const SummaryView = ({
  data,
  fields,
  noSelectionText,
  unavailableText,
}: {
  data: VariableSummaryDetails | null;
  fields: SummaryFieldDef[];
  noSelectionText: string;
  unavailableText: string;
}) => {
  if (!data || !fields.length) {
    return <StatsMessage text={!fields.length ? noSelectionText : unavailableText} />;
  }
  const items = fields.flatMap((field) => {
    const value = resolveSummaryValue(data, field);
    return value === undefined ? [] : [{ field, value }];
  });
  if (!items.length) return <StatsMessage text="Selected summary metrics are unavailable." />;
  return (
    <div class="ds-stats-summary">
      {items.map(({ field, value }) => (
        <div key={field.key} class="ds-stats-summary__item">
          <span class={`ds-stats-summary__label${field.cardLabelClass ? ` ${field.cardLabelClass}` : ''}`}>
            {field.cardLabel}
          </span>
          <span class="ds-stats-summary__value">{formatStatDisplay(value, true)}</span>
        </div>
      ))}
    </div>
  );
};

type FrequencyRow = {
  index: number;
  value: string;
  label: string;
  missing: boolean;
  percent: number | null;
};

const buildFrequencyRows = (table: VariableTableDetails, options: StatsOptions): FrequencyRow[] => {
  const count = Math.max(
    table.values.length,
    table.names.length,
    table.fre.length,
    table.rel.length,
    table.per.length,
    table.cpd.length,
  );
  const isMissing = (index: number) => {
    const beyondValues = table.values.length > 0 && index >= table.values.length;
    const hasValid = table.vld.length > index;
    return beyondValues || (hasValid && (table.vld[index] === null || table.vld[index] === undefined));
  };
  let validTotal = 0;
  for (let index = 0; index < count; index += 1) {
    if (isMissing(index)) continue;
    const numeric = utils.asNumeric(table.fre[index]);
    if (!Number.isNaN(numeric)) validTotal += numeric;
  }
  const percentFor = (index: number, missing: boolean): number | null => {
    if (missing && options.validMode) return null;
    if (options.columns.cpd) {
      const numeric = utils.asNumeric(table.cpd[index]);
      return Number.isNaN(numeric) ? null : numeric;
    }
    if (options.validMode) {
      const numeric = utils.asNumeric(table.fre[index]);
      return Number.isNaN(numeric) || validTotal <= 0 ? null : (numeric / validTotal) * 100;
    }
    const numeric = utils.asNumeric(table.rel[index]);
    return Number.isNaN(numeric) ? null : numeric * 100;
  };
  const rows: FrequencyRow[] = [];
  for (let index = 0; index < count; index += 1) {
    const missing = isMissing(index);
    if (!options.showMissing && missing) continue;
    const value = table.values[index] ?? (missing ? '—' : '');
    const sourceLabel = table.names[index] ?? '';
    rows.push({
      index,
      value,
      label: missing ? sourceLabel : (sourceLabel || value),
      missing,
      percent: percentFor(index, missing),
    });
  }
  return rows;
};

const FrequencyView = ({ table, options, t }: {
  table: VariableTableDetails;
  options: StatsOptions;
  t: Translate;
}) => {
  if (options.rOutput) {
    const output = options.showLabels ? table.output : (table.outputNoLabels ?? table.output);
    return output
      ? <pre class="ds-stats-output">{output}</pre>
      : <StatsMessage text="R output not available for this variable." />;
  }
  const sourceRowCount = Math.max(
    table.values.length,
    table.names.length,
    table.fre.length,
    table.rel.length,
    table.per.length,
    table.cpd.length,
  );
  if (!sourceRowCount) return <StatsMessage text="No frequency information available." />;
  const rows = buildFrequencyRows(table, options);
  if (!rows.length) return <StatsMessage text="No rows to display with the current selections." />;
  const maxPercent = rows.reduce((max, row) => row.percent === null ? max : Math.max(max, row.percent), 0);
  let previousMissing = false;
  return (
    <table class="ds-stats-table">
      <thead>
        <tr>
          <th class="ds-stats-table__value">{t('page.metadata.value')}</th>
          {options.showLabels && <th class="ds-stats-table__label">{t('page.metadata.label')}</th>}
          <th class="ds-stats-table__cases">{t('page.stats.table.cases')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const startsMissing = row.missing && !previousMissing;
          previousMissing = row.missing;
          const percentText = row.percent === null
            ? ''
            : `${formatNumberValue(row.percent, {
              useGrouping: false,
              minimumFractionDigits: row.percent > 0 && row.percent < 1 ? 1 : 0,
              maximumFractionDigits: 1,
            })}%`;
          const relative = row.percent !== null && maxPercent > 0
            ? Math.max(0, Math.min(100, (row.percent / maxPercent) * 100))
            : 0;
          return (
            <tr
              key={row.index}
              class={`ds-stats-table__row${row.missing ? ' ds-stats-row--missing' : ''}${startsMissing ? ' ds-stats-row--missing-start' : ''}`}
            >
              <td class="ds-stats-table__value">{row.value}</td>
              {options.showLabels && <td class="ds-stats-table__label">{row.label}</td>}
              <td class="ds-stats-table__cases">
                <div class="ds-stats-table__cases-wrapper">
                  <span class="ds-stats-table__cases-value">{formatStatDisplay(table.fre[row.index] ?? null)}</span>
                  <div class="ds-stats-bar-area">
                    {options.showBarChart && row.percent !== null && maxPercent > 0 && (
                      <div class="ds-stats-bar"><div class="ds-stats-bar__fill" style={{ width: `${relative}%` }} /></div>
                    )}
                    {options.showPercent && percentText && <span class="ds-stats-bar__percent">{percentText}</span>}
                  </div>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};

export const StatsView = ({
  data,
  options,
  summaryFields,
  columns,
  weightModeAllowed,
  t,
  onWeightedChange,
  onBooleanOptionChange,
  onSummaryChange,
  onColumnChange,
}: StatsViewProps) => {
  const summary = (options.weighted ? data.weightedSummary : data.unweightedSummary)
    ?? (options.weighted ? data.unweightedSummary : data.weightedSummary);
  const table = (options.weighted ? data.weightedTable : data.unweightedTable)
    ?? (options.weighted ? data.unweightedTable : data.weightedTable);
  const summaryAvailable = !!data.unweightedSummary || !!data.weightedSummary;
  const frequencyAvailable = !!table;
  const frequencyLocked = !frequencyAvailable || options.rOutput;
  const activeSummary = summaryFields.filter((field) => options.summary[field.key]);

  return (
    <div class="ds-stats-layout" data-stats-view="preact">
      <div class="ds-stats-options">
        <StatsCheckbox
          label={t('page.stats.weighted')}
          checked={options.weighted}
          disabled={!weightModeAllowed}
          onChange={onWeightedChange}
        />
        <div class="ds-stats-options__heading" style={{ marginTop: '15px' }}>
          {t('page.stats.heading.summaryMetrics')}
        </div>
        {summaryFields.map((field) => (
          <StatsCheckbox
            key={field.key}
            label={field.label}
            checked={options.summary[field.key]}
            disabled={!summaryAvailable}
            onChange={(value) => onSummaryChange(field.key, value)}
          />
        ))}
        <div class="ds-stats-options__heading" style={{ marginTop: '15px' }}>
          {t('page.stats.heading.frequencyOptions')}
        </div>
        <StatsCheckbox label={t('page.stats.frequency.rOutput')} checked={options.rOutput} disabled={!frequencyAvailable} onChange={(value) => onBooleanOptionChange('rOutput', value)} />
        <StatsCheckbox label={t('page.stats.frequency.labels')} checked={options.showLabels} disabled={!frequencyAvailable} onChange={(value) => onBooleanOptionChange('showLabels', value)} />
        <StatsCheckbox label={t('page.stats.frequency.showMissing')} checked={options.showMissing} disabled={frequencyLocked} onChange={(value) => onBooleanOptionChange('showMissing', value)} />
        <StatsCheckbox label={t('page.stats.frequency.barChart')} checked={options.showBarChart} disabled={frequencyLocked} onChange={(value) => onBooleanOptionChange('showBarChart', value)} />
        <StatsCheckbox label={t('page.stats.frequency.valid')} checked={options.validMode} disabled={frequencyLocked} onChange={(value) => onBooleanOptionChange('validMode', value)} />
        <StatsCheckbox label={t('page.stats.frequency.percent')} checked={options.showPercent} disabled={frequencyLocked} onChange={(value) => onBooleanOptionChange('showPercent', value)} />
        {columns.map((column) => (
          <StatsCheckbox
            key={column.key}
            label={column.label}
            checked={options.columns[column.key]}
            disabled={frequencyLocked || !options.showPercent}
            onChange={(value) => onColumnChange(column.key, value)}
          />
        ))}
      </div>
      <div class="ds-stats-content">
        <div class="ds-stats-section">
          <SummaryView
            data={summary}
            fields={activeSummary}
            noSelectionText={t('page.stats.summary.noMetricsSelected')}
            unavailableText={t('page.stats.summary.notAvailable')}
          />
        </div>
        <div class="ds-stats-section ds-stats-section--frequencies">
          {table
            ? <FrequencyView table={table} options={options} t={t} />
            : <StatsMessage text={t('page.stats.table.unavailable')} />}
        </div>
      </div>
    </div>
  );
};

export const mountStatsView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: ComponentChildren,
  renderView: typeof render = render,
): void => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};
