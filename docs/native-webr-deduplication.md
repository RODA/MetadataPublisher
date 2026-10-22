# Native and WebR deduplication

Checkpoint: 2026-10-08. Older slices below retain their original evidence; the
cloud continuation and current limits are recorded in slices 7–14 and the release sections.

This pass starts with duplicated behavior across the native and WebR products.
Architecture completion and passing unit tests are not application-wide stability
claims. A runtime adapter may own storage, transport, or window capabilities;
application rules should have one implementation consumed by both products.

## Backlog

Keep these items and identifiers across follow-up slices.

| Item | Status | Scope |
| --- | --- | --- |
| 1. Map shared logic and runtime-specific replacements | done | Build aliases, host capabilities, settings/translation, command and binary transports, virtual filesystem, indexing, and document/file action entry points traced; ownership matrix in slice 9. |
| 2. Consolidate common utilities and correct disagreements | done | Both public host surfaces re-export the same 31 common utilities; focused regressions and product checks completed. |
| 3. Trace translation, settings, backend, and file-workflow duplication | done | Shared translation/settings policy, R contracts, dataset rollback, document/request boundaries, save/index preparation, session publication, XML markup/fragment readers, atomic stream writing and browser file-handle writing. Runtime transport and host capabilities remain adapters. |
| 4. Verify changed behavior through native and WebR paths, and record remaining gaps | partial | Shared regressions and native/WebR XML/SPSS workflows pass, including fixture cells/metadata, 50,000-row workflows, a 96 MiB checkpoint and interrupted-replacement recovery. Slice 12 verifies snapshot publication and both sides of completion on native ARM, Intel Mac under Rosetta and WebR. All four native 1.0.11 targets and actual delivery applications pass the bounded SPSS regression; Mac DMG/ZIPs are notarized, Windows setup/portable EXEs signed, and published bytes/updater checksums verified. Debian installation, desktop registration, installed-app workflows and removal now pass on hosted Ubuntu (slice 13). The Xfce launcher, real GTK Open/Save dialogs, cancellation and denied-write/retry/reopen paths pass on hosted Ubuntu (slice 14). Other desktop environments and Windows/macOS interactive permission/menu UI, arbitrary crash/autosave coverage and general production-scale bounds remain unverified; no deferrals or full-completion claim. |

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


## Cloud continuation: prerequisite resolved

The earlier pause is superseded. The refreshed official Linux portable archive at
`dusadrian/binaries`, release `R_Portable`, `linux-x86.tar.gz` was downloaded and
staged successfully on 2026-10-08. Its installed DDIwR reports 0.22 and passes
both the required-export check and a real columnar metadata capture/read/close.
The existing browser release VFS also reports 0.22. This uses the published Linux
runtime, not a substitute implementation or a CRAN availability assumption.

## Slice 7: shared files, XML and labelled data

The virtual filesystem now supplies asynchronous stat, owned byte snapshots,
normalized paths and readable/writable stream completion and cancellation used
by the unchanged application consumers. Its EventEmitter is browser portable.
Dropped files are staged under the directory passed by the shared load action;
the portal uses `/virtual/drops` and a `/virtual/userData` durable source. Previously
it staged elsewhere, missed the durable copy, and cleanup deleted the active
source before Save.

One shared UTF-8 fragment reader replaces two Node Buffer implementations. It
handles short reads and rejects unexpected EOF. Shadow rebuilding, XML export
and native binary staging consume one atomic stream writer, with filesystem
capabilities supplied by adapters. It owns transferred byte chunks, handles
asynchronous destination errors while the source is stalled, cancels failed
sources, waits for file close before rename and removes abandoned staging files.

Load, variable indexing and section export share entity/attribute/markup boundary
rules in `xmlMarkup.ts`. The load parser rejects wrong/multiple roots, truncated
or mismatched tags (including skipped sections), outside-root text, invalid or
duplicate attributes, and invalid/unknown entity references. CDATA retains literal
text. This is bounded well-formedness checking, not complete namespace, DTD,
encoding or XML-standard conformance validation.

The variable index now processes adjacent variables until the chunk is exhausted,
recognizes self-closing variables, ignores apparent tags in comments/CDATA, decodes
Unicode and entity-encoded names, and retains byte offsets. The former loop could
stop on a state transition without an offset change, or after 1,000 scans. Tests
read all 1,201 indexed variables through native and virtual filesystems. Prefixing
variable fragments also uses shared markup boundaries and preserves literal tags
inside CDATA/comments/processing instructions and quoted attributes.

The R reader uses plain values for labelled vector arithmetic/presentation and a
copy adapted for DDIwR metadata analysis. Valid unnamed SPSS missing ranges become
named ordered ranges; reversed/malformed ranges cannot break the whole batch.
The stored dataset remains unchanged by reads. Tests cover numeric, factor,
text, haven/vctrs and declared columns, ordinary NA, sentinel/range missingness,
row/column windows, empty windows, descriptions and metadata/statistics. Shared
IPC normalizes scalar column/row results: a one-row text request previously read
only its first character because JSON auto-unboxed the vector.

## Slice 8: transactions and transport

Both applications use one document action boundary for Load, New, Close, Save,
Save As and supported PDF export. Registered document IPC requests are tracked;
action preparation pauses new document requests and drains accepted requests.
Renderer edits flush before this boundary. Settings and unrelated layout routes
remain available. Index work is paused/drained before dataset checkpoints and
resumes at its cursor following a failed replacement.

File and stream/storage loaders share dataset/origin rollback policy. The direct
load layer rejects overlapping loads; the application coordinator additionally
owns session publication and renderer requests. Checkpoint origin uses a typed
command, so HTTP backends need no arbitrary-R escape hatch. Origin-write failures
are load failures. Only recoverable transport/runtime failures trigger reconnect;
malformed XML or corrupt gzip/base64 no longer restart a healthy runtime.

Session setters are staged before old resources are cancelled. Failed preparation
restores the prior store without publishing intermediate fields or stopping its
index. After the asynchronous drain, the prepared state and deferred index/cache
effects publish together. Observer exceptions are reported without turning an
already-published session into a failed replacement. Close/New also use dataset
rollback. Native Save-before-replacement runs within the accepted action rather
than entering its lock recursively.

Save and PDF share index readiness. Save retains its document/request boundary
until the browser file handle or HTTP host acknowledges the destination. A failed
acknowledgment preserves dirty state. Ordinary portal Save exports to the same
virtual publication target as Save As, so its completion hook cannot be missed.
The portal bridge and alternate browser storage adapter share one file-handle
writer. Failed streams abort rather than close/commit partial output; denied
writes propagate without a silent download fallback.

WebR initialization is serialized across generations, and stale initialized cores
are closed. Ordinary calls and binary loads/exports share one queue; old work
cannot write to or clean up a replacement runtime. Binary transfers own their
bytes. WebR startup and VFS preparation enforce the same minimum package contract
as native staging/packaging. HTTP metadata and binary-load responses use the
shared strict envelope decoder, preserving legitimate null successes and rejecting
malformed success envelopes.

Unplanned but done: broader foreign Save/reopen assertions exposed unstable IDs.
DDIwR generates missing IDs for the life of a metadata sweep; the application's
imported dataset did not retain them, so recreating a sweep or reopening an export
could change a variable's identity. Foreign import and new-column creation now
assign IDs once; metadata type conversion, cell editing and XML signal refresh preserve them. They
survive sweep recreation and the serialized Save/reopen payload. Metadata reads
still leave stored values and attributes unchanged. Numeric XML missing codes and
ranges remain numeric when applied to declared variables. The public fixture's
serialized formatting attributes agree with its XML descriptors, so background
metadata refresh does not change the intended comparison sample.

Unplanned but done: repeated native Save exposed stale index offsets after Save
overwrote the original XML. Indexing now reads an immutable session-owned source
snapshot. Successful Save separately records an atomic copy of the acknowledged
export for runtime reload. Failed exports or recovery-copy publication cannot
replace that last successful snapshot. Save destinations retain their existing
user-visible paths. The real native workflow checks repeated overwrites with
changed-size payloads and calls the production reloader after restarting R,
asserting that the latest successful Save is recovered. This does not establish
automatic recovery after application process exit or retention of unsaved edits.

## Slice 9: reproducible consumers, regression gates and ownership

`npm run verify:regressions` runs the common build and unit suite, whole-repository
lint, dictionary checks, architecture checks and four tests using the bundled R
launcher. The continuation suite passes 389 tests with none failed, skipped or cancelled.
All R checks pass, including literal labels, corrupt-data rollback, exact binary
round trips, labelled content/metadata and foreign identity persistence. The prior
lint and architecture failures are corrected; no checks or assertions were disabled.

`scripts/smoke-runtime-parity.js` launches the actual native application with its
complete IPC/menu composition and the actual browser portal with WebR. Public
four-row/five-column XML and Unicode SPSS fixtures replace personal ESS paths.
Only OS dialogs are substituted. It checks every raw/display/missing cell,
columns, row windows and single-row reads; every metadata field; each variable's
description/statistics; edited XML labels/cells; malformed-load rollback; Save and
reopen; foreign Save/reopen with stable IDs; native repeated Save, runtime reload,
PDF/cancellation/Save-before-New;
and browser HTTP acknowledgment/failure/overlap behavior. XML IDs are compared
literally. Separate foreign imports generate independent IDs, whose uniqueness
and preservation are asserted within each document; all other fields are compared
across hosts, before and after reopening.

The standalone browser run uses real origin-private FileSystemFileHandles to
verify write/close, denied writes preserving old bytes, dirty-state cancellation,
permission retry, reload and durable reopen. It substitutes the picker UI. There
are no uncaught page errors, missing production handlers or failed asset requests.
Intentional rejected loads/overlaps and the deliberate HTTP 500 remain visible
in diagnostics. WebR's gzip LazyFiles, successful initialization and PostMessage
channel notices remain recorded; they describe tested runtime capabilities rather
than suppressed errors.

The old smoke's concurrent timeout is not treated as a discarded passing rerun.
The new harness isolates user-data, temporary outputs and server ports; two native
workflow runs passed concurrently. Development updater checks run only for a
packaged application, removing an unrelated development update-network request.

All four release workflows now require the shared regression gate. Linux lanes
add full native/WebR parity before packaging. Windows/macOS lanes run native
workflows. Every lane also runs native workflows against its packaged executable,
following the existing packaged-security smoke. Local distribution dispatch runs
the same regression gate. These are checked-in gates; remote CI was not executed
from this cloud task and no release assets were uploaded.

A local Linux x64 AppImage was built, extracted and run through the native workflow
checks, including the bundled runtime and PDF resources. The exact artifact and
verification digest are retained locally; this does not establish macOS/Windows
installer behavior, signing, desktop integration, FUSE launching or sandbox security.
Cloud functional runs require `--no-sandbox` because the container has no configured
setuid helper. The release workflows retain their sandbox/security gates.

The cloud onboarding draft's install/start instructions now capture the verified
0.22 runtime, proxy/cache initialization, local Xvfb readiness, full regressions,
public parity fixtures and native/browser startup. A successful draft save does
not apply or publish configuration or prove restoration in a new task. No new
secret or service credential is required for this workflow.

### Final ownership map

| Responsibility | Shared owner | Adapter responsibility |
| --- | --- | --- |
| Utility, locale and settings decisions | `sharedUtils`, `translator`, `settingsStore` | Files/bundled dictionaries, file/localStorage persistence, host notifications |
| R request construction and replies | `rUtils`, `rCommands`, `R/utils.R` | Native worker/priority barriers, WebR generation/FIFO/FS, HTTP authentication and transport |
| Load/replacement, dirty state and reset | `codebookActions`, action modules, `datasetCheckpoint`, `documentOperations`, `codebookSession` | Dialogs, host window capabilities, durable file locations |
| XML markup, indexing and fragments | `xmlMarkup`, `xmlLoad`, `varXmlIndex`, `shadowXml`, `varFragmentStore` | Native or virtual byte access |
| Atomic filesystem and browser saves | `atomicStreamFile`, `atomicFileCopy`, `browserFileWriter`, shared save preparation | Filesystem publication, selected browser handle, configured HTTP host or download |
| Renderer edit flush and handlers | Shared renderer modules and `registerMainProcessIpc` | Electron preload/IPC or portal client bridge |
| PDF | Shared preparation/projection and native PDF action | Native Typst/font resources; browser PDF capability is not advertised |

## Slice 10: streamed checkpoints and interrupted replacement recovery

The original backlog remains: item 1 done, item 2 done, item 3 done, item 4 partial.
This continuation addresses item 4's recovery and scale gaps without replacing the
plan or treating the other target platforms as tested from Linux.

Dataset checkpoints now use a host-neutral byte-storage contract. Native R streams
to private temporary directories; WebR and HTTP browser clients use origin-private
files. Each recovery attempt reopens the snapshot. Successful replacement or
rollback releases it; failed restoration retains it for a later retry. Integrations
without browser file storage have an 8 MiB bounded memory fallback, which refuses
oversized replacement before changing the active dataset. Quota/permission errors
do not silently select an unbounded fallback. WebR binary loading appends owned
chunks into its runtime filesystem instead of collecting all chunks plus another
complete assembly buffer. WebR export and the runtime's own filesystem/data still
require memory proportional to their payload; this is not a universal memory bound.

Before accepted Load/New/Close replacement, the shared export pipeline captures the
current document, including unsaved cells, metadata and missing values, and records
dirty state, Save/export paths, import source and dataset origin. Native uses private
user-data files; standalone WebR uses origin-private files. A small pending record
publishes only after complete XML. Startup recovers an interrupted replacement
through the production loader and restores the recorded state. Completed operations
commit the recovery record before deletion, preventing a cleanup error from
resurrecting an older document. Invalid/missing records and failed restoration retain
their evidence; recovery failure prevents further destructive document actions.
The browser holds one Web Lock for this recovery store, so a second editor tab cannot
overwrite it. Embedded/remote workspaces keep their host's recovery ownership.

Real functional checks terminate Electron with SIGKILL after the pending record is
published, then launch a fresh process with the same user-data directory. Every
fixture cell, an unsaved Unicode label, dirty state and Save/export paths are restored.
The browser interrupts at the equivalent publication boundary by reloading the page,
then verifies unsaved cells/labels and checkpoint cleanup through real OPFS handles.
The prior transaction's byte-storage identity allows startup to remove its abandoned
checkpoint without touching another active session's file. These checks establish
recovery at that boundary; they do not establish continuous autosave, recovery from
every possible crash point, arbitrary R workspace persistence, or power-loss fsync
durability. Normal failed replacement still restores the exact binary dataset/origin.

Unplanned but done: the browser recovery comparison exposed a missing-code omission
in metadata XML. DDIwR emits labelled missing categories but omitted an unlabelled
sentinel. Background XML signal refresh could therefore erase that code. Projection
now writes these codes as `invalrng/item VALUE`, and shared XML signals combine items
with missing categories without inventing labels. R and JavaScript regressions retain
the codes and numeric missing ranges. The reproducible fixture represents them too.
An adjacent legacy `etChildren` typo was corrected to `getChildren`.

Additional scale evidence uses a seeded, generated 50,000-row/five-column fixture
with unique Unicode text, numeric, haven/vctrs and declared missing values. Actual
native and WebR consumers read first/middle/last windows, compare every metadata
field, edit the final observation and a label, then Save/reopen. Results match across
hosts. Native temporary storage also streams/reopens 96 MiB and checks every byte.
These are concrete tested sizes, not guarantees for arbitrary dataset size, hardware,
compression ratios or browser quotas. All fixture files remain public/generated;
no personal ESS paths or data are needed for the new gates.

### Remaining limits and closeout

- Done: items 1, 2 and 3, including the corrections above. Item 4's cloud checks
  and Linux artifact checks are completed, with the exact fixture scope recorded.
- Still open: item 4 remains partial. macOS/Windows artifacts and real OS picker
  permission UI need execution on their target systems. Recovery is established at
  the recorded interrupted-replacement boundary, with no continuous autosave or
  arbitrary R workspace/power-loss durability claim. General production-scale bounds
  and exhaustive foreign-format/observation coverage remain outside the tested sizes.
- Deferred: none. These limits have not been silently removed or approved away.
- Next: run the checked-in target-platform gates and installer checks, and address
  the remaining crash points and scale bounds before making a full-completion claim.

No percentage or application-wide stability claim is made. The deduplication
implementation and cloud-verifiable defects are resolved; the remaining limits
prevent declaring the overall backlog 100% complete.


## Slice 11: target-platform verification and explicit source builds

The original backlog remains: item 1 done, item 2 done, item 3 done, item 4 partial.
The read-only PR workflow runs the regression, real native consumer, unpacked
application security and packaged consumer gates on Ubuntu, macOS Intel and Windows.
Ubuntu additionally runs the full WebR parity and real browser recovery checks.
No release asset, installer signing or upstream runtime publication is performed.

Unplanned but done: private browser release assets need the repository's supplied
GitHub token even when public native archives can be downloaded anonymously. The
verification workflow uses its read-only `github.token`; no personal credential is
required. Bounded failure annotations preserve diagnostic output and failed exit
status when the cloud cannot retrieve GitHub Actions log archives.

The published macOS Intel and Windows runtime archives still contain DDIwR 0.21.
Default preparation correctly refuses them. Verification explicitly checks out
`dusadrian/DDIwR` at `973e8733101d16bc1dd2a7e53dd5f3d0881894a7` (0.22) and builds it
into the extracted staging runtime with `MP_R_PORTABLE_DDIWR_SOURCE`. Source package
identity/version, actual package loading, required APIs and runtime ownership remain
checked before atomic replacement. Compilation failure retains the working runtime.
Windows uses Rtools; macOS uses R's Makevars override to link against bundled libR,
rather than the archive's obsolete system-framework path. Build inputs are removed
before packaging. This does not refresh or upload the published upstream archives.

The same pinned source was compiled and API/metadata-tested in a separate Linux
runtime. All 390 unit tests, the shared build/lint/i18n/architecture gates and four
bundled-R regressions pass locally. The browser filesystem simulation now uses the
same `path-browserify` adapter as the real web bundle on every host, instead of
accidentally applying Windows path rules to its virtual POSIX paths.

The complete three-platform verification passed in
[run 37807692127](https://github.com/RODA/MetadataPublisher/actions/runs/37807692127)
at application/verification commit `00831b7`:

| Gate | Ubuntu 24.04 | macOS 15 Intel | Windows |
| --- | --- | --- | --- |
| Portable DDIwR 0.22 version/load/API contract | passed | passed (source build) | passed (source build) |
| 390 unit tests and bundled-R regressions | passed | passed | passed |
| Real native workflow, 50,000 rows, 96 MiB checkpoint and restart recovery | passed | passed | passed |
| Unpacked application build and packaged sandbox/security | passed | passed | passed |
| Packaged native workflow, scale and restart recovery | passed | passed | passed |
| Native/WebR full parity, browser persistence and reload recovery | passed | not run | not run |

The verified preparation steps now have one shared owner:
`.github/actions/prepare-runtime/action.yml`. Verification and all release jobs use
that composite action, preventing a verification-only source workaround from leaving
release preparation unable to satisfy the same contract. The jobs retain any supplied
portable-runtime token and otherwise use the repository's injected token. The signing/authentication
inputs are retained; retired `azure/login@v1` is updated to official Node 24
`v3.1.0`, whose OIDC inputs match. Signing and upstream asset publication have not
been executed by this task.
The PR's current checks also exercise the shared action on all three targets.

These are real target-platform executions of unsigned unpacked applications. They
cover the tested cells, metadata, Save/reopen, rollback, PDF, cancellation,
Save-before-New, scale and recovery boundary; they do not establish signed DMG/NSIS
installation, OS file-picker/permission UI, desktop integration or universal bounds.

### Slice 11 closeout

- Done: items 1, 2 and 3. Explicit source-build support, preserved staging/API
  guards, complete failure diagnostics and the browser-path regression correction.
- Still open: item 4's OS picker/permission UI, signed installer integration,
  additional crash boundaries and production-scale limits described above.
- Deferred: none.
- Next: complete signed installer/OS permission checks on interactive target
  systems and extend the recorded recovery/scale envelope before a full-completion
  claim. Automated target-platform results are available on the PR; these remaining
  limits have not been silently deferred.

## Packaged SPSS release gate (2026-10-22)

The user redirected the paused backlog to the installed Apple Silicon import
failure. The installed 1.0.9 application still contains DDIwR 0.21 and the older
metadata helpers. The checkout contains DDIwR 0.22 and the columnar metadata
implementation. A separate process using the installed R launcher and helpers
crashed in the SPSS reader on `~/_ESS9RO.sav`; the checkout's actual bundled R
imported 1,846 observations and 385 variables and returned the exact B8/B9 labels.
This establishes a stale/broken delivered runtime, but does not establish the
precise sequence behind the user's original blank UI.

The old native SAV smoke runs development code. The packaged security smoke
does not import data. Neither justified a functional release green light for
the installed artifact. Replacing the portable-R producer archive did not
replace that installed application.

The original backlog remains:

| Item | Status | Scope |
| --- | --- | --- |
| 1. Map shared logic and runtime-specific replacements | partial | Broader workflow tracing remains. |
| 2. Consolidate common utilities and correct disagreements | done | Existing shared utility implementation retained. |
| 3. Trace translation, settings, backend, and file-workflow duplication | partial | Existing completed slices retained; broader transport/filesystem/concurrency work remains. |
| 4. Verify changed behavior through native and WebR paths, and record remaining gaps | partial | This slice adds packaged SPSS import/save/reopen gates; wider cross-platform and release parity remains open. |

Implemented in this slice:

- A checked-in synthetic SPSS fixture, expected labels/types, actual values,
  declared missing values, category XML, and reproducible R generator. The ESS
  file remains local; only its small expected-metadata manifest is checked in.
- `smoke:packaged-import` executes the real packaged renderer and IPC using
  isolated settings. It dispatches DOM drops through both byte and file-URI
  paths; checks displayed labels/types, metadata/category XML and observations;
  leaves a label edit focused during application Save; and reopens the result
  in a fresh app process. The original observations and variable order must
  survive. The process proves R and DDIwR resolve inside that artifact.
- All existing native CI build lanes run the packaged import test before upload.
  Local builds also require it. The macOS gate mounts the exact DMG read-only
  and extracts the exact updater ZIP, runs the full test on each, verifies
  architecture/version/code agreement and updater checksums, and rejects
  unpaired artifacts. Local publication re-runs this gate after notarization,
  including any ZIP regeneration. An old report cannot substitute for execution.
- Version 1.0.10 distinguishes the replacement from installed 1.0.9.
- Unplanned but done: exclude `build/**` from ASAR packaging and assert its
  absence. The default packager otherwise included local test profiles/reports.

Reports, process logs, screenshots and saved roundtrip documents are retained
under ignored `build/release-verification/`. The first unsigned packaged pilot
passed all three launches. Unit tests passed (342); focused lint, workflow YAML
parsing and syntax checks passed. Final signed-artifact results are recorded
below when available.

Signed 1.0.10 verification:

- The unpacked app, read-only mounted DMG app and extracted updater ZIP app all
  passed the synthetic fixture, exact values/missingness, displayed metadata,
  category XML, active-edit Save and fresh-process reopen checks. DMG and ZIP
  application ASAR hashes agree; their ARM architecture and 1.0.10 versions
  agree with the updater channel. See `build/release-verification/macos-artifacts.json`.
- The exact local `~/_ESS9RO.sav` passed byte and URI drops, all 385 variable
  names/order, 1,846 observations, exact B8/B9 displayed labels/types and category
  XML, and preservation of the edited label and the first five observations of
  the first three columns after a fresh-process reopen. No renderer console
  errors were recorded. Evidence: `packaged-import-TdQHPq` below that directory.
  This does not assert every observation or every ESS metadata field.
- Packaged main/About/picker security checks passed. All 61 Mach-O binaries
  passed the Developer ID, hardened-runtime and timestamp audit.
- The old installed runtime was rejected by the runtime contract. Focused
  negative tests reject an altered updater ZIP and missing/mismatched upload
  pairs. A real packaged run with an intentionally wrong expected variable
  label also failed at the rendered-metadata assertion, as required. No public
  release was uploaded.

Done: the bounded ARM packaged-import gate and verified signed replacement.
Apple accepted notarization submission `aa9587c2-5651-4d1a-9313-70d1b9abb6d6`.
The application and DMG were stapled and validated; Gatekeeper reports
`Notarized Developer ID`. After stapling regenerated the updater ZIP, both final
delivery artifacts passed the complete import gate again. Final hashes and
report paths are in `build/release-verification/macos-artifacts.json`.

The user subsequently confirmed saving/closing the old app and authorized
replacement. Its remaining process was quit normally. Installed 1.0.10 from
the verified notarized updater ZIP after checking the archive and ASAR hashes,
signature and stapled ticket. The prior application is retained under ignored
`build/application-backups/MetadataPublisher-1.0.9-20261022-113050.app`.
The full ESS drop/edit/save/fresh-process reopen test then passed against
`/Applications/MetadataPublisher.app`, with evidence in
`build/release-verification/packaged-import-RRMXoo`. Gatekeeper accepted the
installed app as `Notarized Developer ID`; installation provenance is recorded
in `build/release-verification/installation.json`.

Still open: other-platform execution and the broader original items 1, 3 and 4.
Deferred: no new deferrals. Next: the cross-platform steps below. Source changes
remain uncommitted; no GitHub release or web deployment was performed.

### Cross-platform follow-up audit (2026-10-22)

The ARM result must not be generalized to other platforms. Downloaded the
currently published `R_Portable` assets and checked DDIwR DESCRIPTION/NAMESPACE;
the computed hashes match the live GitHub asset digests. Evidence is retained
in ignored `build/platform-runtime-audit/report.json`.

| Platform | Published runtime | Application verification |
| --- | --- | --- |
| macOS ARM | DDIwR 0.22 | Notarized 1.0.10 DMG/ZIP verified; replacement installed and ESS checks passed from /Applications. |
| macOS Intel | DDIwR 0.21; required metadata-sweep exports absent | Runtime refresh and rebuilt application verification required. |
| Windows Intel | DDIwR 0.21; required metadata-sweep exports absent | Runtime refresh and rebuilt application verification required. |
| Linux Intel | DDIwR 0.22; required metadata-sweep exports present | Current application artifact still needs end-to-end verification. |

The shared packaged-import test is wired into all existing native CI lanes in
the local changes, but has only executed on macOS ARM. Those workflow changes
remain uncommitted and therefore are not active in remote builds. The earlier
committed runtime minimum-version guard rejects the two stale runtime archives;
rejection prevents a new bad build but does not repair previously published
applications. The exact-container gate currently covers macOS DMG/ZIP; Linux
and Windows CI run the unpacked app and still need delivery-container coverage.

Original items 1 and 3 remain partial, item 2 done, item 4 partial. Done: live
three-archive audit. Still open: refresh the Windows/Intel Mac producer runtimes,
then rebuild and verify each platform's actual delivery artifact and activate
the shared gates. Deferred: none newly deferred. Next: those cross-platform
release-verification steps under item 4; no all-platform completion claim.

## Published Linux runtime correction

After the user identified the remaining Linux mismatch and authorized publishing
the already committed DDIwR source, pushed local DDIwR `master` through
`973e8733101d16bc1dd2a7e53dd5f3d0881894a7` (version 0.22). The development
repository still provided 0.21 at build time, so the new Linux-only producer
workflow installs DDIwR from that exact Git commit after installing dependencies.
The producer workflow and focused runtime check were committed in R_Portable
as `6d1cc33`; pre-existing workflow/documentation edits were preserved.

[GitHub Actions run 37732534807](https://github.com/dusadrian/R_Portable/actions/runs/37732534807)
built and verified R 4.6.1 / DDIwR 0.22. A fresh Ubuntu 24.04 container without
host R passed the package identity/API check, reordered columnar projection,
SPSS data/label/missing-value round-trip, Excel and XML operations. The downloaded
artifact also passed the real SPSS import (1,846 rows, 385 variables), ESS
projection (345 variables), and the three MetadataPublisher R regressions in
a separate clean Linux container.

Replaced only `linux-x86.tar.gz` on the `R_Portable` release on 2026-10-07.
Downloaded the published archive again: it was byte-identical to the tested
GitHub artifact, and its installed DESCRIPTION contains `Version: 0.22`.
SHA-256:
`18819b79cce14a292b158c9642758db6a58354b70c327ce3236d3fb51d2727ea`.
The original 0.21 archive is retained under
`build/portable-runtime-fix/linux/original/` for rollback.

Apple Silicon retains its corrected archive. Windows and macOS Intel still
retain the original 0.21 archives; release notes now state this explicitly.
Existing application installers were not rebuilt. At completion, the existing
MetadataPublisher packaging guards had separately been committed and pushed as
`15f2c01`; this Linux correction did not change those consumer source files.
The deduplication backlog remains paused.

## Cross-platform release integration (2026-10-22)

At the user's request, preserved the local release-gate work in Git stash,
fast-forwarded main through `c2cbc9e`, and merged the gate with the newer shared
workflow/recovery and CI changes. The canonical backlog at the top applies:
items 1, 2 and 3 are done; item 4 remains partial. Historical slice statuses above
record the state at their respective checkpoints.

Fresh downloads confirm the refreshed published Intel archives contain DDIwR
0.22: macOS SHA-256 `1c68d6f7533072fdd2df3dd7b136dea9a44a015b2a8973a0a70ca7b446285dcd`
and Windows `038ba36b5df8807466f4dc873ac7fc32b6beb1356019e67898e2c5745a86cb9e`.
The shared CI preparation now tests those actual published archives directly,
without replacing their DDIwR with a separate source build. Explicit source
installation support remains available for independent development checks.

Version 1.0.11 identifies the merged release separately from the earlier local
1.0.10. All native build lanes retain the newer parity/recovery tests and add
packaged DOM-drop/metadata/save/reopen checks. macOS additionally checks the
DMG and updater ZIP; Linux checks extracted AppImage and Debian applications;
Windows checks a silent installation and the portable executable after signing.
Each delivered application's ASAR hash must match its reference build. CI retains
reports and delivery artifacts even when release publication is disabled.

Local shared regression checks passed: 392 unit tests, lint, i18n, architecture
and bundled-R regressions. Done: integration and local checks. Still open:
execute the merged source on all target platforms and validate final signed
artifacts. Deferred: none. Next: push, run the native CI builds without public
release upload, and rebuild the ARM artifact from the merged source.

## Cross-platform release verification results (2026-10-22)

The release is 1.0.11. The production application changes from the newer main
were retained. Follow-up verification changes corrected Electron raw-ASAR reads,
menu completion waits, progressive XML readiness, and Windows portable 8.3 path
aliases. These corrections preserve exact content and runtime-identity checks;
they do not substitute mock metadata or suppress failed assertions.

| Target | Build / source | Verified delivery formats |
| --- | --- | --- |
| macOS ARM | Local signed build, `875accb` | Read-only mounted DMG and extracted updater ZIP; exact local ESS SAV also passed drop/edit/Save/fresh-process reopen. |
| macOS Intel | Run `39843108091`, job `120049230574`, `875accb` | Signed DMG/ZIP passed CI; downloaded files matched CI hashes, then both notarized/stapled formats passed again locally through Rosetta. |
| Linux Intel | Run `39844609259`, `af12d3c` | Extracted AppImage and Debian applications passed the packaged import, metadata, missingness, active-edit Save and fresh-process reopen checks. |
| Windows Intel | Run `39845094525`, `5608728` | Azure-signed portable EXE and an application silently installed by the setup EXE passed the same checks. Native canonical paths prove the portable app uses its own R despite short TEMP aliases. |

Every tested application actually loaded bundled DDIwR 0.22. The above source
revisions differ in conditional verification code only; normal application
workflows share the same production implementation. The latest consumer matrix
for `5608728`, run `39845037403` attempt 2, passed Windows, Linux and macOS Intel.
Its first Intel Mac attempt failed at GitHub API DNS resolution before any
application check; only that failed job was rerun. Common checks include 392
unit tests, lint, i18n, architecture, bundled R, native/WebR fixture parity,
50,000-row workflows, checkpoint streaming, and interrupted-replacement recovery.

Apple accepted ARM submission `bb39be67-5656-4a63-b993-621aa75c100f` and Intel
submission `1e09c67f-9759-4662-907e-6c6e89137406`. Both application bundles and
DMGs were stapled; each updater ZIP and checksum/blockmap were regenerated from
its corresponding stapled app. Final Mac evidence is retained in ignored
`build/release-verification/macos-artifacts.json`. Native delivery receipts are
retained in `build/ci-diagnostics/linux-final/` and `windows-final/`.

Historical policy (superseded by the release-upload correction below): GitHub
substituted workflow defaults for an empty release
input, causing the otherwise successful Linux/Intel Mac jobs to upload before
the intended build-only review. Added an explicit typed publication switch,
defaulting to false; an empty tag is no longer advertised as a reliable upload
switch. Mac public upload also requires a valid stapled DMG ticket, while
functionally verified files remain downloadable as CI artifacts. Future
build-only dispatches should set `publish_release=false` explicitly. Normal
publications require `publish_release=true`; Mac notarization must precede it.
The existing local publication helper independently enforces stapling and the
exact DMG/ZIP functional gate.

Done: all four supported native targets passed the bounded SPSS regression and
release-format checks. Still open: the broader original item 4's real OS
permission UI, additional arbitrary crash/autosave boundaries and general scale
claims. Deferred: none. Next: final published-byte/updater verification, then
return to those original item 4 limits. Items 1, 2 and 3 remain done; item 4
remains partial. No application-wide or all-input stability claim is made.

### Final published release closeout

The DDI download release now serves verified 1.0.11 files for macOS ARM,
macOS Intel, Windows Intel and Linux Intel. All four fresh updater manifests
report 1.0.11 and their SHA-512/size entries match the corresponding final files.
Twelve published asset SHA-256 digests match the local notarized Mac receipts
and target-platform native delivery receipts. A fresh published Windows setup
EXE and Linux AppImage download are byte-identical to their CI-tested files.
Both Mac apps additionally pass strict signature verification and Gatekeeper
assessment as `Notarized Developer ID`.

Final machine-readable evidence is retained in ignored
`build/release-verification/published-release-1.0.11.json`; independent download
hashes are in `fresh-native-downloads.json` beside it. Historical versioned 1.0.9
ZIPs are retained, but none of the current four updater channels points to them.

Done: committed/pushed the merged application and gates, rebuilt and verified
all supported native targets with actual bundled DDIwR 0.22, completed signing
and Mac notarization, and verified the published files and updater channels.
Unplanned but done: test completion/readiness/path-alias corrections and explicit
publication/notarization guards described above. Still open: original item 4's
broader permission, desktop/package-manager, crash/autosave and scale limits.
Deferred: none. Next: return to those remaining item 4 checks. Items 1–3 remain
done; item 4 remains partial.

## Slice 12: recovery completion boundaries (2026-10-22)

The original backlog remains: items 1, 2 and 3 done; item 4 partial. This slice
extends the interruption check from slice 10 to the durable completion boundary.
It changes the test harness and regressions, without changing application behavior.

The production native and WebR workflows now run three isolated scenarios:

| Interruption point | Required result on restart |
| --- | --- |
| Prior document snapshot published, before replacement | Recover every fixture cell and the unsaved Unicode label; native also verifies dirty state and Save paths. |
| Replacement loaded, before its completion marker is published | Recover the previous edited document, because replacement has not durably completed. |
| Completion marker published, before cleanup | Do not resurrect discarded edits; accept a fresh document and compare every fixture cell. |

Native checks kill the actual Electron process and launch it again using the same
private test profile. Browser checks reload at the equivalent real OPFS write/close
boundary. Both inspect the persisted marker before interruption, so selecting a
later scenario cannot silently repeat the first one. Existing malformed-record
protection and recovery cleanup assertions remain in place.

Two additional storage regressions check an interrupted native XML stream and a
failed completion-marker write. The former leaves the previous complete snapshot
and marker unchanged and removes partial files. The latter retains the snapshot
for a later attempt, including after a recovery reader is cancelled; successful
completion then clears it. All 18 recovery/checkpoint tests passed.

Local execution passed for the development native app, the signed ARM and Intel
1.0.11 apps (Intel under Rosetta), and a freshly rebuilt WebR portal with DDIwR 0.22. Retained evidence is in ignored
`build/release-verification/recovery-boundaries-mac-arm64-1.0.11.log`,
`recovery-boundaries-mac-intel-1.0.11.log`, `recovery-boundaries-webr.log` and
`recovery-storage-tests.log`. The machine-readable receipt
`recovery-boundaries-2026-10-22.json` records the tested app archive hashes. These scenarios
also run through the existing native/WebR CI entry point on its next execution;
this slice does not claim new Windows/Linux execution evidence.

Unplanned but done: browser launch failure now closes the test HTTP server rather
than leaving the test process running. A deliberate missing-browser run confirms
an immediate failure exit. The native test startup allowance is 60 seconds to
accommodate attachment to the Intel binary under Rosetta; recovery assertions and
operation deadlines remain unchanged.

- Done: three interruption boundaries on native ARM, Intel Mac under Rosetta and
  WebR, plus interrupted
  snapshot and failed completion storage regressions; no application fix needed
  for these scenarios.
- Still open: item 4's interactive OS permission UI, Linux package-manager/desktop
  integration, additional crash points, continuous-autosave requirements and
  production-scale bounds. The new boundary cases still need Windows/Linux CI
  execution; they do not establish power-loss durability or recovery of edits
  made outside a replacement transaction.
- Deferred: none.
- Next: execute the extended cases on Windows/Linux and verify Linux package
  installation, removal and desktop registration in an isolated test environment.

## Slice 13: hosted Windows/Linux verification and Debian installation

The original backlog remains: items 1, 2 and 3 done; item 4 partial. The user
approved running the extended checks on hosted machines; personal Windows/Linux
hardware is not required. The existing Windows/Linux build workflows will run
with `publish_release=false`, and the consumer matrix runs on push.

The Linux delivery gate now installs the actual `.deb` through apt on a disposable
GitHub-hosted runner, checks dpkg status/version and file checksums, executable
registration, desktop-file validity and its launch target, and installed icons.
It runs the existing SPSS import/save/reopen gate against the installed executable,
then purges the package and rejects remaining application, desktop, icon or even
dangling command-link files. The extracted AppImage check is retained. These
checks validate registration, not interaction with a graphical desktop menu.

Local common regressions passed before dispatch. Target-platform results are
pending; this entry does not yet claim installation/removal success. Done: gates
implemented. Still open: hosted execution and original item 4's wider UI/recovery/
scale limits. Deferred: none. Next: inspect the hosted results, repair any demonstrated
failures and retain their evidence before closing this slice.

### Hosted results and closeout

Source commit `64cf7a21f3148e4ce2d97cbc003f3a55b9497012` passed:

| Run | Verified scope | Result |
| --- | --- | --- |
| [Consumer matrix](https://github.com/RODA/MetadataPublisher/actions/runs/39850496274) | Windows x64, Linux x64 and Intel Mac development/packaged workflows; Linux WebR parity; all three interruption boundaries; common regressions | passed, attempt 2 |
| [Linux build](https://github.com/RODA/MetadataPublisher/actions/runs/39850515727) | Extracted AppImage and package-manager-installed `.deb`; SPSS import/save/reopen; desktop entry/icon/executable registration; purge and no remaining files or dangling executable link | passed |
| [Windows build](https://github.com/RODA/MetadataPublisher/actions/runs/39850524913) | Signed portable EXE and signed setup EXE's installed application; SPSS import/save/reopen; native and packaged recovery workflows | passed |

The first Windows consumer attempt failed at Playwright's initial Electron
main-process evaluation with `Resulting promise was garbage collected`, before
import began. Its retry passed on the same source commit; the separate Windows
build passed its native/packaged workflows as well. The failed log is retained;
this is not attributed to a proven application defect or silently omitted.

Both build dispatches used `publish_release=false`, and both release-edit and
release-upload steps were skipped. These verification builds did not replace
public downloads. All delivery receipts report application 1.0.11 and DDIwR 0.22.
No product/runtime changes or new application release were needed for this slice.

Evidence is retained under ignored `build/release-verification/`: the
`hosted-consumers-*.log` files, `hosted-linux-delivery/` and
`hosted-windows-delivery/` contain the functional receipts. Linux additionally
records apt/dpkg commands and `debian-installation.json` with both `installed`
and `removed` true. `hosted-verification-2026-10-22.json` summarizes the exact
source, successful runs, artifact digests and skipped publication steps.

- Done: hosted Windows/Linux execution of the new recovery boundaries; Linux
  package-manager installation, desktop registration, installed application
  workflow and removal; signed Windows delivery checks. Original items 1–3 remain
  done; item 4 remains partial.
- Still open: interactive OS permission/picker and desktop-menu behavior,
  additional crash/autosave boundaries, and production-scale limits. Linux desktop
  registration is now verified; interacting with a graphical menu is a separate
  remaining check. Browser interruption here means page reload, and native SIGKILL
  evidence does not establish power-loss durability.
- Deferred: none.
- Next: interactive permission/picker and desktop-menu checks in disposable GUI
  environments, followed by the remaining recovery/scale cases within item 4.

## Slice 14: installed Linux GUI paths

Original backlog: items 1–3 done; item 4 partial. This slice uses an isolated Xfce
application launcher and real GTK Open/Save dialogs under Xvfb on hosted Ubuntu.
It reuses the successful slice 13 `.deb`, verifies its SHA-256 against the retained
delivery receipt and installs it through apt. No Electron dialog methods or
renderer commands are substituted. Screenshots, command logs and saved XML are
retained. The separate workflow has read-only repository permissions and cannot
publish release files.

Completed checks are application-launcher discovery/launch, Open/Save cancellation,
Save As, denied writes in a non-writable directory, preservation of the prior file,
retry after restoring permissions, and reopening through the native chooser.
An independent verifier using installed bundled R compares every fixture value,
variable identity, label, category and missing-code/range attribute in the actual
saved files and requires well-formed XML. The original legacy synthetic fixture
has an extra XML declaration inside a variable fragment; the GUI run uses a
normalized copy with identical data/metadata and checks that the original remains
unchanged. The local verifier accepts the intact fixture and rejects a changed label.

Hosted run [39857820650](https://github.com/RODA/MetadataPublisher/actions/runs/39857820650)
passed at test commit `c99e36498679f949aef6f443554251fe09445c92`. The tested
1.0.11 package is the exact `.deb` from delivery run `39850515727`, with SHA-256
`e7eaf84d9fc9c861d236ef04f058fd7dc8109d67fef46799694fd277eb342ff3`.
Bundled R required DDIwR 0.22 and passed four independent saved-file comparisons:
first Save As, second Save As after Open cancellation, successful Save retry, and
reopened/re-exported XML. The denied Save left the previous file byte-identical
and no partial files. apt removal passed after the GUI checks.

Evidence is retained in the workflow's `linux-gui-evidence` artifact and locally
under ignored `build/release-verification/gui-final/`. Screenshots were inspected
for launcher discovery, real file choosers, the actual EACCES error and the reopened
application. The fixture has four rows and five variables; this is bounded GUI
and content-preservation coverage, not another large-dataset test.

Initial harness attempts are retained: run `39855575666` was canceled during slow
package downloads; `39856186561` failed window-manager setup; `39856794995`
accepted a GTK filename before the asynchronous chooser enabled Open; and
`39857391870` incorrectly expected the error content as the window title. Setup,
focus/readiness, chooser timing and the GTK title selector were corrected. These
were test-harness failures; no application/runtime changes were needed. The
workflow installs the existing artifact and does not rebuild or publish releases.

- Done: installed Linux application launch through Xfce, native GTK Open/Save As,
  cancellation, real filesystem permission-denied error, preservation of the
  previous file, successful Save retry and native-picker reopen with content
  comparisons. Original items 1–3 remain done; item 4 remains partial.
- Still open: Windows/macOS interactive dialogs and OS-specific permission flows,
  other Linux desktops/portals, additional crash/autosave boundaries and general
  production-scale limits. A Unix filesystem denial does not establish macOS TCC,
  Windows UAC or Linux portal behavior.
- Deferred: none.
- Next: equivalent Windows native-dialog/menu checks in a disposable hosted
  desktop, followed by the remaining macOS permission and recovery/scale cases.

## Local packaging command boundary

User-directed correction after slice 14: `npm run dist:sign` compiles the current
application, packages/signs it and applies the platform artifact names. `npm run
dist` uses the same build path with its existing unsigned configuration. Neither
command runs `verify:regressions`, packaged import smokes or artifact verification.
The electron-builder hook only reads the bundled dependency versions; it no longer
launches R. Runtime staging still validates its output, and explicit verification
commands and the existing CI release gates remain available and unchanged.

This corrects the command scope; it does not advance the reliability backlog.
Original items 1–3 remain done and item 4 remains partial, with the same open
Windows/macOS interactive checks, other Linux desktops, recovery and scale cases.

## Release upload correction

The build-only default and CI Mac stapling gate above broke the maintainer's
intended release flow. All four manual build workflows now default
`publish_release` to true and upload verified outputs to `dusadrian/binaries`,
tag `DDI`. Use `publish_release=false` explicitly for verification-only runs.
CI uploads the signed Intel Mac artifacts before notarization so `fetch:intel`
can retrieve them from that release. The maintainer then submits and staples both
Mac architectures locally and republishes the finalized files. The local
publication command boundary is clarified below.
This changes release orchestration, not the existing reliability backlog.

Verified with combined run `39864860668` at commit `9802934`: Linux, Windows and
macOS Intel release-upload steps all succeeded. The `DDI` release contains eleven
CI delivery/update assets. The unchanged `npm run fetch:intel` then downloaded
from `dusadrian/binaries` successfully and expanded the Intel app; the downloaded
ZIP matches the SHA-512 in `latest-x64-mac.yml` (version 1.0.11). These new Mac files
are signed CI outputs awaiting the maintainer's local notarization/stapling step.

## Local publication command boundary

`npm run publish` uploads the prepared DMGs and updater files to the configured
release after displaying the files and asking whether `verify:mac-artifacts` was
run successfully. Only `yes` or `y` proceeds; no, an empty answer or closed input
cancels. It no longer runs artifact application tests or `stapler validate`.
Notarization/stapling remain the explicit `submit` and `staple` commands, and
`npm run verify:mac-artifacts` remains available for explicit artifact testing.
CI continues to run its own checks before uploading. This command correction
leaves the original reliability backlog unchanged.
