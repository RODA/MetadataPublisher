# Remaining Renderer Preact Review

Date: 2026-06-20

## Scope

This review covers renderer surfaces that still use vanilla DOM rendering after
the localized Preact migrations for:

- Documentation Metadata editor
- Statistics panel
- Labels editor
- Variable table
- Metadata leaf editor

The goal is to decide what still needs Preact, what should stay vanilla, and
what must be split before any further framework boundary is useful. This is not
a full renderer rewrite plan.

## Current Backlog Status

- Documentation Metadata editor: done
- Statistics panel: done
- Labels editor: done
- Variable table: done
- Metadata leaf editor: done
- Remaining renderer surface review: done
- Documentation tree Preact migration: done
- `ariaTree.ts` controller extraction assessment: done
- `ariaTree.ts` controller extraction: done
- Main codebook/dataset tree Preact assessment: done
- Main codebook ARIA tree view migration: done
- Loading-controller view callback adaptation: done
- Dataset indicator and child-row view migration: done
- Full main-tree migration verification: not started
- Layout, splitters, toolbar, renderer startup, IPC bridge: deferred by design

## Remaining Vanilla Surfaces

### 1. Documentation tree

File:

```text
src/library/renderer/docTree.ts
```

Responsibilities:

- Builds the per-variable documentation tree from variable XML.
- Keeps documentation tree selection state.
- Formats row labels from element names, content, and category values.
- Renders the documentation tree into `docTreeArea`.
- Handles selection, disclosure toggles, scroll reset, add-button refresh, and
  `renderDocMeta(...)` routing.

Assessment:

This was the strongest next migration candidate and is now migrated. The
surface had a clear container, a clear render model, simple event callbacks, and
no direct backend IPC. Its non-view code remains pure tree/domain logic outside
the component. The Preact boundary is limited to the `renderDocTree` view layer
while parsing, tree mutation helpers, selection getters, and metadata routing
remain in the controller.

Recommended boundary:

- Keep `buildDocTreeFromVarXml`, `mergeWithTemplate`, path helpers, repeatable
  checks, and selected-path state in `docTree.ts`.
- Add `docTreeView.tsx` for tree rows, disclosure state, selected styling,
  `data-doc-path`, and click/mousedown handling.
- Keep `renderDocMeta(...)`, `updateDocAddButtons()`, and scroll reset as
  controller callbacks.
- Preserve the existing `docTreeArea` container, `.tree`, `.tree__item`,
  `.tree__row`, `.tree__disclosure`, `.tree__label`,
  `.tree__label-text`, `data-doc-path`, and `data-repeatable`.

Coverage needed:

- Mount replacement and unmount cleanup.
- Preserve selected path across rerender.
- Preserve disclosure toggle behavior.
- Preserve label formatting for text values and `catgry`/`catValu`.
- Smoke coverage for selecting a documentation node and editing through the
  existing metadata editor.

Recommendation:

Done.

### 2. Main codebook and dataset tree

File:

```text
src/library/renderer/tree/ariaTree.ts
```

Responsibilities:

- Renders the main DDI codebook tree.
- Owns expansion, focus, selected ID, and roving tabindex.
- Builds the dataset indicator, data editor entry, variables entry, and
  variable expansion behavior.
- Owns variable metadata normalization, caching, prefetch, visible-row
  hydration, refresh handler registration, backend mutations, reorder rollback,
  selection synchronization, and sibling-panel updates.
- Mounts the already-migrated Preact variable table.

Assessment:

This file still mixes a real view with substantial controller behavior. The
dedicated `ariaTree.ts` assessment confirms that controller extraction is useful
if this area will keep changing, but a direct Preact migration of the full file
would be too broad and would likely recreate the same ownership risks inside a
component. The variable table boundary already removed the highest-value table
DOM. The remaining tree view is worth migrating only after the dataset/variable
controller logic is split from the tree row renderer.

Recommended preparatory split:

- Extract a `variableTableController` or `datasetVariablesController` that owns
  metadata normalization, cache updates, refresh handler registration, visible
  hydration, mutations, reorder, and sibling-panel synchronization.
- Leave `mountAriaTree(...)` as the public entry point during the split.
- After that, consider a `mainTreeView.tsx` boundary for only:
  - root tree rows
  - disclosure toggles
  - selected/focused styling
  - dataset indicator and dataset child rows
  - keyboard navigation

Coverage needed before migration:

- Dataset indicator expand/collapse and dataset/data-editor selection.
- Variable entry selection and expansion.
- Main tree keyboard navigation and roving focus.
- Replacement/unmount cancellation for background variable loading.
- Existing smoke paths for variable table selection and metadata edit must keep
  passing.

Recommendation:

Do controller extraction first if this area becomes the next implementation
target. Defer Preact migration until after that split.

### 3. Metadata panel shell and toolbar controls

File:

```text
src/library/renderer/tree/init.ts
```

Responsibilities still in vanilla DOM:

- Resolves the selected normalized metadata node.
- Creates the metadata leaf shell panes and splitters.
- Creates delete and move toolbar buttons.
- Routes add/delete/move/content/attribute commands to the backend.
- Handles rollback, busy state, scroll restoration, and out-of-sync reporting.
- Mounts the already-migrated metadata leaf Preact controls.

Assessment:

The selected leaf controls are already migrated. The remaining vanilla DOM in
this file is mostly shell/container and command-control logic. Moving the shell
or toolbar buttons into Preact would not remove much risk unless the command
routing is also moved, and moving command routing into Preact is explicitly not
the desired architecture.

Recommendation:

Keep vanilla for now. Revisit only if the toolbar grows into a larger reusable
control surface.

### 4. Documentation layout

File:

```text
src/library/renderer/docLayout.ts
```

Responsibilities:

- Creates the documentation layout containers.
- Keeps the stable IDs `docTreeArea`, `docMetaTop`, `docMetaDesc`, and
  `docMetaBottomRight`.
- Initializes the documentation splitter.
- Applies font scale.

Assessment:

This is shell scaffolding with stable IDs used by other panels and smokes. It is
small and has low rendering complexity. Migrating it to Preact would mainly add
another framework root without reducing domain/controller complexity.

Recommendation:

Keep vanilla.

### 5. Splitters

File:

```text
src/library/renderer/splitters.ts
```

Responsibilities:

- Main, dataset, documentation, and metadata leaf splitter behavior.
- Pointer and keyboard resize handling.
- Persistence through typed IPC/send routes.
- Resize listeners and mutation observers owned by lifecycle owners.

Assessment:

This is imperative browser behavior rather than application view rendering.
The current lifecycle ownership model fits it better than Preact effects would,
and migrating it would risk weakening the explicit teardown model.

Recommendation:

Keep vanilla.

### 6. Toolbar state

File:

```text
src/library/renderer/tree/toolbar.ts
```

Responsibilities:

- Enables/disables add/delete/move controls based on dataset selection,
  documentation selection, repeatability, and sibling order.

Assessment:

This is a small state projection over existing DOM buttons owned by the shell.
It is not currently a useful Preact target.

Recommendation:

Keep vanilla unless the toolbar itself is redesigned.

## Priority Recommendation

1. Migrate the codebook ARIA tree through the assessed `mainTreeView.tsx`
   boundary if optional modernization remains in scope.
2. Adapt the variable-loading controller to typed view callbacks before
   migrating the dataset indicator and child rows.
3. Do not migrate splitters, layout scaffolding, toolbar state, renderer
   startup, IPC, or shell wiring as part of the Preact pilot.

## Behavior-Preservation Checklist For The Next Slice

For a documentation tree migration, preserve:

- `renderDocTree(root)` as the public entry point.
- The `docTreeArea` mount container.
- Existing selected element/path getters and setters.
- Existing `data-doc-path` values.
- Existing tree classes and selected styling.
- Existing repeatable marker behavior.
- Existing selection behavior on `mousedown` and `click`.
- Existing disclosure toggle behavior.
- Existing label formatting, including text suffixes and `catgry` value
  suffixes.
- Existing scroll reset behavior unless a metadata scroll restoration is
  pending.
- Existing calls to `renderDocMeta(...)` and `updateDocAddButtons()`.
- Existing smoke behavior for documentation metadata edits, rollback,
  selection races, and stale-work cancellation.

## Deferred

The main codebook/dataset tree is now assessed in
`docs/main-tree-preact-assessment.md`. Its controller split is complete, but it
should still migrate in separate codebook-tree and dataset-navigation slices.
Layout and application-shell surfaces remain deferred.
