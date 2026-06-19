# MetadataPublisher Architecture Upgrade Specification

## Purpose

MetadataPublisher works, but the code is too close to a single desktop
application script with mixed responsibilities. This document defines the
architecture target for a rewrite/refactor whose first goal is maintainability
for a human maintainer, and whose second goal is to avoid blocking a future web
portal version.

The current deliverable is still the Electron desktop application. This is not a
request to build a browser product now, to add more products, or to replace the
embedded R backend. The architecture should, however, stop assuming that every
feature is naturally tied to Electron windows, Node file paths, Electron IPC, or
a local child process.

The target is:

- one MetadataPublisher product;
- one R-backed metadata workflow;
- explicit host boundaries for Electron now and a web portal later;
- pure metadata/domain logic that is testable without Electron;
- human-readable code that follows the user's existing style.

## Inputs To This Revision

This version incorporates three sources:

- the first architecture draft in this file;
- the external review at `/Users/dusadrian/7/implementation_plan.md`;
- style and architecture examples from the DialogForge repository.

The external review is useful because it gives a concrete execution order:
state first, then domain split, then main-process split, then typed IPC, then
preload/renderer cleanup. It should not be copied mechanically. Its proposed
list of dozens of new files is a planning aid, not a mandate.

## Non-Goals

- Do not make MetadataPublisher multi-product.
- Do not add a generic runtime provider registry just because DialogForge has
  one.
- Do not port the app to the web in this pass.
- Do not replace the R backend.
- Do not perform a big-bang rewrite where the app is broken for many commits.
- Do not introduce abstractions that only rename the current mess.
- Do not apply file-wide formatting churn to unrelated code.

The design must remain small enough for this repository, but honest enough that
a future web portal does not require moving all business logic out of Electron
after the fact.

## Current Architecture Problems

### 1. `src/main.ts` Owns Too Much

`src/main.ts` mixes:

- Electron startup and app lifecycle;
- platform detection and crash reporting;
- window creation;
- backend initialization and shutdown;
- temporary file handling;
- codebook and XML helpers;
- IPC handlers;
- menu construction;
- renderer coordination.

This makes the main process hard to read and risky to change.

### 2. Codebook State Is Module-Level Mutable State

`src/modules/metadata/codebook.ts` contains many mutable `let` variables plus a
large getter/setter surface. That shape is workable in a small prototype, but it
does not make ownership, updates, or renderer notifications clear.

The upgrade needs a single state owner for the loaded codebook, dirty flags,
fragment cache, shadow XML paths, DDI dictionaries, and user-activity markers.

### 3. `codebookActions.ts` Mixes Several Layers

`src/modules/metadata/codebookActions.ts` combines:

- R bridge calls;
- fragment-store file I/O;
- export and shadow XML assembly;
- Electron dialogs and window broadcasts;
- user-facing orchestration.

These responsibilities should not live in one file.

### 4. Communication Is Too Implicit

`src/modules/coms.ts` and raw `ipcMain.handle()` calls make it hard to see which
calls are local renderer events and which calls cross a process boundary. The
app needs a typed application transport, with named routes and explicit payloads.

Electron IPC can implement the transport. It should not be the application
contract.

### 5. Preload And Renderer Logic Are Mixed

`src/preload/preloadMain.ts` and `src/preload/preloadPicker.ts` contain or trigger
DOM logic. A preload script should expose a narrow bridge. UI initialization,
DOM rendering, and interaction controllers should live in renderer modules.

This matters for both security and web portability.

### 6. Renderer Code Imports Electron Directly

Several files under `src/library/renderer/` import `ipcRenderer`. That couples
shared renderer helpers to Electron and makes a browser host harder. Renderer
feature code should call a bridge or application client, not Electron directly.

### 7. The Backend Boundary Is Too Local-Process Shaped

`src/modules/backend/types.ts` already defines a `Backend` interface, which is a
good start. The implementation still leaks desktop assumptions:

- local executable discovery;
- child-process lifecycle;
- local filesystem mounts;
- Electron dialogs in backend helpers;
- command strings passed directly to R.

The desktop implementation can stay local. The app-facing contract should be
able to describe the same metadata operations if a web portal later uses a
server-managed R session.

## Core Architecture Position

The architecture should be organized around four boundaries:

1. **Host boundary**: Electron desktop now, web portal later.
2. **Application boundary**: user workflows and orchestration.
3. **Domain boundary**: codebook, DDI tree, XML, command stream, validation.
4. **Runtime boundary**: R-backed metadata operations.

Host-specific code should not leak into domain logic. Runtime-specific code
should not leak into UI rendering. Renderer code should not know whether an
operation is implemented by Electron IPC, a web request, or a websocket.

## Web Portal Readiness

A future web portal is not just "Electron in a browser." It changes the basic
assumptions about windows, files, runtime execution, security, and transport.

### 1. Surfaces Instead Of Windows

Feature code should describe surfaces, not native windows.

Representative surfaces:

- main workspace;
- DDI element picker;
- about view;
- settings or preferences;
- progress and error dialogs;
- import/export flows.

Electron may render a surface as a `BrowserWindow`. A web portal may render the
same surface as a route, modal, panel, drawer, or browser tab. The application
should ask to open a surface by intent, not by constructing a native window from
feature code.

### 2. Storage Instead Of Raw Paths

The browser cannot rely on unrestricted local paths. MetadataPublisher must
separate storage intent from storage implementation.

The storage contract should cover:

- open codebook;
- save codebook;
- export DDI XML;
- stage dropped files;
- read/write variable XML fragments;
- manage shadow XML;
- persist lightweight settings.

Electron can implement this with Node filesystem paths. A web portal could use
uploaded files, browser file handles, IndexedDB, server-backed workspace blobs,
or a reduced capability mode. Domain code should not care which adapter is
active.

The first browser adapter can move ordinary save/export flows through text or
Blob-based `FileStorage`, and the storage contract also exposes readable and
writable stream operations for larger files. DDI XML import/export now has
stream-aware entry points for browser/web callers, so file handles can flow
through readable and writable streams at the storage boundary. The XML parser
now tokenizes incoming chunks directly, skips `dataDscr` without materializing
it in the codebook tree, and no longer creates stripped copies of the complete
source document. XML-source exports stream the source or shadow file through a
top-level section splicer, while `dataDscr` and JSON-tree serialization emit
bounded chunks. Foreign dataset exports use the same path and now require a
complete variable fragment set; incomplete fragments fail explicitly instead of
falling back to a monolithic `dataDscr` section. Embedded R datasets now cross
the backend boundary as streams of compressed binary bytes. Incremental base64
codecs translate only at the DDI XML boundary, so neither native R nor a web
backend has to place the complete base64 payload inside a JSON command. Native R
implements this through short-lived binary files; web backends receive injected
upload/download stream handlers. The older base64 commands remain compatibility
fallbacks for backends that do not advertise binary payload support. Portal
deployments should also provide a server/workspace-blob fallback when browser
file-system writable streams are unavailable.

The portal fallback is implemented as a `workspace-blob` storage adapter behind
the same `FileStorage` contract. `portalFileStorage` routes native browser
file-handle operations to the browser adapter when those capabilities exist and
routes open/save streams to the workspace gateway otherwise. Workspace handles
are opaque IDs, so a portal server can own authorization, persistence, and blob
lifetime without leaking server paths into metadata code. The gateway remains a
deployment boundary: each portal supplies its authenticated HTTP or websocket
implementation and its workspace chooser UI.

### 3. Runtime Session Instead Of Local R Process

The desktop app can keep using a local R process. A web portal probably needs
one of these:

- remote R session owned by a server;
- local companion process;
- hosted job/session service;
- websocket bridge to a runtime worker.

The app-facing contract should describe:

- session startup and shutdown;
- readiness and capability state;
- command execution;
- metadata reads and mutations;
- progress events;
- error and recovery events;
- cancellation where possible.

It should not require feature code to know whether R is a child process or a
remote session.

### 4. Application Transport Instead Of Electron IPC

Electron IPC should become one transport implementation.

The app contract should look like named operations with typed payloads and
results. A web portal could implement the same operations through `fetch`,
websocket messages, or a router inside the browser.

The shape to aim for is close to DialogForge's typed IPC route files:

```ts
export const runtimeSessionIpcChannels = {
    get: "base-app:getRuntimeSession",
    start: "base-app:startRuntime",
    stop: "base-app:stopRuntime",
    restart: "base-app:restartRuntime"
} as const;
```

MetadataPublisher should use the same idea, but with names that match this app:
`codebook:getLoaded`, `codebook:applyCommand`, `variables:getMetadataBatch`,
`settings:getFontScale`, and so on.

### 5. Resource Loading As A Port

Do not make `fetch()` the application contract, and do not make Electron the
application contract. Features should call a small resource port:

```ts
export interface ResourcePort {
    loadText(url: string): Promise<string>;
    loadBuffer(url: string): Promise<Uint8Array>;
}
```

Electron, a browser, and a server-backed host can each implement this
differently.

### 6. Capability Checks And Fallbacks

A web portal may not support every desktop feature. Unsupported behavior should
be explicit:

- file-system access unavailable;
- export limited to download;
- local runtime unavailable;
- native menu unavailable;
- external process execution unavailable.

The UI should show disabled actions with reasons rather than pretending the
capability exists.

## Target Layers

The exact folder names can change during implementation, but the ownership model
should converge on this shape.

### Composition Root

`src/main.ts` should become a small Electron composition root.

It should:

- initialize Electron;
- create the Electron host adapter;
- compose application services;
- register transport routes;
- start and stop the backend session;
- hand off all feature behavior.

It should not contain metadata operations, XML mutation, menu business logic, or
large IPC handler bodies.

### Host Layer

The host layer owns environment-specific behavior.

Electron host responsibilities:

- `BrowserWindow` creation;
- native menus;
- dialogs;
- preload bridges;
- external links;
- clipboard;
- local file dialogs;
- application lifecycle;
- process shutdown behavior.

Future web host responsibilities:

- routes, modals, panels, or drawers;
- upload/download/file-handle workflows;
- browser clipboard permissions;
- server/runtime connection state;
- browser storage;
- capability detection.

Feature code should receive host capabilities through interfaces, not import
Electron directly.

### Application Services Layer

Application services coordinate user workflows.

Examples:

- load a codebook;
- save or export DDI XML;
- apply a metadata command;
- update variable metadata;
- refresh renderer state after backend mutations;
- open the picker surface;
- rebuild menus or command availability.

This layer may coordinate domain, backend, storage, host, and transport. It
should keep those dependencies explicit.

### Domain Layer

Domain modules should not import Electron.

This layer owns:

- codebook tree modeling;
- DDI path and element utilities;
- command-stream validation;
- command application to JSON/XML;
- XML parsing and serialization;
- variable fragment merging;
- shadow XML calculations;
- rollback/transaction rules that do not require UI.

If a function can be tested with Node and fixture files, it belongs here.

### Runtime Layer

The runtime layer owns the R-backed execution contract.

Desktop implementation:

- local R process;
- bundled R asset resolution;
- command transport to R;
- native process lifecycle.

Shared app contract:

- backend readiness;
- command execution;
- metadata reads and writes;
- progress and error events;
- restart/recovery semantics;
- result typing.

Do not build a DialogForge-style multi-runtime provider system unless the app
actually needs a second runtime. The important part is the contract boundary,
not the registry.

### Renderer Layer

Renderer modules own UI composition and DOM behavior.

Renderer code should:

- render state;
- attach event handlers;
- call application clients;
- manage view-local state;
- clean up listeners and timers.

Renderer code should not import `ipcRenderer`, `BrowserWindow`, `fs`, or backend
modules. It should use the bridge exposed by preload or, in a web portal, the
browser host client.

### Preload Layer

Preload scripts should expose small, typed APIs and subscribe to host events.

They should not initialize large UI features or own DOM rendering. Moving DOM
logic out of preload is one of the important portability steps.

## Representative Contracts

These are sketches, not final code.

```ts
export interface HostAdapter {
    surfaces: SurfacePort;
    storage: StoragePort;
    resources: ResourcePort;
    clipboard: ClipboardPort;
    notifications: NotificationPort;
    commands: CommandPort;
}

export interface SurfacePort {
    show(surface: AppSurfaceRequest): Promise<AppSurfaceResult>;
    close(surfaceId: string): Promise<void>;
}

export interface StoragePort {
    openCodebook(): Promise<OpenCodebookResult>;
    saveCodebook(request: SaveCodebookRequest): Promise<SaveCodebookResult>;
    exportXml(request: ExportXmlRequest): Promise<ExportXmlResult>;
    createWorkspaceTempFile(name: string, bytes: Uint8Array): Promise<StoredFileRef>;
}
```

The Electron implementation can keep path-based details inside `StoredFileRef`.
A web implementation can use handles, server IDs, or virtual workspace paths.

```ts
export interface MetadataBackend {
    ensureReady(): Promise<BackendReadyState>;
    getSessionState(): BackendSessionState;
    applyCommand(command: CodebookCommand): Promise<CommandResult>;
    readVariableMetadata(names: string[]): Promise<VariableMetadata[]>;
    exportDataDscr(request: DataDscrExportRequest): Promise<DataDscrExportResult>;
    shutdown(): Promise<void>;
}
```

The current `Backend.run(cmd)` can remain as an implementation detail while the
application moves toward operation-specific methods.

## Human Coding Style Contract

The rewrite must look like code written and maintained by the user. Do not
replace this with generic AI-agent style.

Use these rules for new and substantially rewritten modules:

- use four-space indentation;
- prefer explicit readable control flow;
- use braces for `if` and `if/else` bodies;
- keep function boundaries small enough to read;
- use blank lines between distinct logical steps;
- split long lines when doing so improves readability;
- split long conditions across multiple lines when they contain several
  `&&`, `||`, `&`, or `|` operators;
- avoid clever abstractions introduced for one local issue;
- name helpers after user intent;
- keep comments sparse and useful;
- do not churn an existing file only to change quotes or formatting;
- when extracting to new files, prefer the DialogForge style shown below.

### DialogForge TypeScript Style Anchors

DialogForge uses small named helpers, explicit fallback values, readable
multi-line imports, and direct data transformations.

From `products/productContributionRegistry.ts`:

```ts
const emptyProductContribution = function(
    productId: string
): ProductContribution {
    return {
        id: productId,
        createDialogExternalCallHosts: function() {
            return {};
        }
    };
};
```

From `shared/base-app/bootstrap/composeApplication.ts`:

```ts
const readJson = function<T>(filePath: string, fallback: T): T {
    try {
        return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
    }
    catch {
        return fallback;
    }
};
```

From `shared/core/ipc/runtimeSessionIpc.ts`:

```ts
type InvokeArguments<
    Channel extends RuntimeSessionIpcChannel
> = RuntimeSessionIpcInputs[Channel] extends undefined
    ? []
    : [RuntimeSessionIpcInputs[Channel]];
```

The important pattern is not to copy every syntax choice blindly. The important
pattern is that the code exposes intent, keeps types near the contract, and
avoids hiding behavior behind generic helper machinery.

### DialogForge R Style Anchors

R code should stay simple, explicit, and close to the runtime task.

From `shared/runtime/providers/r/r-sources/runtimeControlLauncher.R`:

```r
local({
  runtime_r_dir <- as.character(Sys.getenv("DM_RUNTIME_R_DIR", unset = ""))

  if (!nzchar(runtime_r_dir)) {
    stop("Missing DM_RUNTIME_R_DIR")
  }

  if (!is.element("DialogApp", search())) {
    attach(NULL, name = "DialogApp", warn.conflicts = FALSE)
  }
})
```

From `shared/runtime/providers/r/r-sources/runtimeTransportCore.R`:

```r
runtime_transport_optional_number <- function(raw, key, supplied) {
    if (!isTRUE(supplied)) {
        return(NULL)
    }

    runtime_transport_number(raw, key)
}
```

For MetadataPublisher R code:

- prefer `is.element()` instead of `%in%`;
- use `nzchar()` for non-empty string checks;
- keep early returns readable;
- when wrapping `paste()` or `paste0()`, keep connected string/value pairs on
  the same line when that remains readable;
- avoid dense one-line expressions when the code controls runtime state,
  command parsing, or file behavior.

## Recommended Layer Map

A practical target organization is:

- `src/main.ts` - Electron composition root only.
- `src/host/contracts/` - host, storage, resource, surface contracts.
- `src/host/electron/` - Electron implementation of host contracts.
- `src/application/` or `src/modules/app/` - application services and workflow
  orchestration.
- `src/ipc/` or `src/transport/electron/` - typed Electron route registration.
- `src/modules/backend/` - backend contract and local R implementation.
- `src/modules/metadata/` - pure codebook, DDI, XML, fragment, and command
  logic.
- `src/renderer/main/` - main window renderer controllers and views.
- `src/renderer/picker/` - picker renderer controllers and views.
- `src/preload/` - narrow bridges only.
- `src/i18n/` - translation support.

This is not a strict folder mandate. During the upgrade, prefer moves that make
ownership clearer without forcing every file to move at once.

## Upgrade Slices

Each slice must preserve the running desktop app. A slice is not finished until
the build passes and the affected workflow has been smoke-tested.

### Slice 0: Baseline And Safety Rails

- Record current behavior for startup, loading, editing, saving, exporting, and
  picker use.
- Add or update a short architecture boundary checklist.
- Keep `docs/codebook-command-stream.md` as the command-stream authority.
- Add cheap checks where possible, such as grep-based import boundary checks.

### Slice 1: Make Codebook State Explicit

Adopt the external review's strongest first step: introduce a state owner for
codebook state.

Target:

- one `CodebookState` shape;
- one `CodebookStore` or equivalent state owner;
- compatibility exports from `codebook.ts` while call sites migrate;
- explicit change notifications for renderer-visible state;
- no behavior change.

Avoid:

- converting every caller in the same commit;
- adding a state framework;
- broadcasting every state change if only a few fields matter to the UI.

### Slice 2: Split Metadata Actions By Responsibility

Split `codebookActions.ts` into smaller ownership areas.

The external review's categories are useful:

- R bridge operations;
- variable fragment store;
- export/shadow XML pipeline;
- user-facing codebook orchestration.

The exact file names can differ, but the direction should not. Electron dialogs
and `BrowserWindow` broadcasts belong in orchestration or host services, not in
domain modules.

### Slice 3: Introduce Host Ports Around Desktop Behavior

Create the first host contracts around operations already used today.

Start with:

- surfaces/windows;
- open/save/export dialogs;
- dropped-file staging;
- external links;
- clipboard if needed;
- resource loading;
- notifications/errors.

The Electron adapter can wrap the current behavior. The point of this slice is
to stop feature code from reaching directly for Electron.

### Slice 4: Reduce `main.ts` To A Composition Root

Move focused responsibilities out of `main.ts`.

Likely extraction areas:

- platform setup and startup failure reporting;
- window/surface controller;
- backend boot and shutdown service;
- menu or command availability service;
- IPC route registration;
- temporary file staging.

Do not target a magic line count. Target readable ownership.

### Slice 5: Formalize Application Transport

Replace raw channel strings with typed route constants and typed request/result
objects.

The target is:

- one contract file or small contract files by domain;
- route wrappers used by preload and renderer clients;
- controller registration on the Electron side;
- local renderer events kept separate from cross-process calls.

Do this incrementally. It is acceptable for old and new IPC handlers to coexist
briefly during a migration slice.

### Slice 6: Move DOM Logic Out Of Preload

Make preload scripts bridges only.

Target:

- `preloadMain.ts` exposes the main-window API and event subscriptions;
- `preloadPicker.ts` exposes the picker API and event subscriptions;
- `src/renderer/main/` owns main-window initialization;
- `src/renderer/picker/` owns picker DOM rendering and interaction;
- renderer modules call `window.metadataPublisher` or a similar typed bridge.

No renderer module under shared UI code should import `ipcRenderer`.

### Slice 7: Make Domain Modules Electron-Free

Move or inject every Electron dependency out of domain code.

Domain modules should not import:

- `electron`;
- `BrowserWindow`;
- `dialog`;
- `ipcMain`;
- `ipcRenderer`;
- app version APIs.

If a domain function needs app version, storage, or resource access, pass it as
data or through a narrow dependency.

### Slice 8: Add Focused Tests And Boundary Checks

Prioritize tests where they buy the most safety:

- command-stream validation and mutation;
- XML serialization/splicing;
- variable fragment ordering;
- export assembly;
- backend command result parsing;
- transport route contract shape.

Add import-boundary checks before or alongside TypeScript project references.
Project references and ESLint boundary rules are useful, but they should wait
until the layer names settle enough that the build configuration will not become
the project.

### Slice 9: Web Portal Design Probe

This is not a port. It is a design probe to prove the boundaries.

The smallest useful probe is:

- a fake or stub host adapter that is not Electron;
- storage references that are not raw local paths;
- a backend session adapter shape that could be remote;
- one renderer surface initialized without Electron imports;
- contract tests showing that shared code uses host ports.

If this probe requires moving domain logic again, the earlier slices did not go
far enough.

## External Review Integration

The external plan should be integrated this way:

- **Accept** the idea of a typed `CodebookStore` or equivalent first.
- **Accept** the four-way split of `codebookActions.ts`: R bridge, fragment
  store, export pipeline, orchestration.
- **Accept** that `main.ts` should become a composition root.
- **Accept** typed IPC/application route contracts.
- **Accept** splitting `preloadPicker.ts` and main-window DOM initialization
  into renderer modules.
- **Accept** the goal that domain metadata modules import no Electron APIs.
- **Adapt** the proposed exact file names to whatever fits the repository
  during implementation.
- **Adapt** `EventEmitter` if it is the simplest choice, but do not make it the
  architecture if a smaller typed callback mechanism is clearer.
- **Defer** TypeScript project references until after the first layer split is
  stable.
- **Defer** ESLint boundary plugins until the directory model has stopped
  moving.
- **Reject** any implementation plan that creates all proposed files before
  proving the first slices.

## Architecture Rules

- Electron is a host implementation, not the application architecture.
- The web portal is a design constraint, not an immediate deliverable.
- Domain logic must be testable without Electron.
- Renderer code must not call raw Electron APIs.
- Preload scripts expose bridges; renderer modules own DOM behavior.
- Backend behavior must be described by an app-facing contract.
- Local R process details must stay inside the desktop backend implementation.
- File paths must not become domain identifiers.
- Communication between layers must use documented contracts.
- Compatibility shims are acceptable during migration.
- Each slice must preserve current user-visible behavior.
- New code should follow the DialogForge human-readable style anchors.

## Implemented Checkpoint: 2026-06-16

The first architecture pass reached the Electron boundary target for imports:

- Electron app/environment access now lives in `src/host/electron/`;
- Electron dialogs and window broadcasts now live in `src/host/electron/`;
- renderer `ipcRenderer` access now lives behind `src/transport/electron/`;
- fixed IPC route names now live in `src/transport/ipcRoutes.ts`;
- renderer and preload callers use `invokeMain`, `sendMain`, and `onMain`
  wrappers instead of raw `ipcRenderer.invoke`, `ipcRenderer.send`, and
  `ipcRenderer.on`;
- high-risk metadata routes now have typed argument/result mappings in
  `src/transport/ipcContracts.ts`, and metadata renderer callers use
  `invokeTypedMain` for those routes;
- DDI picker, font scale, split setting, about-info, tree-label, monolang, and
  codebook-read routes also use the typed IPC contract map;
- metadata orchestration no longer imports Electron directly;
- backend error dialogs no longer import Electron directly;
- settings, app-path, and DDI tree helpers use host environment adapters;
- `npm run architecture:report` reports no Electron imports outside approved
  host, transport, preload, and shell paths.

This checkpoint does not mean the whole application is web-portable. It means
the first mechanical boundary is in place, so future work can focus on typed
transport contracts, storage abstractions, and preload/renderer cleanup without
first untangling raw Electron imports from domain modules.

## Closeout Checkpoint: 2026-06-17

The follow-up refactor pass reached the maintainability target for the desktop
composition layer, metadata module layout, renderer store cleanup, and the
codebook mutation/export surface:

- `src/main.ts` is now a small Electron composition root. It wires the app,
  startup diagnostics, backend boot, main window, menu, IPC registration, and
  shutdown hooks, but it no longer owns menu behavior, IPC handler lists, DDI
  file dialogs, dropped-file handling, DDI lookup/insert routes, variable
  fragment access, or codebook mutation execution.
- Main-process Electron behavior is grouped under `src/host/electron/` in
  focused modules such as `mainProcessMenu.ts`, `mainProcessIpc.ts`,
  `mainProcessMainWindow.ts`, `backendBootController.ts`, and route-specific
  IPC files.
- Renderer communication goes through `src/transport/` wrappers and typed route
  contracts for the important metadata routes. Renderer modules do not call raw
  Electron APIs directly.
- Metadata modules are grouped by responsibility under
  `src/modules/metadata/actions/`, `core/`, `fragments/`, `io/`, `mutations/`,
  and `runtime/`. The root metadata directory now keeps the public entry points,
  constants, shared types, and DDI tree files.
- Metadata mutation is split into domain mutation helpers and application
  orchestration. `src/modules/metadata/mutations/codebookMutations.ts` is the
  mutation facade over focused mutation modules, making the implementation
  easier to inspect.
- Codebook actions are grouped by responsibility: load, save, export, backend,
  runtime, session, and fragment helpers.
- Renderer-global state that had no reason to live in the legacy `renderState`
  object has moved into `rendererStore` where the owner is obvious: dataset
  selection, variable metadata caches, variable prefetch lifecycle, selected
  weight variable, font scale, commit suppression, and enter-commit listener
  state. `renderState` remains for DOM handles, rendered panel cache, scroll
  restoration, and view-local session state.
- Pure mutation and fragment/export paths have Node-based regression tests:
  `tests/codebook-command-mutations.test.js`, `tests/fragment-export.test.js`,
  and `tests/renderer-store.test.js`.
- The ESS smoke path loads `/Users/dusadrian/_ESS9RO_v2.xml` successfully after
  each slice.

This is enough to call the architecture upgrade complete for the current
desktop maintainability goal. It is not a claim that the app is already a web
portal. A web portal would still need host/storage/runtime implementations for
browser deployment, but the remaining work would add adapters around the
current boundaries rather than first extracting domain behavior from Electron
files.

## Final Completion Checkpoint: 2026-06-17

The architecture-upgrade pass is complete for the intended scope:

- `src/main.ts` is a composition root.
- Electron-specific code is isolated to host, preload, transport, and shell
  paths.
- Renderer modules use `src/transport/appClient.ts` rather than importing the
  Electron renderer IPC implementation directly.
- Metadata modules are no longer a flat 40-file directory.
- Pure mutation, fragment access, dataDscr writing, and renderer store behavior
  have automated regression coverage.
- App diagnostics use `src/library/logger.ts` for scoped JSON-line logging, with
  warnings/errors visible by default and info/debug enabled through
  `MP_LOG_SCOPES` or `MP_LOG_LEVEL`.
- The current desktop behavior is verified by build, Node tests, architecture
  boundary checks, i18n checks, ESS load smoke, and roundtrip smoke when write
  paths are touched.

From here, further work should be treated as a new phase rather than part of
this refactor: a real component framework migration, a Vitest migration, or a
browser/web portal target would each deserve its own plan and acceptance
criteria.

### Intentional Deferrals

The following areas remain valid future cleanup, but are not blockers for this
upgrade:

- `src/library/renderer/tree/ariaTree.ts`, `docMeta.ts`, and `stats.ts` are
  still large renderer files. They should be split only around clear DOM/view
  responsibilities, not rewritten just to reduce line counts.
- `renderState` still exists for DOM/session state. Removing it entirely is not
  a useful goal by itself; further moves should happen only when a field has an
  obvious typed owner.
- The current tests are plain Node scripts. A Vitest migration remains useful,
  but the project no longer has zero automated coverage for the high-risk pure
  metadata paths.
- A browser/web portal target still needs explicit storage, runtime, and backend
  adapters. The desktop code now leaves that path open; it does not implement
  those adapters.
- ESLint is still not a reliable gate until the project has a compatible config
  and the broad existing renderer/preload style debt is handled separately.

## Acceptance Criteria

The architecture upgrade is successful when:

- `src/main.ts` is a composition root rather than a business-logic container.
  **Status: met.**
- Codebook state has an explicit application owner and mutation path.
  **Status: met for the current desktop architecture.**
- Metadata mutation is understandable as domain behavior plus application
  orchestration. **Status: met.**
- The R backend is behind a clear app-facing contract. **Status: met for the
  desktop backend surface.**
- Renderer code no longer depends on raw Electron IPC. **Status: met through
  transport wrappers and preload bridges.**
- Preload scripts are narrow bridges. **Status: met enough for this pass; keep
  future additions bridge-only.**
- File and storage behavior lives behind host/storage services. **Status: met
  for Electron file paths; browser storage remains a future adapter.**
- Electron-specific code is isolated to host, preload, IPC, or shell modules.
  **Status: met and checked by `npm run architecture:report`.**
- The current desktop app behavior still works. **Status: met by build, tests,
  architecture checks, i18n checks, and ESS smoke loading.**
- A future web portal can be designed by adding host/storage/runtime adapters,
  not by moving domain logic out of Electron-bound files. **Status: met as an
  architecture foundation, not as a portal implementation.**

## Verification Checklist

Use the repository's available commands and add more as tests appear.

At minimum after documentation or small refactor slices:

```bash
git diff --check
npm run build
npm run architecture:report
```

When i18n or UI text changes:

```bash
npm run i18n:check
```

When Electron behavior changes, also smoke-test loading the ESS fixture:

```bash
npm run smoke:load-test
```

Run the roundtrip smoke only when the slice touches mutation, export, save,
shadow XML, backend write, or other codebook-write paths:

```bash
./node_modules/.bin/electron scripts/smoke-roundtrip-codebook.js /Users/dusadrian/_ESS9RO_v2.xml
```

Manual smoke coverage should include:

- startup;
- opening a codebook;
- editing metadata;
- picker open/insert flow;
- saving/exporting XML;
- changing language or display settings touched by the slice;
- clean shutdown.

`npm run lint` is not yet a reliable gate. With ESLint 9 it needs legacy config
mode, and once enabled it reports broad existing renderer/preload style debt
that should be handled as a separate cleanup slice.

## Practical Position

MetadataPublisher does not need DialogForge's full product/runtime architecture.
It does need the same discipline around explicit contracts and ownership.

The right upgrade is not "enterprise architecture." The right upgrade is:

- a small composition root;
- explicit host services;
- a clear R backend contract;
- pure metadata modules;
- typed communication;
- bridge-only preload scripts;
- renderer code that can eventually run outside Electron;
- code that looks like a human maintainer wrote it.

That is enough to make the desktop app easier to maintain now and to keep a web
portal path open later.
