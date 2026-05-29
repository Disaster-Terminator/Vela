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
- OpenCode-native skill/workflow packet injection;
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

## Enhancement Layer Contract

Vela should prefer OpenCode's native extension surfaces before adding Vela-only
runtime code:

- `.opencode/agents/*.md` for Vela agent modes and Chinese-by-default system
  behavior;
- `.opencode/commands/*.md` and skills for repeatable workflow actions;
- `.opencode/tools/*.ts` or plugin tool hooks for Vela-specific tools;
- OpenCode permission rules for stage profiles;
- OpenCode plugin hooks for prompt transforms, permission mediation, shell
  environment, and event taps;
- Vela API endpoints only for task lifecycle, gates, verifier/audit, PR
  handoff, and guarded shell targets.

The implementation direction is to make these enhancement packets explicit and
testable. For example, stage permission profiles live in
`@vela/opencode-runner` as named OpenCode permission profiles and are injected
when creating or continuing the bound primary session. Execution prompt packets
also live in `@vela/opencode-runner`, keeping OpenCode-specific runtime payloads
out of the API control flow. Future slices should move skill commands, Vela
tools, and gate projection in the same direction instead of adding a second
planner/runtime context.

Gate projection follows the same rule: a Vela gate may pause, annotate, or
release the bound OpenCode session, but it must not fork the user's request into
a separate Vela-owned planning chat. The shell should show the gate as product
state around the OpenCode session, while the session remains the only agent
conversation for clarification, planning, execution, and steering.

Session binding follows a sentinel policy. A runtime binding with a real
OpenCode session id is treated as the primary session and reused for execution.
Only sentinel refs such as `pending-*` or `placeholder-*` are resolved by
creating an OpenCode session and replacing the binding. This keeps retries and
lazy session creation explicit without making every execution attempt fork a new
agent conversation.

Execution contracts are workflow packets, not API controller logic. The API may
load current artifact records from storage, but `@vela/orchestrator` owns the
pure construction of the `vela.execution.v1` contract from the task id, runtime
binding, source artifact versions, DSL, and matched skill policy.

Planning artifacts follow the same boundary. The API may persist artifacts and
emit task events, but `@vela/orchestrator` owns the workflow packet that maps a
DSL and the bound worktree into skill match, context manifest, and delivery plan
artifacts. This is still one OpenCode primary session: Vela projects artifacts
around that session instead of creating a separate planner runtime. Skill-based
clarification question selection also lives in `@vela/orchestrator`, so API
controllers do not directly own skill matcher policy.

The durable artifact contract is specified in
`docs/architecture/vela-artifact-workflow-contract.md`. The short version is
that `.vela/tasks/<taskId>/{plan,context,questions,evidence}.md` are
session-native working documents, and Vela projects them into typed artifact
records only for gates, verifier input, and PR handoff.

Plan acceptance is also a gate, not a second run control. Before API starts
execution, `@vela/orchestrator` validates the delivery plan for concrete target
files, selected context evidence for every target file, DSL acceptance criteria,
verifier commands, and internal prompt leakage. A failed gate keeps the task in
`waiting_user` and records a product error event; a passed gate still starts the
same bound OpenCode primary session immediately.

Verification remains Vela-owned even though the OpenCode primary session may use
the plan's verifier commands as acceptance context. If the primary session starts
running a configured final verifier command, Vela treats that as a workflow
boundary: it stops the OpenCode session, records the policy stop, collects the
worktree diff, and runs the configured verifier itself. This prevents the agent
from spinning on dependency/environment diagnosis until a generic runtime
timeout while preserving the one-session lineage for the actual implementation.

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
