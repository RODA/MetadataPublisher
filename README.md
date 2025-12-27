# Metadata Publisher
See: https://roda.github.io/MetadataPublisher/

License: Academic Non-Commercial License (see `LICENSE` for details).

## Code Organization
- `src/library/` contains reusable building blocks (shared logic, UI helpers, renderer utilities).
- `src/modules/` contains runtime modules with app behavior and side effects (IPC, orchestration).
- `src/library/renderer/` holds renderer-only UI logic and helpers.
- `src/main.ts` is the Electron main process entry point.
- `src/preload/` contains preload scripts wiring the renderer to the main process.
- `src/vendor/` contains ambient module declarations for third-party libs (e.g. lodash, pako).
