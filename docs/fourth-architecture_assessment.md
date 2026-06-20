# Software Architecture Assessment: Metadata Publisher (Fourth Assessment)

Date: 2026-06-20

This assessment reconciles the third assessment with the security, backend,
portability, and localized Preact work now present in the repository. It
supersedes the recommendations in `docs/architecture-reassessment.md` where
later implementation work changed their status.

## Backlog Status

| Original item | Status | Current result |
| --- | --- | --- |
| Security and renderer bootstrapping | `done` | Renderer bundles load from HTML; preload scripts expose narrow bridges; Electron windows use context isolation, disable Node integration, and enable the sandbox. |
| R command escaping and protocol isolation | `done` | R arguments preserve backslashes and control characters; structured command responses use the controlled stderr protocol. |
| Serialized native R workload prioritization | `done` | Foreground and background work share the native process through the priority-aware task queue. |
| Renderer lifecycle ownership | `done` | Lifecycle owners dispose replacement-sensitive listeners, timers, observers, Sortable instances, effects, and stale asynchronous work. |
| Component framework pilot and migration | `done` | All worthwhile localized renderer view boundaries use Preact behind typed controller contracts. |
| Focused renderer state extraction | `done` | Selection, caches, document UI state, scroll restoration, font scale, commit control, and weight state have focused owners; there is no framework-global store. |
| Browser-portable storage and backend contracts | `done` | File storage, workspace blobs, browser storage, portal routing, and web backend injection are explicit portable contracts. |
| Streaming XML and binary dataset transport | `done` | Large XML sections and embedded datasets use incremental or binary stream paths instead of monolithic JSON/base64 payloads where supported. |
| Production web portal gateway and workspace UI | `deferred` | The contracts exist, but an authenticated remote runtime, repository gateway, and browser product flow have not been selected or implemented. |
| Further Preact shell migration | `deferred` | The shell, layout, splitters, toolbar, renderer startup, and IPC transport remain vanilla TypeScript by design. |

No original framework criticism remains open. A production web portal is a
separate product scope, not unfinished Electron renderer remediation.

## Current Architecture

```mermaid
graph TD
    subgraph Renderer [Sandboxed Renderer]
        Shell[Vanilla shell and startup]
        Controllers[Panel controllers and focused state modules]
        Owners[Lifecycle owners and stale-work guards]
        Views[Localized Preact views]
    end

    subgraph Bridge [Typed Host Boundary]
        Client[Renderer transport]
        Preload[Sandbox bridge]
        IPC[Electron IPC handlers]
    end

    subgraph Domain [Application and Domain]
        Store[Codebook store]
        Mutations[Metadata mutations]
        XML[Streaming XML load and export]
        Storage[FileStorage adapters]
    end

    subgraph Backend [Execution Adapters]
        Native[Native R backend]
        Queue[Priority task queue]
        Web[Injected web backend]
        Runtime[R process or remote service]
    end

    Shell --> Controllers
    Controllers --> Owners
    Controllers -->|typed props and callbacks| Views
    Controllers <--> Client
    Client <--> Preload
    Preload <--> IPC
    IPC <--> Store
    Store --> Mutations
    Store <--> XML
    Store <--> Storage
    Store <--> Native
    Store <--> Web
    Native --> Queue
    Queue <--> Runtime
    Web <--> Runtime
```

Preact is a view implementation detail. Controllers continue to own backend
commands, mutations, rollback, caches, cross-panel coordination, localization
rerenders, and replacement guards. The existing lifecycle-owner registries
remain the mount, replacement, and unmount authority.

## Implemented Strengths

### Secure Host Boundary

- `src/pages/main.html` loads the renderer bundle directly.
- `src/preload/sandboxBridge.ts` exposes restricted bridge APIs.
- Main and auxiliary Electron windows use `contextIsolation: true`,
  `nodeIntegration: false`, and `sandbox: true`.
- Typed IPC contracts keep renderer requests and host responses aligned.

### Backend Reliability

- `src/modules/backend/rUtils.ts` preserves and safely escapes metadata text.
- `src/modules/backend/nativeR.ts` emits structured command responses through
  the controlled stderr channel, separate from ordinary stdout output.
- `src/modules/backend/priorityTaskQueue.ts` prioritizes interactive work while
  retaining the single native R serialization boundary.
- Binary dataset APIs use `ReadableStream<Uint8Array>` where available.

### Renderer Ownership

- Preact boundaries cover Documentation Metadata, Statistics, Labels, the
  variable table, metadata leaf editing, the Documentation tree, and the main
  codebook and dataset navigation tree.
- Typed props and callbacks isolate those views from IPC, backend commands,
  persistence, and global coordination.
- Focused state modules replace the previously proposed unified renderer store.
- Regression coverage exercises replacement, cleanup, stale work, rollback,
  localization, focus, selection, pointer editing, and keyboard interaction.

### Browser-Portability Foundation

- `FileStorage` separates document operations from Node filesystem access.
- Browser, workspace-blob, and portal storage adapters provide explicit host
  capabilities and opaque handles.
- `createWebBackend()` accepts injected command and binary-data runners without
  importing Electron or Node APIs.
- XML loading and section export use streaming paths for large document data.

## Remaining Risks And Decisions

### Production Portal Is Not Yet A Product

`workspaceBlobStorage` and `webBackend` deliberately stop at application-side
ports. A deployable portal still requires an authenticated server protocol,
remote R runtime management, authorization and tenancy rules, workspace
repository semantics, error and reconnection behavior, and a browser-facing
workspace flow. Those choices should be designed together if the portal is
funded; implementing a speculative gateway now would create an unsupported
second runtime contract.

### Vanilla Shell Is Intentional

The remaining imperative code owns application composition rather than
repeatable editor views. Migrating layout construction, splitters, toolbar
ownership, startup, or IPC to Preact would broaden the framework boundary
without resolving a demonstrated correctness problem. Reassess only when a
specific product change needs one of those surfaces to become independently
stateful or reusable.

## Recommendation

1. Stop the renderer framework migration at the current localized boundaries.
2. Treat the portal gateway and workspace UI as a separately approved product
   initiative with explicit server, authentication, and persistence contracts.
3. Return architecture work to concrete product requirements and demonstrated
   defects rather than continuing general renderer modernization.

## Verification Baseline

The completed migration baseline is recorded in
`docs/preact-post-migration-review.md`: 170 tests, architecture and i18n checks,
renderer-hardening and SAV smokes, and auxiliary-window smoke all passed. Later
keyboard-reordering and Electron accessibility-tree slices were committed and
verified separately.
