/** Preact labels and categories editor with drag sorting and commit controls. */

import Sortable = require('sortablejs');
import { ComponentChildren, render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LifecycleOwner } from './lifecycleOwners';
import * as utils from '../utils';
import { isValueWithinRange } from './shared';

export type LabelsRender = (
  view: ComponentChildren,
  container: HTMLElement,
) => void;

export type LabelsMessageProps = {
  text: string;
};

export const LabelsMessage = ({ text }: LabelsMessageProps) => (
  <p class="labels-area__message" data-labels-view="preact">{text}</p>
);

export type LabelsRowViewModel = {
  id: string;
  value: string;
  label: string;
  isMissing: boolean;
  isExplicitMissing: boolean;
};

export type LabelsPayload = {
  values: string[];
  labels: string[];
  missing_values: string[];
  missing_range: { min: string; max: string } | null;
};

export type LabelsText = {
  missingHeader: string;
  valueHeader: string;
  labelHeader: string;
  dragToReorder: string;
  deleteCategory: string;
  addCategory: string;
  range: string;
  rangeMin: string;
  rangeMax: string;
};

export type LabelsTableProps = {
  rows: LabelsRowViewModel[];
  rangeAllowed: boolean;
  rangeActive: boolean;
  rangeMin: string;
  rangeMax: string;
  text: LabelsText;
  onDraftChange: (payload: LabelsPayload, delayMs?: number) => void;
  onCommit: (payload: LabelsPayload, delayMs?: number) => void;
};

type RangeState = {
  active: boolean;
  min: string;
  max: string;
};

export const moveLabelsRow = (
  rows: LabelsRowViewModel[],
  id: string,
  offset: -1 | 1,
): LabelsRowViewModel[] => {
  const index = rows.findIndex((row) => row.id === id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
};

const activeRange = (
  rangeAllowed: boolean,
  range: RangeState,
): { min: number; max: number } | null => {
  if (!rangeAllowed || !range.active) return null;
  const minNum = utils.asNumeric(range.min);
  const maxNum = utils.asNumeric(range.max);
  if (Number.isNaN(minNum) || Number.isNaN(maxNum)) return null;
  return {
    min: Math.min(minNum, maxNum),
    max: Math.max(minNum, maxNum),
  };
};

export const buildLabelsPayload = (
  rows: Array<Pick<LabelsRowViewModel, 'value' | 'label' | 'isExplicitMissing'>>,
  rangeAllowed: boolean,
  range: RangeState,
): LabelsPayload => {
  const values: string[] = [];
  const labels: string[] = [];
  const missingValues: string[] = [];
  rows.forEach((row) => {
    const value = String(row.value ?? '').trim();
    const label = String(row.label ?? '').trim();
    if (!value) return;
    values.push(value);
    labels.push(label);
    if (row.isExplicitMissing) missingValues.push(value);
  });

  const min = String(range.min ?? '').trim();
  const max = String(range.max ?? '').trim();
  const missingRange = rangeAllowed && range.active && min && max
    ? { min, max }
    : null;
  return {
    values,
    labels,
    missing_values: missingValues,
    missing_range: missingRange,
  };
};

const CustomCheckbox = ({
  checked,
  disabled,
  explicitMissing,
  ariaLabel,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  explicitMissing?: boolean;
  ariaLabel: string;
  onToggle: () => void;
}) => (
  <div
    class={`custom-checkbox ds-labels-table__checkbox${disabled ? ' custom-checkbox--disabled' : ''}`}
    role="checkbox"
    tabIndex={disabled ? -1 : 0}
    aria-checked={checked ? 'true' : 'false'}
    aria-disabled={disabled ? 'true' : 'false'}
    aria-label={ariaLabel}
    data-fill="true"
    data-explicit-missing={explicitMissing === undefined ? undefined : explicitMissing ? 'true' : 'false'}
    style="--active-color: #7bb798"
    onClick={() => {
      if (!disabled) onToggle();
    }}
    onKeyDown={(event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        if (!disabled) onToggle();
      }
    }}
  >
    <svg
      viewBox="0 0 100 100"
      width="100%"
      height="100%"
      style="overflow: visible; position: absolute; top: -2px; left: -1px"
    >
      <path
        d="M17 45 L45 80 L92 -15"
        stroke="black"
        fill="none"
        class="tick-mark"
      />
    </svg>
  </div>
);

export const LabelsTable = ({
  rows,
  rangeAllowed,
  rangeActive,
  rangeMin,
  rangeMax,
  text,
  onDraftChange,
  onCommit,
}: LabelsTableProps) => {
  const [tableRows, setTableRows] = useState(rows);
  const [range, setRange] = useState<RangeState>({
    active: rangeActive,
    min: rangeMin,
    max: rangeMax,
  });
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const tableRowsRef = useRef(tableRows);
  const rangeRef = useRef(range);
  const rowIdSeq = useRef(rows.length);

  tableRowsRef.current = tableRows;
  rangeRef.current = range;

  const payloadFor = (
    nextRows = tableRowsRef.current,
    nextRange = rangeRef.current,
  ) => buildLabelsPayload(nextRows, rangeAllowed, nextRange);

  const draft = (
    nextRows = tableRowsRef.current,
    nextRange = rangeRef.current,
    delayMs = 40,
  ) => onDraftChange(payloadFor(nextRows, nextRange), delayMs);

  const commit = (
    nextRows = tableRowsRef.current,
    nextRange = rangeRef.current,
    delayMs = 600,
  ) => onCommit(payloadFor(nextRows, nextRange), delayMs);

  useEffect(() => {
    const tbody = tbodyRef.current;
    if (!tbody) return undefined;
    // Sortable mutates DOM order outside Preact; commit the resulting model order
    // immediately so the next render agrees with the DOM.
    const sortable = Sortable.create(tbody, {
      handle: '.ds-labels-drag',
      draggable: 'tr.ds-labels-data-row',
      animation: 120,
      ghostClass: 'ds-labels-row--dragover',
      chosenClass: 'ds-labels-row--dragging',
      fallbackOnBody: true,
      swapThreshold: 0.5,
      onEnd: () => {
        const orderedIds = Array.from(tbody.querySelectorAll<HTMLElement>('tr.ds-labels-data-row'))
          .map((row) => row.dataset.rowId)
          .filter((id): id is string => !!id);
        const byId = new Map(tableRowsRef.current.map((row) => [row.id, row]));
        const orderedRows = orderedIds
          .map((id) => byId.get(id))
          .filter((row): row is LabelsRowViewModel => !!row);
        if (orderedRows.length !== tableRowsRef.current.length) return;
        tableRowsRef.current = orderedRows;
        setTableRows(orderedRows);
        draft(orderedRows, rangeRef.current, 0);
        commit(orderedRows, rangeRef.current, 200);
      },
    });
    return () => sortable.destroy();
  }, []);

  const inRange = activeRange(rangeAllowed, range);

  const updateRow = (
    id: string,
    patch: Partial<Pick<LabelsRowViewModel, 'value' | 'label' | 'isExplicitMissing'>>,
  ) => {
    const nextRows = tableRowsRef.current.map((row) => (
      row.id === id ? { ...row, ...patch } : row
    ));
    tableRowsRef.current = nextRows;
    setTableRows(nextRows);
    return nextRows;
  };

  const updateRange = (patch: Partial<RangeState>) => {
    const nextRange = { ...rangeRef.current, ...patch };
    rangeRef.current = nextRange;
    setRange(nextRange);
    return nextRange;
  };

  const addRow = () => {
    const nextRows = [
      ...tableRowsRef.current,
      {
        id: `new-${rowIdSeq.current += 1}`,
        value: '',
        label: '',
        isMissing: false,
        isExplicitMissing: false,
      },
    ];
    tableRowsRef.current = nextRows;
    setTableRows(nextRows);
    draft(nextRows, rangeRef.current, 0);
  };

  const moveRow = (id: string, offset: -1 | 1) => {
    const nextRows = moveLabelsRow(tableRowsRef.current, id, offset);
    if (nextRows === tableRowsRef.current) return;
    tableRowsRef.current = nextRows;
    setTableRows(nextRows);
    draft(nextRows, rangeRef.current, 0);
    commit(nextRows, rangeRef.current, 200);
  };

  const deleteRow = (id: string) => {
    const nextRows = tableRowsRef.current.filter((row) => row.id !== id);
    tableRowsRef.current = nextRows;
    setTableRows(nextRows);
    draft(nextRows, rangeRef.current, 0);
    commit(nextRows);
  };

  return (
    <table class="ds-labels-table" data-labels-table-view="preact">
      <thead>
        <tr>
          <th class="ds-labels-table__drag" />
          <th class="ds-labels-table__missing">{text.missingHeader}</th>
          <th class="ds-labels-table__value">{text.valueHeader}</th>
          <th class="ds-labels-table__label">{text.labelHeader}</th>
          <th class="ds-labels-table__actions" />
        </tr>
      </thead>
      <tbody ref={tbodyRef}>
        {tableRows.map((row) => {
          const valueText = String(row.value ?? '').trim();
          const inMissingRange = isValueWithinRange(valueText, inRange);
          const missingDisabled = !!inMissingRange;
          const missingChecked = row.isExplicitMissing || !!inMissingRange;
          return (
            <tr class="ds-labels-data-row" data-row-id={row.id} key={row.id}>
              <td class="ds-labels-table__drag">
                <button
                  type="button"
                  class="ds-labels-drag"
                  title={text.dragToReorder}
                  aria-label={text.dragToReorder}
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                    event.preventDefault();
                    event.stopPropagation();
                    moveRow(row.id, event.key === 'ArrowUp' ? -1 : 1);
                  }}
                />
              </td>
              <td class="ds-labels-table__missing">
                <CustomCheckbox
                  checked={missingChecked}
                  disabled={missingDisabled}
                  explicitMissing={row.isExplicitMissing}
                  ariaLabel={`${text.missingHeader}: ${valueText || row.label}`}
                  onToggle={() => {
                    const nextRows = updateRow(row.id, { isExplicitMissing: !row.isExplicitMissing });
                    draft(nextRows, rangeRef.current, 0);
                    commit(nextRows);
                  }}
                />
              </td>
              <td class="ds-labels-table__value">
                <input
                  type="text"
                  class="ds-labels-table__input"
                  value={row.value}
                  onInput={(event) => {
                    const nextRows = updateRow(row.id, { value: event.currentTarget.value });
                    draft(nextRows);
                  }}
                  onChange={(event) => {
                    const nextRows = updateRow(row.id, { value: event.currentTarget.value });
                    commit(nextRows);
                  }}
                  onBlur={(event) => {
                    const nextRows = updateRow(row.id, { value: event.currentTarget.value });
                    commit(nextRows);
                  }}
                />
              </td>
              <td class="ds-labels-table__label">
                <input
                  type="text"
                  class="ds-labels-table__input"
                  value={row.label}
                  onInput={(event) => {
                    const nextRows = updateRow(row.id, { label: event.currentTarget.value });
                    draft(nextRows);
                  }}
                  onChange={(event) => {
                    const nextRows = updateRow(row.id, { label: event.currentTarget.value });
                    commit(nextRows);
                  }}
                  onBlur={(event) => {
                    const nextRows = updateRow(row.id, { label: event.currentTarget.value });
                    commit(nextRows);
                  }}
                />
              </td>
              <td class="ds-labels-table__actions">
                <button
                  type="button"
                  class="ds-labels-delete"
                  title={text.deleteCategory}
                  aria-label={text.deleteCategory}
                  onClick={() => deleteRow(row.id)}
                >
                  <img src="../assets/xcircle.svg" alt="" aria-hidden="true" />
                </button>
              </td>
            </tr>
          );
        })}
        <tr class="ds-labels-add-row">
          <td class="ds-labels-add-row__cell" colSpan={4}>
            <div class="ds-labels-add-row__content">
              <span class="ds-labels-add-row__label">{text.addCategory}</span>
            </div>
          </td>
          <td class="ds-labels-table__actions">
            <button
              type="button"
              class="ds-labels-add"
              onClick={addRow}
              title={text.addCategory}
              aria-label={text.addCategory}
            >
              <img src="../assets/plus.svg" alt="" aria-hidden="true" />
            </button>
          </td>
        </tr>
        <tr class="ds-labels-range-row">
          <td class="ds-labels-table__drag" />
          <td class="ds-labels-table__missing ds-labels-table__missing--range">
            <div class="ds-labels-range-checkbox" aria-disabled={rangeAllowed ? 'false' : 'true'}>
              <CustomCheckbox
                checked={range.active}
                disabled={!rangeAllowed}
                ariaLabel={text.range}
                onToggle={() => {
                  if (!rangeAllowed) return;
                  const nextRange = updateRange({ active: !range.active });
                  draft(tableRowsRef.current, nextRange, 0);
                  commit(tableRowsRef.current, nextRange);
                }}
              />
            </div>
          </td>
          <td class="ds-labels-table__range-content" colSpan={3}>
            <div
              class={`ds-labels-range-controls${rangeAllowed ? '' : ' ds-labels-range-controls--disabled'}`}
              aria-disabled={rangeAllowed ? 'false' : 'true'}
            >
              <span class="ds-labels-range-label">{text.range}</span>
              <div class={`ds-labels-range-inputs${rangeAllowed && range.active ? '' : ' ds-labels-range-inputs--disabled'}`}>
                <label class="ds-labels-range-inputs__item">
                  <input
                    type="text"
                    class="ds-labels-table__input ds-labels-range-input"
                    value={range.min}
                    placeholder={text.rangeMin}
                    disabled={!rangeAllowed || !range.active}
                    onInput={(event) => {
                      const nextRange = updateRange({ min: event.currentTarget.value });
                      draft(tableRowsRef.current, nextRange);
                    }}
                    onChange={(event) => {
                      const nextRange = updateRange({ min: event.currentTarget.value });
                      commit(tableRowsRef.current, nextRange);
                    }}
                    onBlur={(event) => {
                      const nextRange = updateRange({ min: event.currentTarget.value });
                      commit(tableRowsRef.current, nextRange);
                    }}
                  />
                </label>
                <label class="ds-labels-range-inputs__item">
                  <input
                    type="text"
                    class="ds-labels-table__input ds-labels-range-input"
                    value={range.max}
                    placeholder={text.rangeMax}
                    disabled={!rangeAllowed || !range.active}
                    onInput={(event) => {
                      const nextRange = updateRange({ max: event.currentTarget.value });
                      draft(tableRowsRef.current, nextRange);
                    }}
                    onChange={(event) => {
                      const nextRange = updateRange({ max: event.currentTarget.value });
                      commit(tableRowsRef.current, nextRange);
                    }}
                    onBlur={(event) => {
                      const nextRange = updateRange({ max: event.currentTarget.value });
                      commit(tableRowsRef.current, nextRange);
                    }}
                  />
                </label>
              </div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  );
};

export const mountLabelsView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: ComponentChildren,
  renderView: typeof render = render,
): void => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};
