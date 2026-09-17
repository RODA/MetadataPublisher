/** Preact variable table with selection, weight controls, and drag reordering. */

import Sortable = require('sortablejs');
import { ComponentChildren, h, render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LifecycleOwner } from '../lifecycleOwners';
import type { VariableMeta } from './tree.types';

export type VariableColumn = {
  key: string;
  label: string;
  min: number;
  default: number;
};

export type VariableOption = {
  value: string;
  label: string;
};

export type VariableTableText = {
  empty: string;
  reorder: string;
};

export type VariablePatch = {
  name: string;
  field: 'name' | 'label' | 'type' | 'width' | 'decimals' | 'measure';
  value: string;
  previousValue: string;
};

export type VariableTableProps = {
  variables: VariableMeta[];
  columns: readonly VariableColumn[];
  columnWidths: number[];
  selectedVariable: string | null;
  weightVariable: string | null;
  typeOptions: VariableOption[];
  measureOptions: VariableOption[];
  text: VariableTableText;
  onColumnResize: (index: number, width: number) => void;
  onColumnResizeEnd: () => void;
  onSelectVariable: (name: string) => void;
  onPatchVariable: (patch: VariablePatch) => void;
  onDraftVariable: (name: string, field: VariablePatch['field'], value: string) => void;
  onToggleWeight: (name: string) => void;
  onVisibleProbe: (body: HTMLElement) => void;
  onPauseVisibleProbe: () => void;
  onReorder: (orderedNames: string[]) => void;
};

export type VariableTableRender = (
  view: ComponentChildren,
  container: HTMLElement,
) => void;

type RowMetadataState = {
  state?: string;
  title?: string;
};

const numberValue = (value: unknown): string => (
  value === undefined || value === null ? '' : String(value)
);

const selectValue = (value: unknown, options: VariableOption[]): string => {
  const raw = String(value ?? '').trim().toLowerCase();
  const match = options.find((option) => option.value.toLowerCase() === raw);
  return match?.value ?? '';
};

export const moveVariableRow = (
  rows: VariableMeta[],
  name: string,
  offset: -1 | 1,
): VariableMeta[] => {
  const index = rows.findIndex((row) => row.name === name);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
};

const Checkbox = ({
  checked,
  disabled,
  ariaLabel,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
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
    style="--active-color: #7bb798"
    onClick={(event) => {
      if (disabled) return;
      event.stopPropagation();
      onToggle();
    }}
    onKeyDown={(event) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (disabled) return;
      event.stopPropagation();
      onToggle();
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

export const VariableTableView = ({
  variables,
  columns,
  columnWidths,
  selectedVariable,
  weightVariable,
  typeOptions,
  measureOptions,
  text,
  onColumnResize,
  onColumnResizeEnd,
  onSelectVariable,
  onPatchVariable,
  onDraftVariable,
  onToggleWeight,
  onVisibleProbe,
  onPauseVisibleProbe,
  onReorder,
}: VariableTableProps) => {
  const [rows, setRows] = useState(variables);
  const [widths, setWidths] = useState(columnWidths);
  const [currentSelected, setCurrentSelected] = useState(selectedVariable);
  const [currentWeight, setCurrentWeight] = useState(weightVariable);
  const [metadataStates, setMetadataStates] = useState<Record<string, RowMetadataState>>({});
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  useEffect(() => {
    setRows(variables);
  }, [variables]);

  useEffect(() => {
    setWidths(columnWidths);
  }, [columnWidths]);

  useEffect(() => {
    setCurrentSelected(selectedVariable);
  }, [selectedVariable]);

  useEffect(() => {
    setCurrentWeight(weightVariable);
  }, [weightVariable]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return undefined;
    // Keep drag-and-drop as an imperative enhancement, then hand the new order
    // back to application state before Preact renders again.
    const sortable = Sortable.create(body, {
      handle: '.vars-table__cell--rownum',
      draggable: '.vars-table__row',
      animation: 120,
      ghostClass: 'vars-table__row--ghost',
      chosenClass: 'vars-table__row--dragging',
      onEnd: () => {
        const orderedNames = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'))
          .map((row) => row.dataset.varName)
          .filter((name): name is string => !!name);
        const byName = new Map(rowsRef.current.map((row) => [row.name, row]));
        const orderedRows = orderedNames
          .map((name) => byName.get(name))
          .filter((row): row is VariableMeta => !!row);
        if (orderedRows.length === rowsRef.current.length) {
          rowsRef.current = orderedRows;
          setRows(orderedRows);
          onReorder(orderedNames);
        }
      },
    });
    return () => sortable.destroy();
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return undefined;
    const onMetadataState = (event: Event) => {
      const detail = (event as CustomEvent<RowMetadataState & { name?: string }>).detail;
      const name = String(detail?.name ?? '').trim();
      if (!name) return;
      setMetadataStates((current) => ({
        ...current,
        [name]: {
          state: detail?.state ? String(detail.state) : undefined,
          title: detail?.title ? String(detail.title) : undefined,
        },
      }));
    };
    body.addEventListener('variable-metadata-state', onMetadataState);
    return () => body.removeEventListener('variable-metadata-state', onMetadataState);
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return undefined;
    const onLanguageLabels = (event: Event) => {
      const labels = (event as CustomEvent<{ labels?: Record<string, string> }>).detail?.labels;
      if (!labels || typeof labels !== 'object') return;
      setRows((current) => current.map((row) => (
        Object.prototype.hasOwnProperty.call(labels, row.name)
          ? { ...row, label: String(labels[row.name] ?? '') }
          : row
      )));
      for (const row of Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'))) {
        const name = String(row.dataset.varName ?? '').trim();
        if (!name || !Object.prototype.hasOwnProperty.call(labels, name)) continue;
        const input = row.querySelector('.vars-table__cell[data-column="label"] input') as HTMLInputElement | null;
        if (!input) continue;
        const label = String(labels[name] ?? '');
        input.value = label;
        input.title = label;
        input.dataset.committedValue = label;
      }
    };
    body.addEventListener('variable-language-labels', onLanguageLabels);
    return () => body.removeEventListener('variable-language-labels', onLanguageLabels);
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return undefined;
    const onScroll = () => onVisibleProbe(body);
    body.addEventListener('scroll', onScroll);
    const frame = requestAnimationFrame(() => onVisibleProbe(body));
    return () => {
      body.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [onVisibleProbe]);

  useEffect(() => () => {
    resizeCleanupRef.current?.();
    resizeCleanupRef.current = null;
  }, []);

  const gridTemplate = widths.map((width) => `${width}px`).join(' ');

  const commit = (
    variable: VariableMeta,
    field: VariablePatch['field'],
    previousValue: string,
    value: string,
  ) => {
    const nextValue = String(value ?? '').trim();
    if (nextValue === String(previousValue ?? '').trim()) return;
    onPatchVariable({
      name: variable.name,
      field,
      value: nextValue,
      previousValue,
    });
  };

  const patchLocal = (name: string, patch: Partial<VariableMeta>) => {
    setRows((current) => current.map((row) => (
      row.name === name ? { ...row, ...patch } : row
    )));
  };

  const moveRow = (name: string, offset: -1 | 1) => {
    const nextRows = moveVariableRow(rowsRef.current, name, offset);
    if (nextRows === rowsRef.current) return;
    rowsRef.current = nextRows;
    setRows(nextRows);
    onPauseVisibleProbe();
    onReorder(nextRows.map((row) => row.name));
  };

  return (
    <div class="vars-table" role="grid" style={{ '--vars-grid-template': gridTemplate }} data-variable-table-view="preact">
      <div class="vars-table__header" role="row">
        {columns.map((column, index) => (
          <div class="vars-table__cell vars-table__cell--head" role="columnheader" data-column={column.key} key={column.key}>
            {column.label}
            <span
              class="vars-table__resizer"
              role="separator"
              tabIndex={0}
              aria-label={column.label}
              aria-orientation="vertical"
              aria-valuemin={column.min}
              aria-valuenow={widths[index] ?? column.default}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const delta = event.key === 'ArrowLeft' ? -5 : 5;
                const next = Math.max(column.min, Math.round((widths[index] ?? column.default) + delta));
                setWidths((current) => current.map((width, widthIndex) => (
                  widthIndex === index ? next : width
                )));
                onColumnResize(index, next);
                onColumnResizeEnd();
              }}
              onMouseDown={(event) => {
                event.preventDefault();
                resizeCleanupRef.current?.();
                const startX = event.clientX;
                const startWidth = widths[index] ?? column.default;
                const onMouseMove = (moveEvent: MouseEvent) => {
                  const delta = moveEvent.clientX - startX;
                  const next = Math.max(column.min, Math.round(startWidth + delta));
                  setWidths((current) => current.map((width, widthIndex) => (
                    widthIndex === index ? next : width
                  )));
                  onColumnResize(index, next);
                };
                const cleanup = () => {
                  window.removeEventListener('mousemove', onMouseMove);
                  window.removeEventListener('mouseup', onMouseUp);
                  if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
                };
                const onMouseUp = () => {
                  cleanup();
                  onColumnResizeEnd();
                };
                resizeCleanupRef.current = cleanup;
                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
              }}
            />
          </div>
        ))}
      </div>
      <div class="vars-table__body" id="varsTableBody" role="rowgroup" ref={bodyRef}>
        {!rows.length ? (
          <p class="vars-table__empty">{text.empty}</p>
        ) : rows.map((variable, index) => {
          const type = selectValue(variable.type, typeOptions);
          const width = numberValue(variable.width);
          const decimals = numberValue(variable.decimals);
          const measure = selectValue(variable.measure, measureOptions);
          const metadataState = metadataStates[variable.name];
          const isString = type.toLowerCase() === 'string';
          const weightAllowed = variable.possible_weight === true;
          const selected = currentSelected === variable.name;
          return (
            <div
              class={`vars-table__row${selected ? ' is-selected' : ''}`}
              role="row"
              aria-selected={selected ? 'true' : 'false'}
              tabIndex={0}
              data-var-name={variable.name}
              data-possible-weight-hydrated={typeof variable.possible_weight === 'boolean' ? 'true' : 'false'}
              data-metadata-state={metadataState?.state || undefined}
              title={metadataState?.title || undefined}
              key={variable.name}
              onClick={(event) => {
                const target = event.target as HTMLElement | null;
                if (weightAllowed && target?.closest('.vars-table__cell--weight')) return;
                onPauseVisibleProbe();
                setCurrentSelected(variable.name);
                onSelectVariable(variable.name);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setCurrentSelected(variable.name);
                  onSelectVariable(variable.name);
                }
              }}
            >
              <div
                class="vars-table__cell vars-table__cell--rownum"
                role="gridcell"
                data-column="rownum"
                tabIndex={0}
                aria-label={`${text.reorder}: ${variable.name}`}
                aria-keyshortcuts="ArrowUp ArrowDown"
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  event.stopPropagation();
                  moveRow(variable.name, event.key === 'ArrowUp' ? -1 : 1);
                }}
              >
                {index + 1}
              </div>
              <div class="vars-table__cell vars-table__cell--input" role="gridcell" data-column="name">
                <input
                  type="text"
                  class="vars-table__input"
                  defaultValue={variable.name}
                  data-committed-value={variable.name}
                  onInput={(event) => {
                    onDraftVariable(variable.name, 'name', event.currentTarget.value);
                  }}
                  onChange={(event) => commit(variable, 'name', variable.name, event.currentTarget.value)}
                  onBlur={(event) => commit(variable, 'name', variable.name, event.currentTarget.value)}
                />
              </div>
              <div class="vars-table__cell vars-table__cell--input" role="gridcell" data-column="label">
                <input
                  type="text"
                  class="vars-table__input"
                  defaultValue={variable.label ?? ''}
                  title={variable.label ?? ''}
                  data-committed-value={variable.label ?? ''}
                  onInput={(event) => {
                    event.currentTarget.title = event.currentTarget.value || '';
                    onDraftVariable(variable.name, 'label', event.currentTarget.value);
                  }}
                  onChange={(event) => commit(variable, 'label', String(variable.label ?? ''), event.currentTarget.value)}
                  onBlur={(event) => commit(variable, 'label', String(variable.label ?? ''), event.currentTarget.value)}
                />
              </div>
              <div class="vars-table__cell vars-table__cell--input" role="gridcell" data-column="type">
                <select
                  class="custom-select vars-table__select"
                  value={type}
                  data-committed-value={type}
                  onChange={(event) => {
                    patchLocal(variable.name, { type: event.currentTarget.value });
                    commit(variable, 'type', type, event.currentTarget.value);
                  }}
                >
                  <option value="">---</option>
                  {typeOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
                <span class="vars-select-arrow">{'\u25BC'}</span>
              </div>
              <div class="vars-table__cell vars-table__cell--input" role="gridcell" data-column="width">
                <input
                  type="text"
                  class="vars-table__input vars-table__input--number"
                  defaultValue={width}
                  data-committed-value={width}
                  onInput={(event) => {
                    const numeric = event.currentTarget.value.replace(/\D+/g, '');
                    if (event.currentTarget.value !== numeric) event.currentTarget.value = numeric;
                    onDraftVariable(variable.name, 'width', numeric);
                  }}
                  onChange={(event) => commit(variable, 'width', width, event.currentTarget.value)}
                  onBlur={(event) => commit(variable, 'width', width, event.currentTarget.value)}
                />
              </div>
              <div class="vars-table__cell vars-table__cell--input" role="gridcell" data-column="decimals">
                <input
                  type="text"
                  class={`vars-table__input vars-table__input--number${isString ? ' vars-table__input--readonly' : ''}`}
                  readOnly={isString}
                  defaultValue={decimals}
                  data-committed-value={decimals}
                  onInput={(event) => {
                    const numeric = event.currentTarget.value.replace(/\D+/g, '');
                    if (event.currentTarget.value !== numeric) event.currentTarget.value = numeric;
                    onDraftVariable(variable.name, 'decimals', numeric);
                  }}
                  onChange={(event) => commit(variable, 'decimals', decimals, event.currentTarget.value)}
                  onBlur={(event) => commit(variable, 'decimals', decimals, event.currentTarget.value)}
                />
              </div>
              <div class="vars-table__cell vars-table__cell--input" role="gridcell" data-column="measure">
                <select
                  class="custom-select vars-table__select"
                  value={measure}
                  data-committed-value={measure}
                  onChange={(event) => {
                    patchLocal(variable.name, { measure: event.currentTarget.value });
                    commit(variable, 'measure', measure, event.currentTarget.value);
                  }}
                >
                  <option value="">---</option>
                  {measureOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
                <span class="vars-select-arrow">{'\u25BC'}</span>
              </div>
              <div class={`vars-table__cell vars-table__cell--weight${weightAllowed ? '' : ' vars-table__cell--readonly'}`} role="gridcell">
                <Checkbox
                  checked={currentWeight === variable.name}
                  disabled={!weightAllowed}
                  ariaLabel={`${columns.find((column) => column.key === 'weight')?.label ?? 'Weight'}: ${variable.name}`}
                  onToggle={() => {
                    setCurrentWeight((current) => current === variable.name ? null : variable.name);
                    onToggleWeight(variable.name);
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const mountVariableTableView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: ComponentChildren,
  renderView: typeof render = render,
): void => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};
