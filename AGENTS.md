# Repository Agent Guidance

## Architecture And Reassessment Work

When carrying out multi-slice architecture, reassessment, or cleanup work in this
repository:

- Keep an explicit backlog.
- Before choosing the next slice, restate the original multi-step plan and mark
  each item as `done`, `partial`, `not started`, or `deferred`.
- Pick the next item from that backlog unless the user explicitly redirects the
  work.
- After every slice, report `Done`, `Still open`, `Deferred`, and `Next`.
- Do not use a percentage unless every original item is mapped to one of those
  buckets.
- Do not declare the work `100% complete` unless every criticism from the plan
  has either been implemented or explicitly deferred with user approval.
- If an adjacent cleanup is discovered and completed, record it as `unplanned
  but done`, then return to the original backlog.
- Maintain the same checklist in final answers across turns. Do not replace the
  checklist with a new plan unless the user asks for a new plan.
- Do not add body in the commit messages