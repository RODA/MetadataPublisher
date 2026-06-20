# Architecture Reassessment After Refactor

Date: 2026-06-17

> Historical closeout: this document records the state before the localized
> Preact migration. See `docs/fourth-architecture_assessment.md` and
> `docs/preact-post-migration-review.md` for the current architecture and final
> framework recommendation.

## Summary

The architecture refactor has reached the intended desktop-maintainability
target. The codebase is not a web portal, and it should not be described as one,
but the major Electron/domain boundaries are now explicit enough that a future
portal would add adapters instead of first extracting core behavior from
Electron-bound files.

This reassessment supersedes the earlier critique that described the repository
as having no automated tests, a flat metadata directory, and mutation behavior
that could not be exercised without R.

## What Is Now Addressed

### 1. Automated tests exist for high-risk pure paths

The project now uses Node's built-in test runner for the paths that most needed
coverage before considering a larger test-framework migration:

- `tests/codebook-command-mutations.test.js`
- `tests/fragment-export.test.js`
- `tests/renderer-store.test.js`

These tests cover pure codebook command mutations, variable metadata/category
patches, DDI precision metadata preservation, variable fragment access,
`dataDscr` XML writing, indexed/foreign dataDscr export rows, renderer store
subscriptions, variable cache lifecycle, prefetch lifecycle, and selected weight
variable state.

Vitest would still be useful, but the critical problem is no longer "zero
automated tests."

### 2. Mutation logic is testable without R

The mutation surface now lives under:

```text
src/modules/metadata/mutations/
```

The facade is:

```text
src/modules/metadata/mutations/codebookMutations.ts
```

Focused modules handle command mutation, variable metadata/category patching,
signal derivation, XML helpers, and XML tree utilities. The tests call the built
JavaScript directly and do not require a live R process.

### 3. Metadata is no longer a flat directory

The metadata module is now organized by responsibility:

```text
src/modules/metadata/
  actions/
  core/
  fragments/
  io/
  mutations/
  runtime/
  codebook.ts
  codebookActions.ts
  codebook.constants.ts
  codebook.types.ts
  dditree.ts
  dditree.types.ts
```

The root keeps public entry points, shared types, constants, and DDI tree
helpers. The subdirectories hold action factories, state/index helpers,
fragment/shadow XML handling, load/save/export/session I/O, pure mutations, and
R runtime helpers.

### 4. Renderer global state has a clearer owner

The following renderer application state now lives in:

```text
src/library/renderer/rendererStore.ts
```

- dataset missing and dataset selection state
- last selected dataset variable
- variable metadata/name caches
- variable prefetch promise and loading flag
- selected weight variable
- font scale
- enter-commit listener state
- temporary commit suppression

The legacy `renderState` remains in:

```text
src/library/renderer/state.ts
```

It now primarily holds DOM handles, rendered-panel cache, doc tree UI context,
splitter/session state, scroll restoration, stats options, and other view-local
state. Removing `renderState` entirely is not a useful goal by itself.

### 5. Electron and transport boundaries are explicit

Electron-specific behavior is grouped under:

```text
src/host/electron/
src/transport/electron/
```

Renderer modules call:

```text
src/transport/appClient.ts
```

Route names and typed route contracts live in:

```text
src/transport/ipcRoutes.ts
src/transport/ipcContracts.ts
```

The architecture boundary report confirms there are no Electron imports outside
approved host, transport, preload, and shell paths.

### 6. Runtime diagnostics use scoped structured logging

Application diagnostics now route through:

```text
src/library/logger.ts
```

Log records are JSON lines with `time`, `level`, `scope`, `message`, and
optional `details`. Warnings and errors remain visible by default. Info and
debug logs are quiet unless enabled with environment variables, for example:

```bash
MP_LOG_SCOPES=metadata:timing,renderer:labels npm start
MP_LOG_LEVEL=debug npm start
```

Useful scopes include `backend:r`, `host:ipc:*`, `host:dropped-file`,
`metadata:*`, `renderer:codebook`, `renderer:drop`, `renderer:labels`,
`renderer:picker`, and `renderer:tree`.

## What Remains By Design

### Renderer files are still large

`src/library/renderer/tree/ariaTree.ts`, `docMeta.ts`, and `stats.ts` are still
large files. That is acceptable for this pass. They should be split later around
clear DOM/view responsibilities, not just to reduce line count.

### Vitest is still an optional future improvement

The current `node --test` suite is enough to close the reassessment criticism
about no coverage for pure mutation and fragment/export logic. A Vitest
migration would still improve watch mode, fixtures, assertions, and CI
ergonomics, but it is a new quality phase rather than a blocker for this
refactor.

### The component-framework recommendation is addressed

The underlying recommendation was to establish explicit renderer ownership and
lifecycle boundaries. That is now implemented without a framework: panels own
their render state, long-lived subscriptions are replaceable, rerenders dispose
timers, observers, Sortable instances, and event handlers, and stale async work
is rejected by lifecycle owners.

Svelte, Solid, React, or Preact may still be considered as a separate product
rewrite, but framework adoption is no longer an open reassessment item or a
correctness prerequisite.

### Web portal readiness is architectural, not an implementation

The app is still an Electron desktop app. A browser/web portal would still need
storage, runtime, backend, and host adapters. The important change is that core
metadata behavior no longer depends on Electron-specific files.

## Verification Commands

The closeout verification set is:

```bash
npm test
git diff --check
npm run architecture:report
npm run i18n:check
npm run smoke:load-test
```

When mutation, export, save, shadow XML, backend write, or other codebook-write
paths are touched, also run:

```bash
./node_modules/.bin/electron scripts/smoke-roundtrip-codebook.js /Users/dusadrian/_ESS9RO_v2.xml
```

## Final Assessment

The reassessment is closed. Every criticism in the requested maintainability
and robustness pass is addressed, including renderer ownership, typed failure
contracts, atomic persistence, native R envelopes and priority-aware
serialization, host observability, and regression coverage.

Final verification on 2026-06-20 passed:

- 139 Node unit and contract tests
- architecture boundary audit
- locale synchronization check
- `git diff --check`
- XML load smoke with 385 variables
- mutation/export/reload roundtrip smoke
- real SAV import smoke, including durable staging and B8/B9 weight convergence
- renderer hydration, rollback, selection-race, dataset-race, and IPC-failure smoke
- About and Picker auxiliary-window smoke

The full web portal adapter is explicitly deferred. Vitest, further file
splitting, or adoption of a component framework are optional future product
work, not unfinished reassessment items.
