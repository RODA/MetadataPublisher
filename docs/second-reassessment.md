# MetadataPublisher — Architectural Assessment

## Overview

MetadataPublisher is an Electron desktop application for editing and publishing DDI (Data Documentation Initiative) XML codebooks. The primary runtime dependency is a bundled R subprocess that handles statistical operations and — decreasingly — DDI XML mutations, as TypeScript-native mutation logic is being built to replace R for tree manipulation.

**Technology stack:**

- Framework: Electron v39
- Language: TypeScript (ES2022, CommonJS)
- Backend: Native R runtime via DDIwR package
- Build: `tsc` + `electron-builder`
- Distribution: macOS DMG (x64 + arm64), Windows NSIS, Linux AppImage

---

## Architecture Layers

```
┌─────────────────────────────────────────────────────────────┐
│                  MAIN PROCESS (Electron)                    │
│  src/main.ts — app orchestration, IPC routing, R backend    │
└─────────────────────────────────────────────────────────────┘
            ↕ IPC (ipcMain / ipcRenderer) ↕
┌─────────────────────────────────────────────────────────────┐
│           PRELOAD SCRIPTS (Context Bridge)                  │
│  preloadMain.ts, preloadAbout.ts, preloadPicker.ts          │
│  Exposes controlled APIs to renderer processes              │
└─────────────────────────────────────────────────────────────┘
            ↕ Preload-mediated IPC ↕
┌─────────────────────────────────────────────────────────────┐
│           RENDERER PROCESSES (BrowserWindow)                │
│  Main window (codebook editor)                              │
│  About window                                               │
│  Picker window (DDI element selector)                       │
└─────────────────────────────────────────────────────────────┘
            ↕ Child process stdin / stdout ↕
┌─────────────────────────────────────────────────────────────┐
│                  NATIVE R BACKEND                           │
│  src/modules/backend/nativeR.ts                             │
│  Spawns R process, manages JSON-RPC over stdin/stdout       │
└─────────────────────────────────────────────────────────────┘
```

---

## Strengths

### 1. IPC layer is well-engineered

The split between `src/transport/ipcRoutes.ts` (channel name constants), `src/transport/ipcContracts.ts` (typed argument and return-value signatures per route), and `src/transport/electron/rendererIpc.ts` (typed `invokeTypedMain<R>` wrappers) is genuinely good. Adding or changing a route requires touching all three files, making drift detectable at compile time. There is no "stringly-typed" IPC anywhere.

### 2. Main process is properly decomposed

Rather than accumulating a multi-thousand-line `main.ts`, each concern has been extracted into a dedicated handler file under `src/host/electron/`:

```
aboutInfoIpc.ts           layoutSettingsIpc.ts
backendBootController.ts  mainProcessAuxiliaryWindows.ts
codebookCoreIpc.ts        mainProcessMainWindow.ts
codebookFileDialogs.ts    mainProcessStartup.ts
ddiInsertElementIpc.ts    sendToRouterIpc.ts
ddiLookupIpc.ts           variableFragmentReadIpc.ts
droppedFileIpc.ts         variableMetadataIpc.ts
fontScaleIpc.ts           variableUpdateIpc.ts
                          variableXmlCommandIpc.ts
```

`main.ts` becomes an orchestrator that imports and wires these up, rather than implementing them. This is one of the better architectural decisions in the project.

### 3. `CodebookStore` is a clean reactive store

The `CodebookStore` class (`src/modules/metadata/core/codebook.store.ts`) uses immutable state snapshots, pub/sub notifications via a `Set<Listener>`, and a controlled `update(patch)` API. No direct property mutation is possible from outside. It also hosts `markUserAction()` / `isUserActive()`, tying user-activity awareness directly to state rather than to a floating global. This is exactly the right pattern for shared main-process state.

### 4. Fragment-based variable caching

Keeping only the parsed JSON tree in memory, loading variable XML fragments lazily, caching recently accessed fragments, overflowing to disk, and pre-warming the cache in a background task that pauses when the user is active — this is a sophisticated and correct approach to large-codebook performance. It correctly separates hot data (JSON index) from warm data (recently used XML fragments) from cold data (disk store).

### 5. Backend interface + service locator

The `Backend` interface (`src/modules/backend/types.ts`) exposes `ensureReady()`, `run()`, and `shutdown()`. `getBackend()` is the only entry point. Lazy initialization keeps startup fast. The interface means the backend is at least theoretically replaceable (or mockable), and all callers are insulated from the concrete `NativeRWorker` implementation.

### 6. Shadow XML and dirty flag

Having a crash-recovery shadow XML (rebuilt incrementally during idle time) alongside a `codebookDirty` flag is responsible design for a document-editing application. The shadow path is tracked in `CodebookStore` and rebuilt by background processes, not in the hot path.

### 7. i18n is consistent

`data-i18n` attributes on HTML elements, `window.i18n.translatePage()` called at the right lifecycle points, a completeness-checking script (`npm run i18n:check`), and IPC broadcast on language change (`IpcEvent.i18nLanguageChanged`) — the system is coherent end-to-end. Ten languages are supported without any strings being hardcoded in component logic.

### 8. Structured logging is well-implemented

`src/library/logger.ts` exposes a `createLogger(scope)` factory that produces scoped, leveled, JSON-structured log records:

```typescript
const log = createLogger('codebook:load');
log.warn('fragment cache miss', { varName, fragmentSize });
// → {"time":"...","level":"warn","scope":"codebook:load","message":"fragment cache miss","details":{...}}
```

Log level is controlled by `MP_LOG_LEVEL` and scope filtering by `MP_LOG_SCOPES`, both via environment variable. `Error` objects are serialized with `name`, `message`, and `stack`. All `console.*` calls in production code route through this logger, with the three `console.*` calls in `logger.ts` itself being the intended terminal sink.

### 9. `coms.ts` has been redesigned

The earlier design problems have been resolved. A single `ipcForwarders` map tracks one `onMain()` listener per channel. `coms.on()` and `coms.once()` both return an `off()` function that removes the local listener and, if no remaining listeners exist on that channel, tears down the IPC forwarder as well. Font and layout constants that had no business in a communication module are gone. The `consolog` channel is forwarded to the structured logger.

### 10. `src/modules/metadata/` is now subdirectory-organized

The previously flat directory of 40+ files is now grouped into six purpose-named subdirectories:

```
src/modules/metadata/
  actions/      (per-domain action files: load, save, fragment, backend, session, export, runtime)
  core/         (CodebookStore, DDI index, diagnostics)
  fragments/    (fragment caching, background variable indexing, shadow XML, XML index)
  io/           (file load/save/retry, export pipeline, DDI splice, session, descriptor scaffolding)
  mutations/    (TypeScript-native DDI command execution, var patch mutations, XML tree helpers)
  runtime/      (rBackend.ts — R process lifecycle)
```

A small set of top-level files remain (`codebook.ts`, `codebook.types.ts`, `codebook.constants.ts`, `codebookActions.ts`, `dditree.ts`, `dditree.types.ts`) that anchor the public API of the module.

### 11. Test suite is in place

Four unit test files run via Node's built-in `--test` runner (`npm test`):

- `codebook-command-mutations.test.js` — verifies TypeScript-native XML tree operations (`makePath`, `addChildren`, `changeContent`, `addAttributes`, `moveChild`) without spawning R
- `fragment-export.test.js` — covers variable XML fragment serialization
- `logger.test.js` — covers log level filtering, scope matching, and serialization
- `renderer-store.test.js` — covers all `rendererStore` state transitions, subscriptions, and cache copy semantics

### 12. `rendererStore` mirrors the `CodebookStore` pattern

`src/library/renderer/rendererStore.ts` is a typed, immutable-snapshot, pub/sub store that directly parallels `CodebookStore`. It covers session-level renderer state: selected variable, font scale, dataset-missing flag, variable list loading, weight variable, commit suppression, and prefetch promise. `subscribe()` returns an unsubscribe function, consistent with the main-process pattern.

### 13. DDI mutations are TypeScript-native

All codebook XML mutations — adding attributes, changing text nodes, reordering children, inserting or removing elements — are implemented in TypeScript in `src/modules/metadata/mutations/codebookMutations.ts`. No mutation requires spawning R or any IPC round-trip; they execute synchronously on the in-memory JSON tree. R is invoked only when dataset-level recalculation is needed (e.g. recomputing statistics after a variable change). This clean separation keeps the hot editing path fast, testable, and independent of the R process lifecycle.

---

## Weaknesses

### Significant

#### 1. `renderState` migration is incomplete

Session-level renderer state has been correctly migrated to `rendererStore` (selected variable, font scale, dataset flags, weight variable, etc.), which parallels `CodebookStore` and is tested. However, `src/library/renderer/state.ts` still exists and `renderState` is still imported and mutated directly in eight files:

```
docLayout.ts   labels.ts   docMeta.ts   stats.ts
docTree.ts     splitters.ts
tree/ariaTree.ts   tree/init.ts
```

The remaining ~35 properties fall into a few categories:

- **DOM element references** (`labelsArea`, `statsArea`, `docArea`, `metaArea`) — effectively HTML refs passed between modules
- **Component context objects** (`docMetaContext`, `docTreeContext`) — state owned by specific UI panels
- **Panel-specific UI state** (`statsOptions`, `labelsState`, `statsState`, scroll restore positions)
- **Behaviour flags** (`FULL_PATH_RENDERING`, `AVOID_DATA_DSCR`)

None of these go through `update()`, so there are no subscriptions, no change detection, and no immutability guarantees. Any module that imports `renderState` can silently invalidate another module's assumptions.

#### 2. Test coverage is incomplete

The four existing tests cover the mutation engine, fragment export, logger, and renderer store well. The following areas have no coverage:

- R process lifecycle (`nativeR.ts`): startup sequencing, reconnect on crash, shutdown ordering
- IPC contract shapes: no snapshot or round-trip tests — a renamed channel or a changed argument type silently breaks at runtime
- Background indexing (`backgroundVarIndex.ts`): concurrency guards, pause-on-activity, overflow-to-disk
- R command serialization: no validation that commands sent to R match the schema DDIwR expects
- Shadow XML rebuild: no test that the crash-recovery path produces a valid document

The smoke test (`scripts/smoke-load-codebook.js`) still requires a hardcoded local file path and cannot run in CI.

#### 3. Renderer has no component ownership model

The renderer is built with raw imperative DOM manipulation. There is no component lifecycle, no declarative rendering, and no ownership contract. Update logic for what changes when the selected variable changes, when the language switches, or when the codebook loads is spread across `dataset.ts`, `docTree.ts`, `labels.ts`, `stats.ts`, `docLayout.ts`, and more. Any module can query and mutate any part of the DOM, making it difficult to reason about update correctness or prevent stale UI.

This is a known architectural liability that does not require adopting a UI framework to address. Establishing explicit ownership — each panel owns its DOM subtree, receives data via function call or store subscription, and does not read or write outside its boundary — would significantly reduce incidental coupling without requiring a rewrite.

#### 4. Silent `catch {}` blocks remain outside the logger

The logger is well-implemented but not yet wired into all error-swallowing sites. There are 20+ bare `catch {}` blocks in production code, concentrated in the preload scripts and `main.ts`:

```typescript
// main.ts
try { getBackend().shutdown?.(); } catch {}  // what failed?
try { mainWindow.setSize(saved.width, saved.height); } catch {}  // bad saved geometry? logged nowhere

// preloadMain.ts — 6 bare catch {} blocks
```

Preload scripts cannot use `createLogger` directly (they run in a sandboxed context before the IPC bridge is available), but they can write to `console.error` at minimum, or forward errors over a dedicated IPC channel post-bridge-init. Main process catch blocks have no such constraint and should log with the structured logger.

#### 5. R statistical command protocol is informal

The channel to R is now used exclusively for statistical operations (variable description, weighted frequencies, summary statistics). Commands are still raw strings over stdin, and the `handleLine()` parser silently skips any line that is not valid JSON — so R warnings or diagnostic output from loaded packages are discarded with no indication anything was ignored. The command schema is informal and entirely dependent on DDIwR's interpretation. There is no TypeScript-side validation that a command sent to R is well-formed before it is dispatched.

The scope of this risk is narrow compared to when mutations went through the same channel, but statistical commands can still silently fail or produce unexpected output with no observable error on the TypeScript side.

---

## Improvement Priorities

### 1. Complete the `renderState` migration

`rendererStore` already covers session-level state and is tested. The remaining `renderState` properties fall into natural ownership groups that can be migrated file by file:

- DOM element references (`labelsArea`, `statsArea`, etc.) belong as local variables or module-scoped refs in the files that own those DOM areas — they do not need to be shared state at all
- Panel-specific state (`statsOptions`, `labelsState`, `statsState`) belongs in a per-panel store or in `rendererStore` with `update()` access
- Behaviour flags (`FULL_PATH_RENDERING`, `AVOID_DATA_DSCR`) belong in `rendererStore` or as named constants

Each file migrated away from `renderState` can be tested independently via `rendererStore` subscriptions rather than by inspecting object mutations.

### 2. Expand test coverage to critical paths

The Node `--test` infrastructure is already in place; no additional tooling is needed. Priority areas:

- **IPC contract shape** — snapshot tests that assert the argument and return types of each `ipcContracts.ts` entry; a renamed property or missing field is currently silent until runtime
- **R statistical command serialization** — unit tests that verify commands sent to R for statistical operations match the schema DDIwR expects
- **Background indexing** — tests for the concurrency guard (pause-on-activity, resume) and the overflow-to-disk path
- **Shadow XML rebuild** — a test that the crash-recovery path produces a well-formed document after a set of mutations

### 3. Establish component ownership in the renderer

No framework change is required. The existing pattern — a module exports typed functions, receives inputs explicitly, and does not reach into sibling modules — just needs to be applied consistently:

- Each panel (`labels`, `stats`, `docMeta`, `docTree`) should own its DOM subtree exclusively
- Data enters via `rendererStore.subscribe()` or explicit function arguments, not via `renderState` reads
- No panel should query DOM elements owned by a sibling

This is a discipline constraint, not a technology one. Applying it panel by panel (starting with `labels` and `stats`, which are the most self-contained) gives incremental benefit without a coordinated rewrite.

### 4. Wire the structured logger into silent catch blocks

Main process catch blocks (`main.ts`, `codebook.ts`, `codebookLoadActions.ts`) should replace `catch {}` with `catch (err) { log.warn(..., { err }) }` using the existing `createLogger` infrastructure. This is mechanical work.

Preload scripts run in a sandboxed context before `contextBridge` is established, so `createLogger` is not directly available. The options are:
- Use `console.error` as a minimum — errors will appear in the DevTools console and in Electron's stderr output
- Establish a dedicated `logError` channel on the context bridge after init and forward preload errors over it post-bridge

---

## Summary

| Area | Current state | Priority |
|---|---|---|
| `renderState` migration | Partial — session state in `rendererStore`, 8 files still use `state.ts` | High |
| Test coverage | Started — 4 test files; IPC, R protocol, background indexing uncovered | High |
| Renderer component ownership | Imperative DOM, no ownership contract | Medium |
| Silent `catch {}` blocks | ~20 in preload + main.ts; main process can use logger now | Medium |
| R statistical command protocol | Informal schema, no TS-side validation | Low |
| TypeScript-native DDI mutations | Complete, covered by unit tests | Good |
| `coms.ts` design | Redesigned and resolved | Good |
| Metadata module layout | Subdirectory-organized | Good |
| Structured logging | `createLogger` — scoped, leveled, JSON, env-configurable | Good |
| `rendererStore` | Clean reactive store, tested | Good |
| IPC contracts | Well-typed, compile-time safe | Good |
| Main process decomposition | Handler files per concern | Good |
| `CodebookStore` | Clean reactive store | Good |
| Fragment caching | Sophisticated and correct | Good |
| i18n | Consistent end-to-end | Good |

The foundation — TypeScript-native mutations, IPC typing, main process decomposition, `CodebookStore`, fragment caching, the structured logger, `rendererStore`, `coms.ts`, and the subdirectory-organized metadata module — is solid. Remaining technical debt is concentrated in one area: the incomplete migration away from `renderState` for renderer-side state, with a clear, incremental path to completion.
