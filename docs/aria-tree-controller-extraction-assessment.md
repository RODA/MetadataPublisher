# ariaTree Controller Extraction Assessment

Date: 2026-06-20

## Scope

This assessment covers whether `src/library/renderer/tree/ariaTree.ts` should
be split before any further Preact migration. The previous localized Preact
work has already migrated the variable table and documentation tree. This pass
does not implement extraction; it decides whether extraction is still useful and
defines the smallest safe boundary.

## Current Backlog Status

- Documentation Metadata editor: done
- Statistics panel: done
- Labels editor: done
- Variable table: done
- Metadata leaf editor: done
- Documentation tree: done
- Remaining renderer surface review: done
- `ariaTree.ts` controller extraction assessment: done
- `ariaTree.ts` controller extraction: done
  - Slice 1 pure helper extraction: done
  - Slice 2 table controller extraction: done
  - Slice 3 variable loading and expansion extraction: done
- Main codebook/dataset tree Preact migration: deferred until after controller
  extraction
- Layout, splitters, toolbar, renderer startup, IPC bridge: deferred by design

## Finding

`ariaTree.ts` still needs controller extraction if we plan to touch it again,
but it does not need an immediate Preact migration.

The file is still large because it combines three different concerns:

1. Main DDI tree rendering and keyboard navigation.
2. Dataset navigation rendering for the dataset indicator, Data Editor, and
   Variables entry.
3. Variable/dataset controller behavior for metadata loading, table mounting,
   mutation routing, visible-row hydration, cache updates, and cross-panel
   synchronization.

The variable table view is already Preact. What remains inside `ariaTree.ts` is
mostly the controller that feeds that view plus the still-vanilla navigation
tree. Moving the whole file into Preact would hide this controller behavior
inside component effects and would weaken the explicit lifecycle ownership model
that the migration has been preserving.

## Responsibilities That Should Be Extracted

Extract a dataset/variable controller module first. A good target name is:

```text
src/library/renderer/tree/datasetVariablesController.ts
```

That module should own:

- variable metadata normalization;
- variable column definitions and persisted column widths;
- variable metadata/name cache updates;
- `setRefreshVariableListHandler(...)` registration and cleanup;
- background and cover-backed variable list loading;
- prefetch promise handling and stale-response rejection;
- variable metadata patching through `IpcInvoke.updateVariableMeta`;
- variable list refresh through `IpcInvoke.variableMetadata`;
- visible-row hydration through `IpcInvoke.variableMetaBatch`;
- variable reorder persistence through `IpcInvoke.variableOrderSet`;
- weight-variable selection and stats refresh;
- documentation fast patches while editing variable fields;
- documentation refresh after variable selection;
- labels/stats/doc sibling-panel synchronization triggered by variable
  selection and accepted metadata changes;
- table mounting through `mountVariableTableView(...)`.

The public surface should be a small controller factory rather than a new global
store. It should receive the existing lifecycle owner and callbacks from
`mountAriaTree(...)`, and return explicit operations such as:

```text
mountTable(variables)
loadVariables(withCover)
setVariablesExpanded(nextState, options)
selectVariable(name)
snapshot()
dispose()
```

Exact names can follow the implementation, but the boundary should make async
ownership and renderer state updates explicit.

## Responsibilities That Should Stay In `ariaTree.ts`

`mountAriaTree(...)` should remain the public entry point for now. It should
continue to own:

- `treeUiState` snapshot persistence for the whole left tree;
- main DDI tree expanded IDs, selected ID, focused ID, and roving tabindex;
- `adjustExpandedAfterDeletion(...)`;
- `onSelect(id, path)` callback routing for the main metadata tree;
- dataset indicator layout and high-level dataset/data-editor/variables
  navigation;
- bridge callbacks passed into the extracted variable controller.

The main tree row renderer can remain vanilla until the extraction is complete.
After extraction, a later `mainTreeView.tsx` would be a straightforward view
boundary for rows, disclosure toggles, selected/focused styling, and keyboard
navigation.

## Why Extraction Is Worth Doing

Extraction is still justified, but as maintainability work rather than a
correctness emergency:

- `ariaTree.ts` has grown into the last high-density renderer file after the
  localized Preact migrations.
- It owns stale async work, retries, cache mutation, table mounting, and
  cross-panel synchronization in the same lexical scope as DOM row rendering.
- The recent variable-table metadata failure marker fix showed that controller
  state and Preact-owned view state still meet in this file. The fix is now
  safe, but it is a signal that the boundary deserves a clearer contract.
- Splitting the controller would reduce the risk of future table or dataset
  changes without forcing a framework rewrite of the main tree.

## Why Immediate Preact Migration Is Not Recommended

Do not migrate the full main codebook/dataset tree to Preact yet:

- The main risk is not row markup; it is async/controller ownership.
- A Preact component for the full file would need effects for variable loading,
  prefetch, retries, timers, sibling-panel patches, and mutation rollback.
- That would repeat the same risk pattern the pilot was meant to avoid:
  framework code becoming the owner of backend and cross-panel coordination.
- The remaining vanilla tree DOM is simple compared with the variable table and
  documentation tree views that have already been migrated.

## Proposed Extraction Slices

### Slice 1: Extract Pure Helpers

Move without behavior change:

- variable metadata normalization;
- column definitions and width persistence helpers;
- option builders for type and measure selects.

Status:

- Done in `src/library/renderer/tree/datasetVariablesController.ts`.
- Covered by `tests/dataset-variable-controller.test.js`.

Coverage:

- add focused unit coverage for normalization if not already covered elsewhere;
- run `npm test` and `git diff --check`.

### Slice 2: Extract Table Controller

Move controller-owned table operations behind a factory:

- `refreshVariableList`;
- `patchDocField`;
- `applyVarPatch`;
- `patchVariable`;
- `toggleWeight`;
- `reorderVariables`;
- `updateCachedVariable`;
- `mountVariableTableView(...)` call.

Status:

- Done in `src/library/renderer/tree/datasetVariablesController.ts` via
  `createVariableTableController(...)`.
- `ariaTree.ts` keeps the public mount point and dataset navigation state, and
  passes explicit callbacks for sibling-panel coordination.
- `tests/renderer-lifecycle-owners.test.js` now asserts both sides of the
  lifecycle boundary: `ariaTree.ts` delegates owner creation and the extracted
  controller begins the variable-table owner.

Coverage:

- lifecycle replacement/unmount assertions;
- renderer hardening smoke for variable table mount, edit rollback, reorder
  rollback if practical, and IPC failure state.

### Slice 3: Extract Variable Loading And Expansion

Move:

- `loadVariables`;
- `ensureVarsLoaded`;
- `setVarsExpanded`;
- background prefetch kickoff;
- `getRendererVariablePrefetchPromise()` barrier handling.

Status:

- Done in `src/library/renderer/tree/datasetVariablesController.ts` via
  `createVariableLoadingController(...)`.
- Preserves cover-backed loading, cached metadata hydration, direct
  variable-name fallback loading, stale owner checks, prefetch promise cleanup,
  variables expansion state, scroll probe triggering, and the background load
  idle check.

Coverage:

- dataset replacement race smoke;
- stale async cancellation assertions;
- SAV renderer smoke.

### Slice 4: Optional Main Tree View Migration

Only after slices 1-3, decide whether a `mainTreeView.tsx` is worth adding.
That later view should own only:

- main tree rows;
- disclosure toggles;
- selected/focused visual state;
- roving keyboard navigation;
- dataset indicator and child rows as view props/callbacks.

## Behavior-Preservation Checklist For Extraction

- Preserve `mountAriaTree(...)` signature.
- Preserve `treeUiState` shape and restore behavior.
- Preserve main tree `.tree`, `.tree__item`, `.tree__row`,
  `.tree__disclosure`, `.tree__label`, `.tree__label-text`, and
  `data-repeatable` classes/attributes.
- Preserve dataset indicator classes and behavior:
  - `.tree-indicator`
  - `.tree-indicator__icon`
  - `.tree-indicator__label`
  - `.tree-ds-children`
  - `.tree-ds-vars`
- Preserve dataset indicator click/keyboard behavior.
- Preserve Data Editor selection behavior.
- Preserve Variables selection/expansion behavior.
- Preserve variable list loading cover behavior.
- Preserve variable prefetch stale-response checks.
- Preserve variable metadata normalization semantics.
- Preserve variable table mount container and props.
- Preserve visible-row hydration, retries, and metadata failure markers.
- Preserve metadata edit rollback behavior.
- Preserve variable reorder rollback behavior.
- Preserve weight-variable selection and stats refresh.
- Preserve documentation fast patches and documentation refresh on selection.
- Preserve bottom segmented button enabling.
- Preserve `setRefreshVariableListHandler(...)` cleanup.

## Recommendation

Do controller extraction next only if we intend to keep modifying the main
dataset/tree area. The extraction is valuable, but it is not a prerequisite for
the localized Preact pilot to be considered integrated in the necessary
high-risk editor/table/tree surfaces.

The next implementation slice, if approved, should be Slice 1 plus the smallest
part of Slice 2: extract pure normalization/column helpers and the table
controller factory without changing DOM structure or adding a main-tree Preact
component.
