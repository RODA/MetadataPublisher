# Documentation Tree Preact Assessment

Date: 2026-06-20

## Scope

The per-variable Documentation tree is migrated as a localized Preact view
inside the existing `docTreeArea` container. Documentation Metadata editing,
metadata command routing, splitters, layout scaffolding, renderer startup, IPC,
and the main codebook/dataset tree remain vanilla TypeScript.

## Responsibilities Kept In The Controller

- `renderDocTree(root)` remains the public entry point.
- `docTree.ts` still owns XML-to-tree parsing and template merging.
- Documentation selected element/path state remains in `docTree.ts`.
- Tree path helpers and documentation tree mutation helpers remain in
  `docTree.ts`.
- Label formatting remains controller-owned through
  `formatDocTreeNodeLabel(...)`.
- Selection side effects remain controller-owned:
  - `setDocSelectedElementName(...)`
  - `setDocSelectedPath(...)`
  - `updateDocAddButtons()`
  - `renderDocMeta(...)`
  - metadata scroll reset unless a restoration is pending

## View Responsibilities

`docTreeView.tsx` owns only the rendered tree DOM:

- `.tree` root markup
- `.tree__item`, `.tree__row`, `.tree__disclosure`, `.tree__label`, and
  `.tree__label-text`
- `data-doc-path` and repeatable markers
- selected row styling
- local disclosure expand/collapse state
- click and mousedown forwarding to the controller

The view does not own backend commands, metadata mutations, renderer-global
state, or cross-panel synchronization.

## Preservation Checklist

- Preserve `docTreeArea` as the only mount container.
- Preserve `renderDocTree(root)` as the public entry point.
- Preserve selected element/path getters and setters.
- Preserve `data-doc-path` values, including the root empty path.
- Preserve CSS classes:
  - `tree`
  - `tree__item`
  - `tree__row`
  - `tree__disclosure`
  - `tree__label`
  - `tree__label-text`
  - `tree__group`
- Preserve repeatable marker behavior with `data-repeatable="true"`.
- Preserve row selection through `mousedown` so selection wins over textarea
  blur/commit rerenders.
- Preserve row click selection.
- Preserve disclosure click behavior and stop propagation.
- Preserve label formatting for content suffixes and `catgry`/`catValu`
  suffixes.
- Preserve automatic reselection when a rerender still contains the selected
  element/path.
- Preserve metadata panel rerendering through `renderDocMeta(...)`.
- Preserve metadata scroll reset behavior unless scroll restoration is pending.
- Preserve mount replacement and explicit unmount cleanup through lifecycle
  owners.

## Deferred

The main codebook/dataset tree remains vanilla. Its remaining DOM view is still
interleaved with variable metadata loading, caching, visible-row hydration,
backend mutations, and sibling-panel synchronization. It should be split at the
controller boundary before any Preact view migration.
