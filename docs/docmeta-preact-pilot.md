# Documentation Metadata Preact Pilot

## Scope

The pilot replaces only the view implementation of the Documentation Metadata
editor. The application shell, renderer startup, tree, layout, IPC bridge,
state modules, and sibling panels remain vanilla TypeScript.

## Audit

`src/library/renderer/docMeta.ts` currently owns several different concerns:

- It hydrates per-variable editor state from the selected XML tree node and
  preserves UI-only content drafts and textarea height.
- It derives read-only behavior for dataset-computed elements and content.
- It routes variable documentation commands, materializes placeholder paths,
  handles command failures, and persists the selected documentation path.
- It synchronizes successful edits with the documentation tree, variables
  table, labels panel, variable metadata cache, and structural
  `docVarChanged` notifications.
- It builds the content editor, attribute editors, schema toggles,
  description, read-only notices, and examples with imperative DOM calls.
- It owns delayed sibling-panel patches and selection-state persistence through
  the `doc-meta-render` lifecycle owner.

The command routing, XML/tree mutation, state hydration, and cross-panel
coordination are controller/domain behavior. DOM construction, field values,
disabled states, ARIA states, descriptions, and examples are view behavior.

## Component Boundary

`docMeta.ts` remains the public controller and retains `renderDocMeta()`.
The Preact view mounts into `docMetaTop`, `docMetaDesc`, and
`docMetaBottomRight`; those IDs and the surrounding layout remain unchanged.
Typed props carry an immutable render model and edit callbacks. Backend
commands, IPC, metadata transformations, and sibling-panel synchronization stay
outside the component.

The existing lifecycle owner registers the Preact unmount operation. Replacing
a render aborts the previous owner before mounting the next view. Timers and
async controller continuations must check that owner before changing current
state or visible UI. No framework-global store is introduced.

## Behavior-Preservation Checklist

- [x] Existing container IDs and all relied-on CSS classes remain unchanged.
- [x] Existing `data-i18n`, `data-attr-name`, ARIA, disabled, and title
  attributes remain unchanged.
- [x] Content drafts, trimming, placeholder materialization, add/change fallback,
  and removal semantics remain controller-owned behind a Preact textarea.
- [x] Content toggle behavior, custom-checkbox markup, ARIA state, and removal
  routing remain unchanged behind a Preact view.
- [x] Textarea height and focus/caret behavior remain unchanged across
  applicable rerenders; existing outer-container scroll ownership is untouched.
- [x] Element, global, defaulted, enumerated, case-variant, and unknown
  attribute controls render through Preact and retain controller-owned edits.
- [x] Attribute add/change/removal and the special variable rename route keep
  their existing backend contracts and failure handling.
- [x] Dataset-computed element/content read-only behavior remains unchanged.
- [x] Tree labels, variable name/label/type/measure/width/decimals fields,
  category labels, and metadata cache synchronize as before.
- [x] Only structural commands trigger `docVarChanged`; content edits preserve
  tree and panel scroll positions.
- [x] Selection changes cannot retarget the content editor or allow a stale response to
  update a replacement component.
- [x] The 40 ms UI patches and 700 ms state persistence are cancelled on
  replacement/unmount.
- [x] Locale updates translate the Preact content label in place without losing
  textarea focus, caret position, or edit state.
- [x] Descriptions and their localized fallback render through Preact with the
  existing class and text behavior.
- [x] Read-only notices and examples render through Preact while localization
  and XML example formatting remain controller-owned.
- [x] Mount replacement and explicit unmount release Preact roots and all
  lifecycle-owned work.
- [x] The vanilla renderer and Electron sandbox boundary remain unchanged.

## Verification

- `npm test`
- `npm run architecture:report`
- `npm run i18n:check`
- `git diff --check`
- `npm run smoke:renderer-hardening`
- `npm run smoke:sav-renderer`
- `./node_modules/.bin/electron scripts/smoke-auxiliary-windows.js`
- `./node_modules/.bin/electron scripts/smoke-roundtrip-codebook.js /Users/dusadrian/_ESS9RO_v2.xml`

## Incremental Slices

1. Add Preact and a lifecycle-aware mount adapter for the three existing
   containers.
2. Extract controller contracts and migrate static description/example/spec
   rendering.
3. Migrate content editing while retaining controller-owned commands and
   synchronization.
4. Migrate attribute editing and toggles, including rollback and variable
   rename behavior.
5. Add focused unit and Electron regression coverage, then run the complete
   application verification set.
