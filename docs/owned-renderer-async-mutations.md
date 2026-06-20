# Owned Renderer Async Mutations

## Contract

Renderer code has two distinct asynchronous contracts:

- Read/load tasks may publish their result only while their lifecycle owner is
  current.
- Backend mutations may update local shared state only after an accepted
  backend result and while their lifecycle owner is current.

`runOwnedTask()` returns `completed`, `failed`, or `stale` without publishing
state. `runOwnedMutation()` additionally owns the backend-success gate and calls
a synchronous `commit()` callback only for an accepted, current result.
Rejected backend results and thrown failures have separate callbacks so panels
can preserve their existing messages and rollback behavior.

Mutation callbacks must not start new asynchronous work. A second owned task or
mutation must be used for any follow-up request.

## Audit Backlog

- [x] `docMeta.ts`: variable document commands, placeholder materialization,
  content and attribute changes, variable rename, category-fragment fallback.
- [x] `labels.ts`: debounced category persistence and rollback messaging.
- [x] `tree/ariaTree.ts`: variable metadata edits, optimistic sibling-panel
  patches, reorder persistence, hydration and one-shot metadata reads.
- [x] `stats.ts`: category fast path and statistics loads use owned read/load
  tasks with separate full-details and stats-result ownership.

The Preact view layer does not own these contracts. Components emit typed
callbacks; controller/domain code executes owned work and publishes accepted
results.

## Regression Coverage

- Accepted delayed results commit while the owner remains current.
- Delayed backend rejections invoke rollback while current.
- Thrown failures use a separate failure path.
- Owner replacement suppresses delayed success, rejection, and failure
  callbacks.
