# Variable Table Preact Assessment

## Scope

The variable table is migrated as a localized Preact view inside the existing
`variableArea` container. The dataset tree, Documentation tree, renderer
startup, IPC bridge, and application shell remain vanilla TypeScript.

## Responsibilities Kept In The Controller

- `mountAriaTree(...)` owns the dataset/tree lifecycle.
- `ariaTreeOwners` owns replacement and stale async cancellation.
- Variable metadata normalization and renderer caches remain in `ariaTree.ts`.
- Backend commands remain in `ariaTree.ts`:
  - `IpcInvoke.updateVariableMeta`
  - `IpcInvoke.variableMetadata`
  - `IpcInvoke.variableMetaBatch`
  - `IpcInvoke.variableOrderSet`
- Sibling-panel coordination remains in `ariaTree.ts`:
  - Documentation fast patches while editing
  - Documentation refresh after selection
  - Stats refresh after selection or weight changes
- Progressive visible-row hydration remains controller-owned.

## View Responsibilities

`variableTableView.tsx` owns only the table DOM:

- header cells and resize handles
- editable variable rows
- row selection visual state
- type/measure selects
- width/decimal input filtering
- weight checkbox rendering
- Sortable table-body effect
- scroll event forwarding to the controller

## Preservation Checklist

- Preserve `variableArea` as the only mount container.
- Preserve CSS classes:
  - `variables-table-area`
  - `vars-table`
  - `vars-table__header`
  - `vars-table__body`
  - `vars-table__row`
  - `vars-table__cell`
  - `vars-table__input`
  - `vars-table__select`
  - `vars-table__cell--weight`
  - `vars-table__cell--rownum`
- Preserve data attributes:
  - `data-var-name`
  - `data-possible-weight-hydrated`
  - `data-column`
  - `data-committed-value`
- Preserve editing semantics:
  - text/number fields remain effectively uncontrolled while the user types
  - commits happen on blur/change
  - failed backend updates rerender from committed data
  - numeric fields keep digit-only input behavior
  - string variables keep decimals read-only
- Preserve selection semantics:
  - row click/keyboard selection updates renderer selection state
  - disabled weight checkbox clicks still allow normal row selection
  - selected row styling updates immediately
- Preserve async safety:
  - backend mutations use `runOwnedMutation`
  - metadata refreshes use `runOwnedTask`
  - visible-row hydration is discarded after owner replacement
- Preserve Sortable cleanup through the Preact effect lifecycle, which is tied
  to `ariaTreeOwners`.

## Deferred

The outer dataset tree remains vanilla. Migrating it would have much lower
payoff and would broaden this slice beyond the requested table boundary.
