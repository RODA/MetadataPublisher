# Native and WebR deduplication

Checkpoint: 2026-10-07.

This pass starts with duplicated behavior across the native and WebR products.
Architecture completion and passing unit tests are not application-wide stability
claims. A runtime adapter may own storage, transport, or window capabilities;
application rules should have one implementation consumed by both products.

## Backlog

Keep these items and identifiers across follow-up slices.

| Item | Status | Scope |
| --- | --- | --- |
| 1. Map shared logic and runtime-specific replacements | partial | Initial source inventory below; further workflow tracing remains. |
| 2. Consolidate common utilities and correct disagreements | done | Both public host surfaces re-export the same 31 common utilities; focused regressions and product checks completed. |
| 3. Trace translation, settings, backend, and file-workflow duplication | partial | Translation, settings policy, R command contracts, renderer edit flush, save preparation, and Close/New reset decisions share implementations. Cancelled replacements, early import-copy failures, and failed menu/file loads now preserve the prior session and unsaved dataset edits. Broader transport, filesystem, and concurrency tracing remain. |
| 4. Verify changed behavior through native and WebR paths, and record remaining gaps | partial | Slice results below distinguish unit coverage and real consumer checks. Broader workflow/release parity and smoke reliability remain open. |

## Initial source inventory

| Area | Current ownership | Finding / next action |
| --- | --- | --- |
| Main and picker renderer | Shared renderer modules, built by `scripts/build-renderer.js` and `scripts/build-portal.js` | Both consume the same renderer logic, with build-time aliases. Reusing a filename is insufficient when its implementation is replaced by an alias. |
| General utilities | `src/library/utils.ts` and `src/renderer/main/browserUtils.ts` now re-export `src/library/sharedUtils.ts` | First slice removes duplicated validation, coercion, DOM helpers, and filename rules. Only file and window adapters remain host-specific. |
| Translation | `src/i18n/translator.ts`, with native and browser loading/bridge adapters | Slice 2 removes independent lookup, fallback, interpolation, and DOM translation. The sandbox preload also reuses common interpolation. |
| Settings | `src/modules/settingsStore.ts`, with native JSON-file and browser localStorage adapters | Slice 3 shares value encoding, absent/corrupt-read handling, removal, and write-error policy. Existing disk and localStorage formats remain readable. |
| Backend commands | Native R and WebR adapters, shared `rUtils.ts` and `src/library/R/utils.R` | Slice 3 shares construction of `run_cmd` / `run_metadata_command` calls and validates their reply envelope. Native priority/barrier rules and WebR generation-guarded FIFO remain adapter responsibilities; broader scheduling and binary-transfer parity remain to trace. |
| Metadata application actions and IPC handlers | Shared codebook actions and `registerMainProcessIpc`, also used by `portalBootstrap.ts` | Much application behavior is already shared. Browser execution depends on Electron/filesystem aliases and mock host objects; trace save/edit/load outcomes through these adapters. |
| Host dialogs and menus | Electron host modules, portal menu and local bridge, shared codebook session actions | Slice 5 removes duplicate Close resets and shares edit flush, confirmation, full reset, and language-state publication for Close/New. Native auxiliary-window closing remains a host capability. |
| Browser filesystem | `fsMock.ts`, WebR file synchronization, and build aliases | Existing architecture check flags the Node `events` import even though the browser builder replaces it. This is an existing check failure, not established evidence of a browser crash. |
| Build pipeline | `package.json` common build followed by portal bundling | Unplanned but done: web builds now reuse `npm run build`. Previously their independent `tsc` step overwrote Electron's bundled sandbox preloads with relative CommonJS imports, breaking subsequent native startup until a desktop rebuild. |

## Slice 1: common utilities

Disagreements found before consolidation:

- Native `asInteger('42')` returned `NaN`; browser returned `42`.
- Browser treated the extensionless filename `sav` as extension `sav`.
- Browser negated membership for absent/empty inputs while native explicitly
  returned false for those inputs. Retain the native guard policy in the shared
  implementation.
- Text measurement had different font normalization and canvas fallback paths.
- Native `notNull` declared a type predicate for `null` despite returning true
  for non-null values. Its shared predicate now reflects the runtime behavior.

The common implementation preserves strict finite decimal coercion, adopts the
complete native text-measurement path, and examines only the final filename
segment for both Windows and POSIX paths. Both host surfaces retain their public
exports. Native file staging remains exclusive/atomic; browser staging remains
under `/virtual/` for WebR synchronization.

## Slice 1 verification and limitations

Completed for this slice:

- `npm test`: 281 passed, none failed or skipped. New tests assert common
  implementation identity through both public host surfaces and verify numeric,
  extension, missing-value, boolean, and text-fallback outcomes.
- ESLint on the three changed utility modules and `git diff --check`: passed.
- Fresh web build with release VFS refresh: passed using DDIwR 0.22.
- Existing web SAV load and picker smoke: passed using installed Chrome through
  a temporary launcher override. The default Playwright headless-shell executable
  is absent; no checked-in smoke code was changed to work around that setup.
- Electron renderer-hardening smoke directly after the web build, without a
  desktop rebuild: passed.
- Native R SAV smoke directly after the web build, run in isolation: passed,
  including durable staging and non-weight metadata convergence for B8/B9.

No commit, deployment, release, or full deduplication claim is part of this
checkpoint.

The build-order defect was reproduced: the SAV Electron smoke timed out at
renderer readiness immediately after a web build; the same smoke passed after
`npm run build` restored bundled preloads. The final fixed sequence ran the web
build followed directly by native smokes, without an intervening desktop build.

Observed limitations, retained rather than hidden by passing reruns:

- The native SAV smoke timed out waiting for B8/B9 metadata convergence when
  run concurrently with renderer-hardening. It passed when repeated alone.
  The cause is not established; concurrent smoke reliability remains open.
- The native SAV harness logs missing `get-document-language` and
  `get-dataset-content` handlers even in passing runs. Full startup coverage
  cannot be inferred from its selected assertions.
- The web smoke logs an unattributed HTTP 404 and runtime warnings, but no
  `pageerror`. Its assertions cover loading/navigation and the picker, not a
  complete metadata edit/save/reopen cycle.

The preceding reliability assessment also identified a save/reopen smoke that
does not assert preservation of the edited label, release workflows that do not
run the full regression suite, and existing lint / architecture-check failures.
Those remain open under the file-workflow and verification items above.

## Slice 1 closeout

- Done: item 2, with the verification listed above.
- Unplanned but done: build-order defect corrected through the common build.
- Still open: items 1, 3, and 4 remain partial as recorded in the backlog.
- Deferred: none newly deferred.
- Next: item 3, extracting one translation implementation behind native and
  browser dictionary/bridge adapters, with explicit fallback and interpolation
  checks before continuing to backend and file-workflow consolidation.

## Slice 2: translation

`src/i18n/translator.ts` owns locale normalization, requested/base/English/key
fallback, interpolation, local locale state, and DOM text/attribute translation.
Both `src/i18n/index.ts` and `src/renderer/main/browserI18n.ts` instantiate that
same translator. The adapters own filesystem versus bundled dictionary access
and browser-to-host language notifications. Local language events use `init`
rather than `setLocale`, so they do not echo a change request back to the host.
The sandbox preload imports common interpolation instead of maintaining a third
copy.

Disagreements and defects corrected in this slice:

- With locale `ro-RO`, native `t('pdf.contents')` returned `Cuprins` while the
  browser remained in English and returned `Contents`. Case, whitespace, and
  underscore variants now normalize consistently and fall back to the base
  language; unknown languages fall back to English instead of the previous UI
  language.
- Inserting `$&` previously left the original `{packages}` placeholder in a
  translated message. Inserted values are now literal, placeholder names do not
  become regular expressions, and placeholders introduced by values are not
  recursively expanded.
- Native dictionary caches used only the language as identity, permitting
  dictionaries loaded from different source directories to leak into each other.
  Cache entries now use the resolved source file. An explicit initialization
  directory remains the active source; per-call directory overrides do not
  replace it.
- Own-property checks prevent missing keys such as `toString` from returning
  inherited object members. Empty translations are preserved, invalid non-string
  entries fall through, and text/attribute translation uses the same rule on both
  hosts. Attribute mappings accept surrounding whitespace.

### Slice 2 verification

- `npm test`: 288 passed, none failed or skipped. Coverage compares every shipped
  dictionary key through both real adapters, explicit versus interface locale,
  regional/unknown fallback, literal interpolation, source-directory isolation,
  and one-way host event handling.
- ESLint on all four changed translation/preload modules: passed.
- `npm run i18n:check`: passed; no dictionary contents changed.
- Fresh web build and release VFS refresh: passed. The real WebR SAV smoke
  switched Romanian/English through the language menu, checked translated text
  and attributes, then opened the picker. The existing installed-Chrome launcher
  override was used; the absent default Playwright executable remains an
  environment limitation.
- Electron renderer-hardening directly after the web build, without a native
  rebuild: passed. It checks regional/underscore/case locale input, translated
  text and attributes, literal sandbox interpolation, and preservation of
  focused editor selection across the locale change.
- Electron auxiliary-window smoke: passed for About and picker creation,
  lifecycle, and startup.
- `git diff --check`: passed.

Slice 1's observed smoke limitations, the unattributed web 404/runtime warnings,
the incomplete save/reopen assertion, and the existing whole-repository lint /
architecture-check failures remain open. This slice does not establish full
native/WebR or shipped-artifact parity.

### Slice 2 closeout

- Done: common translation implementation under item 3 and the slice 2 product
  verification above; item 2 remains done.
- Still open: items 1, 3, and 4 remain partial as recorded above.
- Deferred: none newly deferred.
- Next: compare settings behavior under item 3, then proceed to backend and
  file-workflow consolidation.

## Slice 3: settings and R command contracts

`src/modules/settingsStore.ts` owns JSON value encoding/decoding, absent or corrupt
read handling, explicit removal through `undefined`, and propagation of write
errors. Native owns atomic JSON-file replacement; browser owns per-key localStorage
access. Both adapters retain their existing persistence formats. Adapter factories
allow real file operations and simulated browser storage failures to be checked
without touching personal preferences.

Defects and disagreements corrected:

- Browser writes swallowed quota, security, and serialization errors, allowing
  the interface to report a preference change that would disappear on restart.
  Write errors now reach callers. The language and tree-label menus report the
  failure and publish the new state only after a successful write.
- Browser startup previously rewrote default preferences while constructing the
  menu. It now applies saved/default values without writing them, so unavailable
  storage does not prevent startup.
- A valid JSON native settings file containing `null`, an array, or a scalar was
  treated as a settings record. Writes could throw or disappear when serialized.
  Invalid root shapes now recover to an empty record. Own keys, including
  `__proto__`, are preserved as data rather than changing the object's prototype.
- Both R adapters duplicated the encoding of ordinary and typed metadata calls.
  `rUtils.ts` now constructs them in one place; requests that cannot be JSON
  encoded fail before evaluation.
- The shared decoder previously treated `{}`, arrays, and missing/non-boolean
  `ok` values as success. The R helpers inspected in `src/library/R/utils.R`
  return explicit boolean envelopes. The decoder now requires that contract,
  retains legitimate null/no-result success, and preserves R failure messages.

File synchronization, runtime transport, initialization, queues, and binary
payload handling remain in their host adapters. The injected web runner and HTTP
backend have separate transport contracts and are not consolidated in this slice.

Unplanned but done: removed an existing unused catch binding in the touched WebR
adapter so its focused lint check passes; directory-exists behavior is unchanged.

### Slice 3 verification

- `npm test`: 296 passed, none failed or skipped. New coverage exercises the
  real settings adapters with temporary files and injected browser storage,
  legacy formats, corrupt root shapes, own keys, JSON values, removal, reopening,
  serialization failures, and storage failures. Command checks cover literal
  content, return flags, invalid envelopes, and WebR queue recovery after a
  malformed reply or unserializable request.
- ESLint on all seven changed settings/backend/menu modules, script syntax,
  and `git diff --check`: passed.
- Fresh web build and DDIwR 0.22 release VFS refresh: passed. In installed Chrome,
  a simulated localStorage quota failure displayed an error and retained both
  the saved English preference and menu selection. A subsequent successful
  Romanian change survived a page reload. English restoration, actual WebR SAV
  loading, text/attribute translation, and the picker passed afterward, with no
  uncaught `pageerror`.
- The first browser attempts stopped at selecting the already-selected English
  menu entry. Its CSS check mark contributes to its accessible name. The smoke
  now accounts for that mark and waits for renderer/menu readiness; the final
  full run passed. This was a test selector defect, not a demonstrated settings
  persistence failure.
- Native R SAV smoke directly after the web build, without a desktop rebuild:
  passed. The actual R worker preserved quotes, backslashes, newline/tab,
  Romanian text, dollars, and braces; return suppression produced a successful
  null result; an intentional R error produced a failure with its message.
  Typed metadata requests, durable SAV staging, and B8/B9 renderer convergence
  also passed. This run was isolated from other Electron smokes.

The existing unattributed browser 404/runtime warnings and missing native
smoke IPC handlers remain visible in the logs. Save/reopen preservation,
concurrent smoke reliability, whole-repository lint/architecture failures,
binary-transfer/scheduling parity, and release regression gates remain open.
No commit, deployment, or application-wide stability claim was made.

### Slice 3 closeout

- Done: common settings policy and R command construction/response validation
  under item 3, with the unit and consumer verification above. Item 2 remains
  done.
- Unplanned but done: existing unused WebR catch binding removed.
- Still open: items 1, 3, and 4 remain partial as recorded in the same backlog.
- Deferred: none newly deferred.
- Next: item 3, trace native/browser file loading, saving, and reopening; first
  strengthen the existing round-trip smoke to assert that its edited label
  survives, then consolidate any duplicated application decisions found.

## Slice 4: save preparation and file-adapter contracts

The load/save application actions and XML exporter were already shared. This
slice found failures at the browser adapters that replaced native capabilities:

- The virtual writable stream ignored the callbacks awaited by the common
  atomic exporter. Running the unchanged exporter against the pre-slice adapter
  left its write promise unresolved and produced no final file. Browser streams
  now complete write/end callbacks, combine UTF-8 and binary chunks safely,
  support destruction/close, and reject exclusive overwrites.
- Export publication uses a temporary file followed by rename. The browser
  download/host-save hook observed only direct writes to `/virtual/export.xml`,
  so it missed the shared exporter's atomic publication. Renames now notify
  the same hook only after the complete destination is available.
- Browser Save supplied a no-op renderer edit flush. Both hosts now use
  `flushActiveDocumentEdit`: dispatch the active control's change/blur and wait
  for pending owned application mutations. A rejected unfinished mutation
  aborts export. Electron invokes the same renderer function through its sandbox
  bridge; the portal calls it directly through an injected capability.
- Ordinary browser saves now await the same export-completion boundary already
  used for configured host persistence. Failures restore dirty state and reach
  the menu's existing error handler.
- Temporary filenames used `process.pid` in the shared exporter/import staging
  code. The browser Save check exposed `process is not defined`. Both paths now
  use one portable staging-name helper without Node builtins. Error reporting
  also tolerates the absence of a native process.
- Embedded-data helpers looked for/stored `dataset` in the attached helper
  environment, while conversion and normal editor operations used `.GlobalEnv`.
  The browser Save then failed reading an unwritten binary file. A separate R
  regression reproduced the old helper exporting a stale attached dataset in
  preference to the current one. The shared helpers now load, replace, clear,
  and export the editor's canonical dataset; replacement clears the former
  binding. WebR treats an explicitly absent dataset as a successful empty stream,
  matching native behavior, instead of trying to read a nonexistent file.
- Immediate native XML Save could fail with `shadow-not-ready` before delayed
  indexing started. The common save preparation now waits for scheduled index
  work before checking and hydrating XML fragments.
- Loading a new file retained the old XML index until the replacement indexing
  job began. Readers could combine old byte offsets with the new source and
  cache a blank selected-language label. The shared session commit now clears
  that index before publishing the new source; changing an index invalidates
  its language projections. The native application readback passed after this
  correction.

`codebookSave.ts` also maintained two copies of the loaded-document check,
fragment preparation, and language validation for path versus FileStorage
saves. Both now call one preparation function before destination-specific writes.
Native file paths, browser downloads/file handles, and configured HTTP saves
remain host-specific capabilities.

The strengthened native round-trip smoke initially failed: its edited label
reopened as the original value. That harness called the R-only edit method,
bypassing the actual editor route's XML fragment/override synchronization. This
is a false-positive test defect, not evidence that the production editor route
lost that edit. The smoke now invokes the real variable-update IPC route and
application Save, checks action results and dirty state, and requires exact
label preservation after reopening.

The native check also now reads the editor's language-aware IPC metadata surface
after the replacement index is available. An embedded dataset's default label
is not a substitute for the selected-language XML label. The check records that
language and compares the same language before and after reopening.

Unplanned but done: explicitly marked three intentionally unused parameters in
the touched virtual filesystem adapter, clearing its pre-existing lint errors
without changing those capabilities.

### Slice 4 verification

- `npm test`: 308 passed, none failed or skipped. Added coverage executes the
  real common atomic writer against the browser filesystem, verifies final
  publication and destination preservation on failure, checks export completion
  errors/recovery, and exercises active-edit waiting, refused edits, XML-index
  readiness, and projection invalidation across files. Existing path and
  FileStorage save tests consume the same preparation policy.
- Native bundled R: `R-runtime/bin/R --vanilla --slave -f tests/embedded-dataset-roundtrip.R`
  passed for full data-frame identity, Unicode, missing values, binary/base64
  export and replacement, absent data, and clearing stale state. The same test
  against the pre-slice `utils.R` failed because it exported the stale attached
  dataset instead of the current data frame.
- Focused ESLint on all 17 changed implementation modules, smoke script syntax,
  and `git diff --check`: passed.
- Whole-repository lint was rerun: four existing errors remain in `dataEditor.ts`,
  `portalAuxiliaryWindows.ts`, and `portalIpcBridge.ts`, plus the existing flat
  configuration warning in `portalServiceWorker.js`.
- Architecture report: no Electron imports outside approved paths; the existing
  `fsMock.ts` Node `events` import remains the sole portability finding. The new
  staging-name helper has no Node builtin dependency.
- Fresh browser build and release VFS refresh: passed with DDIwR 0.22, using the
  installed-Chrome launcher. Actual WebR SAV import, preference failure/reload,
  translation, active label edit, application Save, download, XML reopen, and
  picker passed. The reopened label exactly retained Romanian text, ampersand,
  angle brackets, and quotes. Dataset dimensions and a five-row/three-column
  observation sample matched before/after. No uncaught `pageerror` occurred.
- Native XML application round trip directly after the final web build, without
  a desktop rebuild: passed for all 385 variable names, the exact selected-
  language label through the real editor IPC route, clean state after Save,
  and identical dimensions/sample observations after reopen.
- Native SAV renderer smoke, run separately afterward: passed for conversion,
  literal R command content, failure envelopes, durable import staging, and
  B8/B9 metadata convergence. No native smokes ran concurrently.

The expanded browser test initially needed to wait for the actual `xmlcodebook`
load event rather than accepting the old visible tree as proof of a completed
reopen. It also returns from the Variables view to the document tree before
checking the picker. Those harness corrections preserve meaningful assertions;
the production save/index/dataset failures above were separately reproduced.

Remaining limits: sample observations are checked through the product; the
separate R fixture checks its complete small data frame. This is not an exhaustive
comparison of every observation, metadata field, or document language in the
ESS fixture. Native harness logs still include missing document-language,
dataset-content, and fragment-priming handlers, while browser logs retain the
unattributed 404 and WebR warnings. Download-mode browser Save was exercised;
real file-handle permissions, configured HTTP persistence end to end, release
artifacts, and concurrent operations remain open.
No commit, deployment, or application-wide stability claim was made.

### Slice 4 closeout

- Done: common renderer edit flush and save preparation, portable staging names,
  virtual stream/publication fixes, canonical R embedded-data state, XML-index
  readiness/invalidation fixes, and meaningful native/WebR save-reopen checks.
  Item 2 remains done.
- Unplanned but done: existing unused virtual-filesystem parameters marked
  explicitly; temporary round-trip outputs now clean up on harness exit.
- Still open: items 1, 3, and 4 remain partial in the original backlog. Shared
  Close/New/failed-load/cancellation behavior and broader transport/lifecycle
  parity still need tracing; the release regression gate and existing lint /
  architecture findings remain open.
- Deferred: none newly deferred.
- Next: item 3, consolidate document Close/reset decisions and check that
  cancelled or failed file actions preserve the current document, pending work,
  and unsaved changes; then return to the remaining verification/release gaps.


## Slice 5: Close/New reset and cancellation

Both File menus now call the same `closeCodebook` session action. Close and New
share a complete reset contract in `codebookSession.ts`; their only document
state difference is a null document versus an empty `codeBook` root. Host menus
retain native auxiliary-window closing and native/browser notification delivery.

Defects corrected:

- Native Close omitted the fragment-store directory/order, data-description
  change flag, full language profile, background-index cancellation, and R data.
  Browser Close additionally retained document languages. Both now use the same
  full reset and publish language/document state only after it completes.
- New and Close could decide whether to ask about unsaved changes before a
  focused inline edit committed. The shared confirmation path flushes and waits
  for edits first, and is also consumed by Load. Cancelling Close/New retains
  the newly committed draft, dirty state, observations, paths, languages,
  fragment store, and index. Flush failures prevent replacement.
- Reset now clears R through the existing shared empty embedded-data command,
  waits for cancelled background indexing to settle, then clears application
  state. A rejected clear command does not publish a reset or cancel the old
  index; this is not a guarantee that an ambiguous transport failure leaves R
  untouched.
- A failed durable import copy previously cancelled the current index before
  touching the backend. Cancellation now happens only after the copy succeeds.
- An index job cancelled during a fragment read or persistence operation could
  continue caching or publishing results after reset. Guards after both waits
  stop that late publication.

Unplanned but done: the browser save/reopen regression exposed quote conversion
in the shared R metadata projection. DDIwR prepares normalized XML-oriented
annotations, changing double quotes, surrounding whitespace, and backslashes.
`mp_get_metadata_projection` now restores annotation labels from the actual
stored dataset using the projection's output positions. It retains the ABI,
column ordering, and other fields. This repository owns the adaptation; no
DDIwR source or published VFS bytes were changed. The earlier slice 4 passing
browser run did not establish fidelity through this unlocalized annotation path.

### Slice 5 verification

- `npm test`, followed by the complete unit suite against the final fresh build:
  318 passed, none failed, skipped, or cancelled. New regressions cover the two
  reset outcomes, cancellation after an active edit, edit-flush failures, backend
  clear failures, waiting for background work, late fragment reads, and failed
  durable import copies.
- Bundled R `tests/metadata-projection-labels.R`: the label assertion failed
  before the adaptation and passed afterward. It checks exact Romanian text,
  quotes, whitespace, backslashes, newline/tab characters, requested column
  order, absent labels, empty selections, and absent data. The existing embedded
  dataset replacement/export/clearing R regression also passed.
- Focused lint on all nine changed TypeScript implementation modules, all five
  touched smoke scripts' syntax, and `git diff --check`: passed.
- Fresh browser build/DDIwR 0.22 VFS and installed Chrome: SAV load, settings
  failure/reload, translation, exact quoted-label edit/Save/download/reopen,
  dimensions/sample observations, picker creation/closing, cancelled Close/New
  with a focused draft, accepted Close, empty language state, and clean New all
  passed. No uncaught `pageerror` occurred.
- Native XML application/menu smoke directly after the final web build, without
  a desktop rebuild: exact selected-language save/reopen, all 385 variable names,
  sampled observations, cancelled Close/New with a focused edit, accepted Close,
  complete application reset, absence of the global R dataset, and empty New
  passed.
- Native SAV renderer smoke, run separately afterward: conversion, literal R
  commands/failure envelopes, durable staging, and B8/B9 convergence passed.
  No native smoke jobs ran concurrently.

The browser reset extension initially left its preceding picker open, then
waited for a click evaluation before dismissing a blocking confirmation. The
harness now closes the real picker and handles the confirmation while the click
is in progress. These harness corrections did not weaken assertions.

Remaining limits and new evidence:

- Later parse/conversion/descriptor/shadow setup failures can leave the old
  application document visible after changing or clearing R state. Complete
  rollback, including unsaved dataset edits and interrupted indexing, is still
  open. Only cancellation and the early copy failure are covered here.
- Browser background shadow rebuilding logs `promises.stat is not a function`.
  The filesystem adapter lacks capabilities required by the shared rebuild
  path. The verified Save writer succeeds, but this background path needs a
  complete capability check and native/WebR verification.
- The expanded native Variables checks also log an incomplete metadata batch
  for variables beyond the edited row. Existing missing native harness handlers,
  the browser 404/runtime warnings, repository lint/architecture findings,
  concurrent-operation coverage, persistence permissions, and release regression
  gates remain open. Passing selected checks is not a full-interface assertion.

### Slice 5 closeout

- Done: shared Close/New reset and pre-confirmation edit flush, cancellation and
  early copy-failure preservation, background cancellation guards, and the
  verification above. Item 2 remains done.
- Unplanned but done: exact stored labels restored in shared R metadata
  annotations after the expanded browser regression reproduced normalization.
- Still open: items 1, 3, and 4 remain partial in the original backlog, including
  complete failed-load rollback, browser shadow-rebuild adapter capabilities,
  broader transport/lifecycle parity, and the previously recorded release/check
  gaps.
- Deferred: none newly deferred.
- Next: item 3, make failed loads preserve the previous R dataset and document
  together, including unsaved edits and indexing; then return to the browser
  shadow-rebuild capability gap and the remaining verification/release backlog.

No commit, deployment, or application-wide stability claim was made.


## Slice 6: preserve the current session after a failed replacement

The shared file/menu load action now pauses the existing background index,
waits for its active fragment/R work, and captures the current serialized
R dataset and its origin through the existing binary backend adapters. The
checkpoint owns its bytes outside R, so a reconnect/restart cannot discard
unsaved labels, observations, or missing-value attributes. It also represents
an absent dataset explicitly. Both native and WebR consume this policy.

A failed parse, conversion, descriptor build, or new shadow/fragment preparation
restores that checkpoint before reporting the load error. The previous
application document, dirty state, languages, Save target, overrides and index
remain in place. The existing index resumes at its cursor rather than reparsing
and reapplying the original source over unsaved edits. Buffered variable signals
now use the latest XML override at the time of their R update.

Successful shadow preparation precedes cancellation of the old index and
publication of the replacement. If restoring R itself fails, the checkpoint
and index pause remain retained. Shared R command/export entry points retry that
recovery before doing ordinary work; they do not reload the original file over
unsaved edits. Concurrent recovery requests share one restore. Normal document
actions reject overlaps, and the inner loader also rejects overlapping loads.

Unplanned but done:

- Corrupt nonempty embedded data was treated as a successful empty-data load by
  the shared R helper. A failing regression reproduced this behavior. Base64,
  base64-file, and binary-file readers now report decoding/deserialization
  failures without clearing the current dataset. Explicit empty data still
  clears it. The structured command envelope reports the error to both adapters.
- Abandoned shadow/fragment preparation now cleans its own resources. Unique
  shadow names prevent a same-millisecond collision from deleting an existing
  session's resources during cleanup.

### Slice 6 verification

- Complete unit suite against the final fresh web/common build: 335 passed,
  none failed, skipped, or cancelled. Added regressions cover owned/reusable
  checkpoint bytes, origin/absent-data restoration, failed/concurrent recovery,
  transport failures, all load failure stages above, failed retries after a
  restart, overlapping loads, pause/drain/resume without replay, buffered edited
  labels, and abandoned-resource cleanup preserving old files.
- Bundled R: corrupt embedded data regression failed before the change and
  passed afterward. Existing embedded-data replacement/export/clearing and
  literal metadata-label projection regressions passed too.
- Fresh browser build with DDIwR 0.22 and installed Chrome: actual File → Load
  rejected plain-text XML and corrupt embedded data after real label/cell edits.
  Both failures retained document/language state, dimensions, the five-row,
  twelve-column sample, exact quoted Romanian label and edited B8 observation.
  A second discard confirmation established that the first failed load retained
  dirty state; neither failed load published a replacement document. Subsequent
  actual Save/download/reopen preserved the edited sample and exact label.
  Settings, translation, picker, and Close/New regressions also passed. No
  uncaught page error occurred.
- Native XML application smoke directly after that web build, without a desktop
  rebuild: the same rejected-input cases retained document identity, dirty
  state, languages, Save destination, exact quoted label and an observation
  edited through the real dataset-editor IPC route. Subsequent Save/reopen
  preserved all 385 variable names, dataset dimensions, the five-row,
  three-column sample and the edited cell. Close/New regressions passed.
- Native SAV smoke, run separately after the XML smoke: foreign import,
  literal command/failure envelopes, durable staging and B8/B9 metadata
  convergence passed. Native smoke jobs ran serially.
- Focused lint on all eight changed TypeScript implementation modules, both
  changed smoke scripts' syntax, and `git diff --check`: passed.

The expanded native sample initially failed before the rollback assertions:
formatting labelled columns raises `<haven_labelled_spss> -
<haven_labelled_spss> is not permitted`. Even a separate B8 content read failed.
The final smoke retains the prior three-column sample and edits an observation
within it, while keeping the B8 label assertion. This verifies rollback without
claiming that the wider dataset reader works. These failed runs are evidence of
an open application defect, not discarded evidence.

Remaining limits and newly identified gaps:

- Native UI content requests still log labelled arithmetic/conversion errors;
  browser UI requests log invalid `na_range` metadata. Selected content probes
  passing do not establish all-column dataset-editor correctness.
- Browser background shadow rebuilding still lacks `promises.stat`. Native
  incomplete metadata batches and missing harness handlers, browser 404/runtime
  warnings, and prior lint/architecture and release findings remain open.
- The incremental XML parser assigns `codeBook` as the root name at finish and
  does not establish strict root/tag validation. The rejected XML fixture here
  is plain text with no root; this is not an XML conformance claim. Wrong roots,
  truncated/mismatched tags and publication of malformed input need a separate
  bounded slice with explicit fixtures.
- This transaction covers the real file/menu action used by both apps. The
  separate storage/stream loading entry points, arbitrary concurrent renderer
  requests, PDF export overlaps and exceptions during publication itself are
  not all coordinated by it. The existing retry policy also restarts for some
  deterministic corrupt-data errors.
- Checkpoints consume memory proportional to the serialized dataset, are scoped
  to dataset/origin rather than arbitrary R workspace state, and do not survive
  process exit. Crash recovery, persistence permissions, shipped installers and
  full observation/field/runtime parity remain unverified.

### Slice 6 closeout

- Done: shared failed-file-load dataset recovery, index pause/resume, pending
  recovery guards, preparation cleanup and the verification above. Item 2
  remains done.
- Unplanned but done: corrupt embedded data now reports failure; unique shadow
  paths protect existing resources during failed preparation cleanup.
- Still open: items 1, 3 and 4 remain partial in the original backlog. Remaining
  gaps are recorded above and in prior slices.
- Deferred: none newly deferred.
- Next: item 3, complete the browser filesystem capabilities required by shared
  background shadow rebuilding and verify the real native/WebR rebuild path;
  then strict XML rejection and labelled-data reader failures, followed by the
  remaining transport/lifecycle and release verification backlog.

No commit, deployment, or application-wide stability claim was made.


## Local embedded DDIwR version audit

Deduplication work paused at the user's request to check the local embedded R
package version. Verified 2026-10-07 through the actual native backend process
and a real Chrome/WebR process mounting the currently built VFS:

| Runtime | Actual DDIwR | R | Package source date |
| --- | --- | --- | --- |
| Local app native backend, `R-runtime/bin/R` | 0.22 from this checkout's `R-runtime/library/DDIwR` | 4.6.1 | 2026-09-20 16:02:04 UTC |
| Current browser package VFS | 0.22 | 4.6.0 | 2026-09-20 16:02:04 UTC |

All 166 namespace R functions have identical SHA-256 hashes of their deparsed
arguments and bodies. This establishes matching R implementation text; compiled
native/WebAssembly libraries and runtime semantics remain separate. There is no
local DDIwR version mismatch in the inspected checkout.

Verification correction: launching `R-runtime/bin/Rscript` directly on this Mac
selected the system R home/user library. The actual app uses the bundled `R`
launcher, which isolates the bundled runtime/library. All three R regressions
were rerun successfully using `R-runtime/bin/R --vanilla --slave -f`:
`tests/dataset-load-failure.R`, `tests/embedded-dataset-roundtrip.R`, and
`tests/metadata-projection-labels.R`. Earlier direct-Rscript checks alone should
not be interpreted as proof of bundled-runtime execution.

A separate mismatch was found outside the user's clarified local scope:
`/Applications/MetadataPublisher.app` and the downloaded release portable-R
Apple-Silicon archive contain DDIwR 0.21. The installed app and published release
assets were not modified. Packaging currently downloads the older release
archive; a future installer refresh must address that producer/consumer boundary
and validate the exact resulting installer.

The original backlog and slice 6 next action remain unchanged and paused.

## Published Apple Silicon runtime correction

At the user's request, corrected the published portable-R Apple Silicon archive
on 2026-10-07. The September 20 local rebuild had never been uploaded: the
release still held the September 13 archive with DDIwR 0.21. Replaced only
`darwin-arm64.tar.gz` on `dusadrian/binaries`, release tag `R_Portable`, with the
verified local R 4.6.1 / DDIwR 0.22 rebuild. The release notes now distinguish
this replacement from the original four-platform build.

- Previous archive SHA-256:
  `53b8e8a208bcc4140ce985910eb3a59494f7acd90dc474fd0ec534806ec3d7ba`.
- Corrected archive SHA-256, also confirmed by GitHub's uploaded-asset digest:
  `dd4cabff9f688bc900ea806db2e8163a06bbea23ade872c6d5387ab65cb2ce9c`.
- Fresh extraction passed the runtime version and columnar metadata API check.
  Its entire installed DDIwR directory matched the local app runtime.
- Real SPSS import passed with 1,846 rows and 385 variables; the ESS RDS
  columnar identity projection passed for all 345 variables.
- Dataset load failure, embedded dataset round-trip, and metadata projection
  label/order regressions passed using the extracted runtime's `bin/R` launcher.
- The existing runtime-staging regression tests passed (5 tests), including
  rejecting DDIwR 0.21 without replacing a working local runtime.
- `npm run prepare:r-portable` downloaded the corrected published asset and
  successfully staged DDIwR 0.22 after validating the extracted and relocated
  runtime copies.

The other platform archives and existing application installers were not
rebuilt. The local runtime validation/staging changes remain uncommitted;
the GitHub consumer repository does not yet contain those packaging guards.
The deduplication backlog remains paused.
