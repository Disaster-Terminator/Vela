# Vela Single-Agent Task Workflow Implementation Plan

> Superseded on 2026-05-31.

The earlier version of this implementation plan introduced a three-file
planning workspace with `notepad.md`, `plan.md`, and `evidence.md`. That split
was rejected as a wrong product abstraction: it was not required by the
competition, did not match the useful parts of OMO/Superpowers, and made the
OpenCode task shell expose internal scaffolding as user-facing artifacts.

The current contract is documented in
`docs/architecture/vela-artifact-workflow-contract.md`:

- one Vela task binds one OpenCode primary session and one task worktree;
- the only user-facing workflow document is
  `.vela/tasks/<taskId>/plan.md`;
- that living plan carries task understanding, inspected context,
  clarification points, target files, implementation steps, progress,
  verification evidence, risks, and completion notes;
- OpenCode-native questions, permissions, tools, shell output, diffs, and the
  transcript remain the runtime surface;
- Vela projects the living plan plus OpenCode runtime evidence into typed gates
  for plan acceptance, execution, verification, and PR handoff.

Do not revive the three-file workspace from older notes. Future implementation
plans should start from the living-plan contract above.
