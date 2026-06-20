# Statistics Preact Pilot

## Boundary

`stats.ts` remains the controller and public API owner. It owns the selected
variable, option state, weighted reload decisions, payload normalization,
renderer lifecycle owners, and Labels coordination. `statsView.tsx` receives
normalized immutable props and typed option callbacks and owns only the
`statsArea` DOM subtree.

No framework-global state was introduced. Statistics and category IPC reads
use `runOwnedTask()`; replacement requests cannot publish stale Labels or Stats
results.

## Preservation Checklist

- [x] `renderStatsArea()`, `rerenderStatsAreaContent()`,
  `loadVariableDetails()`, and Stats-area registration remain stable public
  entry points.
- [x] Existing CSS classes, messages, summary aliases, numeric formatting,
  frequency calculations, missing-row boundaries, R output, bars, and percent
  labels remain unchanged.
- [x] Weighted, summary, frequency, label, missing, bar, valid-percent, percent,
  and cumulative controls retain their existing availability rules.
- [x] Locale rerenders rebuild labels from current translations and option
  state.
- [x] Full details loads still enrich Labels; stats-only refreshes supersede
  only the Stats result.
- [x] Replaced loads cannot publish stale success or failure states.
- [x] Replacing or disposing the Stats renderer unmounts its Preact root.
- [x] The application shell, dataset layout, tree, Labels panel, IPC bridge,
  and Electron sandbox remain vanilla TypeScript.

## Regression Coverage

- Unit coverage verifies Stats Preact mount replacement and disposal.
- Renderer hardening smoke verifies a normalized summary/frequency payload,
  table rendering, and an option-driven Preact rerender.
- Existing rapid variable-selection and dataset-replacement smokes exercise the
  owned Stats load path.
