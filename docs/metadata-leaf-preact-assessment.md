# Metadata Leaf Editor Preact Assessment

## Scope

The metadata leaf editor in `tree/init.ts` is migrated as a localized Preact
view for the selected metadata leaf. The outer tree, metadata panel shell,
splitters, toolbar buttons, renderer startup, and IPC bridge remain vanilla
TypeScript.

## Responsibilities Kept In The Controller

- `renderMetadataImpl()` owns selected-node resolution and layout containers.
- Splitter creation/disposal remains in `splitters.ts`.
- DDI path resolution remains in `tree/init.ts`.
- Backend mutations remain in `tree/init.ts`:
  - `addContent`
  - `changeContent`
  - `removeContent`
  - `addAttributes`
  - `changeAttributes`
  - `removeAttributes`
- Rollback and error messaging remain controller-owned.
- Mono-language confirmation and `xml:lang` cleanup remain controller-owned.
- Delete/move toolbar buttons remain outside the Preact boundary.

## View Responsibilities

`metaLeafView.tsx` owns the selected leaf controls:

- content textarea / no-content placeholder
- existing attribute value grid
- attribute selects/textareas
- content toggle
- available attribute toggles
- examples rendering

The Preact view reports explicit callbacks to the controller. It does not own
backend state or introduce global framework state.

## Preservation Checklist

- Preserve CSS classes:
  - `meta-leaf`
  - `meta-leaf-top`
  - `meta-leaf-bottom`
  - `meta-leaf-value-grid`
  - `meta-leaf-no-value`
  - `meta-leaf-attrs-title`
  - `meta-leaf-attrs-grid`
  - `meta-leaf-description`
  - `meta-leaf-section-title`
  - `meta-leaf-attr-row`
  - `meta-leaf-attr-name`
  - `meta-leaf-attr-desc`
  - `meta-leaf-spec-example`
- Preserve localization through existing controller-provided `i18n.t(...)`.
- Preserve content editing:
  - trim leading/trailing whitespace on commit
  - add content when previously missing
  - change content when already present
  - remove content when committed empty
  - preserve textarea height state
- Preserve attribute editing:
  - maintain per-element/global ordering
  - use spec defaults for newly enabled controlled attributes
  - remove/add/change attributes according to previous missing state
  - preserve textarea height state per attribute
- Preserve spec toggles:
  - content toggle materializes/removes content
  - attribute toggles materialize/remove existing attributes
  - root `xml:lang` still triggers mono-language confirmation and cleanup
- Preserve lifecycle:
  - selected leaf replacement unmounts prior Preact roots
  - tree shutdown disposes all metadata leaf roots

## Deferred

Toolbar buttons for delete/move remain vanilla because they operate on sibling
tree structure rather than the selected leaf editor view.
