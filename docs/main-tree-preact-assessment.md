# Main Tree Preact Migration Assessment

Date: 2026-06-20

## Scope And Decision

This assessment covers the optional Preact migration of the main codebook and
dataset navigation rendered by:

```text
src/library/renderer/tree/ariaTree.ts
```

The preceding dataset/variable controller extraction is complete. A localized
main-tree view migration is now viable, but it should be implemented in two
view-only slices rather than by moving `mountAriaTree(...)` wholesale into a
component.

Recommendation: proceed with the codebook ARIA tree view first. Migrate the
dataset indicator and its child rows only after the variable-loading controller
reports expansion and loading changes through typed callbacks instead of
writing `varsItem` and `varsHost` directly.

This remains optional modernization. It is not required to close a correctness
defect in the current renderer.

## Current Backlog Status

- Documentation Metadata editor: done
- Statistics panel: done
- Labels editor: done
- Variable table: done
- Metadata leaf editor: done
- Documentation tree: done
- Remaining renderer review: done
- `ariaTree.ts` controller extraction assessment: done
- `ariaTree.ts` helper, table-controller, and loading-controller extraction:
  done
- Main codebook/dataset tree Preact assessment: done
- Main codebook ARIA tree view migration: done
- Loading-controller view callback adaptation: done
- Dataset indicator and child-row view migration: done
- Full migration verification: done
- Layout, splitters, toolbar, renderer startup, and IPC bridge migration:
  deferred by design

## Responsibility Map

### Public and lifecycle ownership

`mountAriaTree(container, data, onSelect, initialSelectedId, opts)` remains the
public entry point. It owns the keyed lifecycle owner, replacement disposal,
mount timers, animation frames, the per-container `treeUiState` snapshot, and
the variable-table child owner.

These responsibilities should remain in `ariaTree.ts`. The Preact view must be
mounted and unmounted through the existing owner rather than introducing a
second lifecycle or global state system.

### Controller and domain state

`ariaTree.ts` currently owns:

- expanded codebook node IDs;
- focused and selected codebook node IDs;
- dataset indicator and Variables expansion state;
- dataset/editor/variable selection state;
- cached variable names and metadata;
- snapshot persistence and restoration;
- cross-selection clearing between the codebook and dataset branches;
- routing to the data editor, dataset view, Documentation Metadata, and
  documentation toolbar state;
- bottom-panel button enablement.

`datasetVariablesController.ts` owns variable metadata loading, prefetch
coordination, stale-response cancellation, table mounting, edits, rollback,
reorder, visible-row hydration, stats synchronization, and cache updates.

None of those responsibilities belongs in the Preact component.

### View rendering

The codebook view portion is now limited to:

- recursive `.tree`/`.tree__item`/`.tree__group` rendering;
- disclosure and repeatable markers;
- `aria-expanded`, selected classes, and roving `tabIndex`;
- mouse selection and disclosure events;
- Arrow Up/Down/Left/Right, Home, End, Enter, and Space handling;
- restoring DOM focus after a view update.

The dataset navigation view portion is limited to:

- the dataset indicator, icon, label, and disclosure;
- Data Editor and Variables rows;
- dataset/variable selected styling and expanded visibility;
- localized labels and the bottom spacer.

## Smallest Viable Boundary

Add `src/library/renderer/tree/mainTreeView.tsx` with two independently
mountable views. The first implementation slice should mount only the codebook
tree into a dedicated host created inside the existing container. The dataset
DOM remains vanilla in that slice, preserving its current ordering and
controller integration.

Suggested codebook contract:

```ts
type MainCodebookTreeViewProps = {
  root: TreeNode;
  expandedIds: ReadonlySet<string>;
  focusedId: string | null;
  selectedId: string | null;
  onToggle(id: string): void;
  onFocusChange(id: string): void;
  onSelect(node: TreeNode, toggleIfParent: boolean): void;
};
```

The view may derive visible nodes and parent IDs from props because those are
pure projections. It must report state changes through callbacks. It must not
call IPC, mutate renderer stores, render sibling panels, or persist snapshots.

Before the dataset navigation joins the Preact root, change
`createVariableLoadingController(...)` so expansion rendering is expressed as
an `onExpansionChange(expanded)` callback. Remove its direct writes to
`varsItem.setAttribute(...)`, `varsHost.style.display`, and
`varsHost.innerHTML`. The controller should continue to own loading and stale
async checks; the parent controller should update view props after accepted
state changes.

Suggested dataset contract:

```ts
type DatasetNavigationViewProps = {
  visible: boolean;
  childrenExpanded: boolean;
  variablesExpanded: boolean;
  selectionKind: 'editor' | 'variable' | null;
  text: { dataset: string; dataEditor: string; variables: string };
  onOpenDataset(): void;
  onToggleChildren(): void;
  onSelectEditor(): void;
  onSelectVariables(): void;
};
```

`mountAriaTree(...)` should remain the composition controller and public API
through both slices.

## Lifecycle And Stale Work Contract

- Begin the existing `aria-tree:<n>` owner before mounting the view.
- Register `render(null, host)` with that owner for Preact unmount.
- Continue disposing `aria-tree:<n>:variable-table` from the parent owner.
- Keep variable-loading async work bound to `owner.signal`.
- Check the owner before applying async expansion/loading results and before
  requesting a Preact rerender.
- Keep owned timeout and animation-frame cleanup in `mountAriaTree(...)`.
- Do not let component effects start IPC, prefetch, mutation, or sibling-panel
  work.

## Behavior-Preservation Checklist

### Public state and replacement

- [x] Preserve the `mountAriaTree(...)` signature and all call sites.
- [x] Preserve the exported `treeUiState` shape and
  `adjustExpandedAfterDeletion(...)` behavior.
- [x] Replacement unmounts the previous Preact root exactly once.
- [x] Replacement cancels owned timers, frames, and stale variable loads.
- [x] Expanded, focused, selected, dataset, variable-cache, and bottom-tab
  state restore from the existing snapshot.

### Codebook ARIA tree

- [x] Preserve `.tree`, `.tree__item`, `.tree__row`, `.tree__group`,
  `.tree__disclosure`, `.tree__label`, and `.tree__label-text`.
- [x] Preserve `tree-<node.id>` IDs, `role="tree"`, `role="treeitem"`,
  `role="group"`, and `aria-expanded` placement.
- [x] Preserve `data-repeatable="true"` on repeatable labels.
- [x] Disclosure clicks toggle without selecting or routing metadata.
- [x] Label clicks select and route the unchanged `id` and `pathIdx`.
- [x] Enter and Space select, route, and toggle nodes with children.
- [x] Arrow Up/Down traverse only visible nodes.
- [x] Arrow Right opens a closed node or moves to its first child.
- [x] Arrow Left closes an open node or moves to its parent.
- [x] Home and End move focus to the first and last visible nodes.
- [x] Roving `tabIndex` and post-rerender focus restoration remain unchanged.
- [x] The initial render does not force a focus ring.

### Dataset navigation

- [x] Preserve `.tree-indicator`, `.tree-indicator__icon`,
  `.tree-indicator__label`, `.tree-ds-children`, `.tree-ds-vars`, and
  `.tree-bottom-spacer` structure and ordering.
- [x] Preserve the database icon path, empty alt text, and `aria-hidden`.
- [x] Preserve indicator click, Enter, and Space behavior.
- [x] Preserve disclosure click and Arrow Left/Right expansion behavior.
- [x] Preserve Data Editor selection and cross-clearing of codebook selection.
- [x] Preserve Variables selection, last-variable restoration, expansion, and
  cross-clearing of codebook selection.
- [x] Preserve bottom Stats/Documentation button enablement and documentation
  refresh after Variables selection.
- [x] Preserve the dataset-missing branch without an indicator or child rows.

### Loading, localization, and sibling panels

- [x] Preserve cached and prefetched variable metadata paths.
- [x] Preserve the loading cover, direct-load fallback, failure message, and
  prefetch cleanup barrier.
- [x] Preserve variable table mounting and selection-row synchronization.
- [x] Preserve `data-i18n` attributes and translated Dataset, Data Editor, and
  Variables labels on locale rerender.
- [x] Preserve `showDatasetView`, `showDataEditorView`, `renderDocMeta`, stats,
  toolbar, and cache/store coordination outside Preact.

## Regression Coverage Required

Before completing the migration, add focused view/controller coverage for:

- Preact mount replacement and explicit owner disposal;
- recursive rendering, classes, IDs, ARIA attributes, and repeatable markers;
- disclosure versus selection callback semantics;
- all keyboard navigation and roving-focus cases;
- snapshot restoration across `mountAriaTree(...)` replacement;
- dataset indicator and Data Editor/Variables selection;
- locale rerendering without lost selection or focus;
- variable-load completion after replacement being ignored;
- variable-load failure and retry behavior.

Extend the renderer hardening smoke with a main-tree Preact marker and one real
codebook keyboard/selection path. Existing renderer-hardening and SAV smoke
coverage must continue to exercise dataset expansion, Variables selection,
metadata editing, rollback, and dataset replacement.

## Implementation Slices

### Slice 1: Codebook tree view

Status: done.

- Add the lifecycle-aware `mainTreeView.tsx` mount adapter.
- Render only the codebook tree through Preact.
- Keep state, persistence, callbacks, timers, and dataset navigation in
  `ariaTree.ts`.
- Add view unit tests and a replacement/unmount test.

### Slice 2: Loading-controller view contract

Status: done.

- Replace the loading controller's `varsItem`/`varsHost` writes with typed
  expansion and accepted-load callbacks.
- Preserve its async ownership and all loading behavior.
- Add stale completion and expansion-callback tests.

### Slice 3: Dataset navigation view

Status: done.

- Render the indicator, Data Editor row, Variables row, and spacer through
  Preact.
- Keep controller commands and sibling-panel coordination in `ariaTree.ts`.
- Add locale, selection, expansion, and failure-path coverage.

### Slice 4: Full verification

Status: done.

Run the complete application verification suite required by the renderer
migration plan, including both Electron renderer smokes and the auxiliary
window smoke. The roundtrip codebook smoke is not required unless mutation,
export, or persistence behavior changes.

Verification completed:

- `npm test` (165 tests)
- `npm run architecture:report`
- `npm run i18n:check`
- `git diff --check`
- `npm run smoke:renderer-hardening`
- `npm run smoke:sav-renderer`
- `./node_modules/.bin/electron scripts/smoke-auxiliary-windows.js`

The roundtrip codebook smoke was not run because the migration did not change
mutation, export, or persistence behavior.

## Deferred

- Moving tree state into hooks or framework-global state.
- Moving variable loading, mutations, IPC, caches, or sibling-panel routing
  into Preact.
- Migrating layout, splitters, toolbar ownership, renderer startup, or the IPC
  bridge.
- Changing existing focus, accessibility, styling, or interaction semantics
  unless a separate demonstrated bug is approved.

## Unplanned But Done

- Dataset-state rerenders initially reused the codebook focus-restoration path
  and could steal focus from the Documentation Metadata editor during locale
  refresh. Codebook focus restoration is now requested only by codebook
  keyboard/mouse navigation; dataset loading and selection rerenders do not
  move focus. The real renderer locale/focus smoke covers the regression.
