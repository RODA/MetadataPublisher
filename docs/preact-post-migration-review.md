# Preact Post-Migration Review

Date: 2026-06-20

## Scope

This review covers every localized Preact renderer boundary and its controller:

- Documentation Metadata editor
- Statistics panel
- Labels editor
- Variable table
- Metadata leaf editor
- Documentation tree
- Main codebook tree and dataset navigation

The application shell, layout creation, splitters, toolbar ownership, renderer
startup, IPC bridge, backend commands, caches, and cross-panel coordination
remain vanilla TypeScript by design.

## Backlog Status

- Boundary and controller-ownership audit: done
- Component-local state audit: done
- Lifecycle and replacement audit: done
- Accessibility and keyboard audit: done
- Concrete correctness fixes: done
- Current architecture map: done
- Complete application verification: done
- Further shell/framework migration: deferred by design

## Findings And Resolutions

### 1. Documentation selection routed twice

Severity: medium. Status: fixed.

Documentation rows selected on primary `mousedown` so selection occurs before a
focused editor can blur and replace the tree. The following browser `click`
also selected the same row, routing metadata rendering twice. Primary pointer
clicks now use only the pre-blur path; detail-zero synthetic clicks retain the
fallback needed by automation and programmatic activation.

### 2. Column-resize listeners could outlive the view

Severity: medium. Status: fixed.

Variable-column resize installed `mousemove` and `mouseup` handlers on
`window`. Replacing the component during a drag did not remove them. The active
drag session now has an explicit cleanup registered through the Preact effect,
which is itself disposed by the existing renderer lifecycle owner.

### 3. Nested tree keys reached ancestor items

Severity: high for keyboard use. Status: fixed.

Keyboard events from a nested Documentation or codebook tree item bubbled into
ancestor tree-item handlers. Enter could select the intended node and then
immediately replace that selection with an ancestor. Handled tree keys now stop
at their owning item. The real renderer smoke selects a nested Documentation
node through Enter.

### 4. Incomplete keyboard and ARIA semantics

Severity: medium. Status: fixed for the migrated controls reviewed here.

- Documentation tree now exposes tree/treeitem/group roles, roving focus,
  selected and expanded state, and Arrow/Home/End/Enter/Space behavior.
- Dataset navigation exposes a button plus a separate child tree; Data Editor
  and Variables rows support Enter and Space.
- Main and Documentation tree items expose `aria-selected`.
- Documentation Metadata, Metadata leaf, Labels, Statistics, and variable
  weight checkboxes have accessible names and keyboard activation.
- Disabled custom checkboxes are removed from the tab order.
- Variable table exposes grid/row/columnheader/gridcell semantics.
- Variable column separators support keyboard resizing.
- Labels Add Category has an accessible name.

## Ownership Review

No Preact view imports the IPC transport, invokes backend commands, mutates
renderer stores, or coordinates sibling panels. Components receive typed data
and callbacks. Controllers retain application ownership:

| Surface | Preact owns | Controller owns |
| --- | --- | --- |
| Documentation Metadata | controls, notices, examples | mutations, rollback, stale guards, localization rerender |
| Statistics | options and result rendering | subscriptions, request ownership, persisted options |
| Labels | optimistic rows/range, Sortable view | load, drafts, commits, rollback, stale guards |
| Variable table | optimistic cells/order/selection, visible status | loading, IPC mutations, rollback, caches, sibling panels |
| Metadata leaf | content/attribute/spec controls | normalized model, mutations, rollback, toolbar and scroll |
| Documentation tree | disclosure, roving focus, selected styling | XML/tree model, selected path, metadata routing |
| Main tree | recursive rows and dataset navigation | snapshots, caches, loading, selection stores, sibling panels |

The existing lifecycle-owner registries remain the sole replacement/unmount
authority. Preact effects own only resources created by their component, such
as Sortable instances, scroll listeners, animation frames, and active resize
listeners.

## Component-Local State Review

The remaining local state is intentional rather than a second application
state system:

- Documentation tree: disclosure, focused path, and immediate selected styling.
- Labels: optimistic row/range edits before controller commit.
- Variable table: optimistic row values/order, widths, selected/weight visuals,
  and visible-row metadata status.
- Other views are controlled projections of controller data.

Labels and variable-table controllers replace their keyed view owner when a new
application payload is mounted, so local optimistic state cannot leak into a
replacement dataset or selection.

## Current Architecture Map

```text
Electron host/backend
        |
typed sandbox bridge and renderer transport
        |
vanilla renderer controllers and focused state modules
        |-- lifecycle owners and stale-work guards
        |-- backend commands, rollback, caches, cross-panel routing
        |-- layout, splitters, toolbar, startup
        |
typed props and callbacks
        |
localized Preact views
        |-- metadata editors
        |-- statistics and labels
        |-- variable table
        |-- documentation and main trees
```

Preact is a renderer implementation detail. It is not the owner of application
state, backend work, Electron boundaries, or global lifecycle.

## Residual Backlog

- Keyboard reordering for Sortable-backed Labels and Variables is implemented
  through the same controller persistence and rollback contracts as pointer
  drag.
- Automated assistive-technology coverage enables Electron accessibility
  support and inspects the full Chromium accessibility tree. Human evaluation
  of synthesized announcements remains necessary and is documented in
  `docs/assistive-technology-test.md`.
- Layout, splitters, toolbar ownership, renderer startup, and IPC bridge should
  remain vanilla unless a specific product change demonstrates a better
  framework boundary.
- No further Preact migration is recommended from this review.

## Verification

Passed:

- `npm test` (170 tests)
- `npm run architecture:report`
- `npm run i18n:check`
- `git diff --check`
- `npm run smoke:renderer-hardening`
- `npm run smoke:sav-renderer`
- `./node_modules/.bin/electron scripts/smoke-auxiliary-windows.js`

Mutation, export, and persistence contracts did not change, so the roundtrip
codebook smoke was not required.
