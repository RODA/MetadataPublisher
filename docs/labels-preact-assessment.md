# Labels Editor Preact Assessment

## Scope

The Labels editor is the next localized Preact candidate after Documentation
Metadata and Statistics. The migration boundary should remain inside the
existing `labelsArea` container. Renderer startup, IPC routing, sibling panel
coordination, and lifecycle ownership stay in the vanilla controller.

## Current Responsibilities

- Public entry points:
  - `setLabelsArea(element)`
  - `isLabelsCurrentVariable(varName)`
  - `renderLabelsArea(varName, categories, opts)`
  - `rerenderLabelsAreaContent()`
- State:
  - current variable name
  - last category payload
  - last render options for locale rerendering
  - per-render timers owned by `labelsRenderOwners`
- View behavior:
  - no-selection, loading, and error messages
  - editable category rows
  - missing-value checkbox state
  - missing-range controls
  - add/delete category row controls
  - drag reorder through Sortable
- Backend mutations:
  - `IpcInvoke.updateVariableCategories`
  - commits only through `runOwnedMutation`
- Cross-panel synchronization:
  - debounced `docPatchVariableCategories`
  - stats refresh through `loadVariableDetailsStatsOnly`
  - Documentation refresh through `docVarChanged`

## Preservation Checklist

- Preserve `labelsArea` as the only mount container.
- Preserve CSS classes:
  - `labels-area__message`
  - `ds-labels-table`
  - `ds-labels-data-row`
  - `ds-labels-table__drag`
  - `ds-labels-table__missing`
  - `ds-labels-table__value`
  - `ds-labels-table__label`
  - `ds-labels-table__actions`
  - `ds-labels-add-row`
  - `ds-labels-range-row`
  - `ds-labels-range-controls`
- Preserve accessibility:
  - custom checkbox roles and `aria-checked`
  - disabled missing-range checkbox state
  - drag/delete/add button labels and titles
- Preserve localization through `i18n.t(...)` and `rerenderLabelsAreaContent()`.
- Preserve editing semantics:
  - empty value rows are deferred and not sent to the backend
  - row value/label inputs commit on blur/change
  - missing checkboxes and range changes apply through existing debounced timers
  - add-row does not immediately apply until a value is filled
- Preserve sibling synchronization:
  - Documentation receives fast doc patches while the user edits
  - Stats refreshes after accepted backend commit
  - Documentation tree refreshes after accepted backend commit when active
- Preserve lifecycle ownership:
  - timers are cleared on owner disposal
  - Sortable is destroyed on owner disposal
  - stale async backend responses cannot commit after owner replacement
- Preserve rollback/error behavior:
  - backend rejection shows the existing error message path
  - failed backend apply does not refresh sibling panels as if accepted

## Implemented Boundary

The first safe slice mounted Preact only for no-selection, loading, and error
message states through `labelsView.tsx`.

The second slice migrated the editable Labels table to `LabelsTable`, with an
explicit payload contract. The controller continues to own:

- backend IPC calls
- debounce timers
- sibling-panel messages
- stale-owner handling

The table view owns local row/range UI state and the Sortable DOM effect for
the table body. The effect is tied to the Preact mount lifecycle, which is
itself owned by `labelsRenderOwners`.

The table view receives typed props and callbacks for row edits, missing range
edits, add/delete, and reorder. It does not introduce global framework state.
