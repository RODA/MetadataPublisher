# Assistive Technology Test

Date: 2026-06-20

## Status

- Keyboard-only interaction in the real Electron renderer: done
- Electron/Chromium accessibility-tree inspection: done
- Human VoiceOver/NVDA speech and announcement acceptance: requires a human
  listener

The automated checks run with Electron accessibility support enabled. They
inspect the full Chromium accessibility tree through the DevTools Accessibility
domain rather than inferring accessibility from source markup alone.

## Verified In Electron

`npm run smoke:renderer-hardening` verifies:

- a named Dataset button is exposed;
- main and Documentation navigation expose tree/treeitem semantics;
- the selected tree item is exposed as selected;
- Variables exposes a grid with named column separators;
- custom checkboxes expose checkbox roles and non-empty names;
- reorder controls expose non-empty names and
  `ArrowUp ArrowDown` keyboard shortcuts;
- nested Documentation nodes can be selected with Enter without ancestor
  handlers replacing the selection;
- Documentation content toggles can be activated from the keyboard;
- Labels and Variables can be reordered with Arrow Up/Down and the reordered
  payload reaches the existing backend contract;
- locale rerendering preserves the focused editor and selection range.

Pure unit coverage additionally verifies tree navigation, reorder boundaries,
and the required ARIA/keyboard source contracts.

## Human Acceptance Checklist

This portion cannot be completed or honestly signed off without a person
hearing and evaluating a screen reader. On macOS, use VoiceOver with the loaded
application and confirm:

- Dataset is announced as a button with expanded/collapsed state.
- Codebook and Documentation trees announce tree, level, selected state, and
  expanded/collapsed state.
- Arrow navigation follows visible tree nodes and does not jump to ancestors.
- Data Editor and Variables announce as selectable tree items and activate with
  Enter or Space.
- Documentation content and attribute checkboxes announce their names, checked
  state, and disabled state where applicable.
- Statistics and Labels checkboxes announce a meaningful name and state.
- The Variables grid announces column headers, selected rows, editable controls,
  and named resize separators.
- Labels drag handles and Variable reorder cells announce the reorder action and
  Arrow Up/Down shortcut; moving a row produces an understandable position
  change.
- Add Category and Delete Category buttons have meaningful names.
- Switching locale does not lose editor focus or restart reading at the window
  root.

Record the screen reader/version, OS, failures, and any misleading
announcements before considering human AT acceptance complete.

## Verification Run

Passed after the keyboard reorder and accessibility-tree additions:

- `npm test` (170 tests)
- `npm run architecture:report`
- `npm run i18n:check`
- `git diff --check`
- `npm run smoke:renderer-hardening`
- `npm run smoke:sav-renderer`
- `./node_modules/.bin/electron scripts/smoke-auxiliary-windows.js`
