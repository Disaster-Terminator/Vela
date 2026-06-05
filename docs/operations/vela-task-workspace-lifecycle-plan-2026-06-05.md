# Vela Task Workspace Lifecycle Plan

Issue: `Vela-0hxs`

## Problem

Vela currently mixes task state across:

- Vela DB rows in `.vela/*.db`
- git worktrees under `.vela/worktrees/<taskId>`
- task-authored artifacts inside each worktree at `.vela/tasks/<taskId>/plan.md`
- OpenCode profile and session data under `.vela/opencode`

Deleting or archiving tasks only partially cleans this state. The single-task delete path removes the DB row first and then best-effort removes a worktree by recomputing a path from the task id, so cleanup failures are silent and legacy paths are easy to miss. The build workflow also allows a builder to satisfy the current plugin gate by running any recognized build/test command, even when the approved plan listed more specific verification commands.

## Direction

New tasks should use a task-root layout:

```text
.vela/tasks/<taskId>/
  worktree/        # git worktree opened by OpenCode
```

The plan file remains inside the worktree at:

```text
.vela/tasks/<taskId>/worktree/.vela/tasks/<taskId>/plan.md
```

This keeps OpenCode file preview/comment behavior in the real workspace while giving Vela one task-owned root for future lifecycle operations. Existing `.vela/worktrees/<taskId>` paths remain compatible for old tasks and explicit `VELA_WORKTREE_ROOT` configurations.

## First Slice

1. Update repo-runner defaults so new env-created task worktrees use `.vela/tasks/<taskId>/worktree`.
2. Keep explicit `VELA_WORKTREE_ROOT` as the legacy flat layout unless `VELA_WORKTREE_LAYOUT=task-root` is set.
3. Use the DB-recorded worktree path when deleting a task, instead of recomputing a path after the DB row is gone.
4. Tighten the OpenCode workflow plugin so planned verification commands are parsed from the ready plan and a builder must run the planned commands, not just any `build`.

## Non-goals

- Do not migrate or delete old `.vela/worktrees/*` in this slice.
- Do not move OpenCode profile data in this slice.
- Do not add the UI “clear archive” button until lifecycle cleanup has a reliable backend contract.
