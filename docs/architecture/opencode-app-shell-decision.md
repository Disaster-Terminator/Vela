# OpenCode App Shell Adoption Decision

Date: 2026-05-29

## Decision

Vela will adopt a forked or vendored OpenCode app shell as the product runtime
frontend baseline.

The core product unit is:

```txt
one Vela task = one task worktree = one OpenCode primary session lineage
```

That one primary session is the agent runtime for intent understanding,
clarification, planning, execution, tool calls, file edits, user steering, and
runtime evidence. Vela must not create a separate planning chat/runtime before
handing off to OpenCode execution.

## Boundary

Vela owns the delivery protocol around the session:

- task id and task lifecycle;
- worktree binding;
- skill/workflow packet injection;
- artifact schema and projection;
- gate policy;
- verifier and audit;
- PR handoff;
- OpenCode server/session lifecycle ownership rules.

OpenCode app owns the active runtime session UI:

- transcript;
- assistant/user messages;
- tool events;
- shell and terminal output;
- files;
- diff and review;
- question and permission docks;
- stop and steering controls.

## Product Topology

The product route is same-origin full-page shell, not iframe-first embedding:

```txt
/                  -> Vela product home and task list
/tasks/:taskId     -> Vela task summary and archive/final state
/tasks/:taskId/run -> Vela-mode OpenCode shell for the bound primary session
```

The shell route is entered immediately after task creation or when opening an
active task. Clarification and planning happen inside the bound OpenCode
primary session. Vela gates may pause the session and project artifacts, but
they do not create a second agent context.

## Raw Identifier Policy

Normal Vela APIs expose Vela task ids and Vela artifacts. Raw OpenCode server,
directory, session, message, permission, and question identifiers stay inside
backend runtime bindings or inside the OpenCode-native shell.

The public bridge is:

```txt
taskId -> guarded shell target
```

## Vela Shell Mode

The vendored shell must support a Vela mode, for example
`VITE_VELA_SHELL_MODE=1`.

In Vela mode, the shell uses an allowlist:

- allow transcript, tool events, terminal output, files, diff/review,
  question/permission docks, stop, steer/follow-up, and runtime status;
- disable OpenCode home/session list, new session, directory picker, server
  selector, provider/model/account management, share, fork, revert/unrevert,
  and session actions detached from the Vela task.

This keeps Vela's product unit as `task -> worktree -> primary session ->
verify -> PR`, while still using OpenCode's mature runtime UI.

## Vendor Strategy

Do not copy only `packages/app` and stub missing OpenCode dependencies.
OpenCode app depends on sibling workspace packages such as core, sdk, and UI.
The implementation should vendor or fork the required package set together and
record upstream commit, package list, license notices, and local patches.

## Follow-Up

Implementation follows
`docs/superpowers/plans/2026-05-28-opencode-app-shell-vendor-adoption.md`.
