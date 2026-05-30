# Vela Artifact Workflow Contract

Date: 2026-05-30

## Decision

Vela artifacts are durable workflow outputs produced around one bound OpenCode
primary session. They are not a second chat runtime, not a Vela-only planning
agent, and not opaque UI cards.

The task contract remains:

```txt
one Vela task = one worktree = one OpenCode primary session lineage
```

OpenCode owns the live session: conversation, tool calls, file reads, edits,
shell output, questions, permissions, stop, and steering. Vela owns the delivery
protocol around that session: task lifecycle, artifact schema, gates, verifier,
audit, and PR handoff.

## Artifact Workspace

Every task has a session-local artifact workspace inside its task worktree:

```txt
.vela/tasks/<taskId>/
  notepad.md
  plan.md
  evidence.md
```

These files are written by the same OpenCode primary session during planning.
They are readable working documents, following the useful parts of OMO and
Superpowers:

- `plan.md`: user-facing delivery plan with target files, steps, verification,
  risks, and confirmation points.
- `notepad.md`: durable working memory with inspected files, findings,
  scenarios, current plan, todos, decisions, and learnings.
- `evidence.md`: notes proving the plan and implementation are grounded in
  repository context, demand-level tests, real surface checks, verifier results,
  and PR handoff evidence.

Vela does not require `context.md` or `questions.md` as P0 artifacts. Blocking
questions should use OpenCode-native question, permission, or steering
mechanisms; their decisions can be summarized in `notepad.md` and `plan.md`.

The workspace is ignored by execution diff collection. Artifact files are
workflow evidence, not product code changes.

## Storage Projection

Vela projects workspace documents into typed artifact records only at explicit
gates:

- when the OpenCode shell asks for artifact gates;
- before plan acceptance;
- before execution contract construction.

Projection is one-way for P0: workspace markdown is the human-readable source,
while Vela typed artifacts power gates and verifier input. Vela must not rewrite
the OpenCode transcript or create a separate planner conversation to repair a
weak plan.

Current required gates are:

- `requirement`
- `context_manifest`
- `delivery_plan`
- `change_artifact`
- `verify_report`

Optional gates include `dsl`, `skill_match`, `opencode_execution`, and
`pr_artifact`.

## Shell Presentation

The OpenCode shell should expose artifacts as session-native work products:

- show gate readiness without raw provider lifecycle states;
- show workspace file paths so the user knows where plan/context/evidence live;
- keep raw prompts, system instructions, execution contracts, and provider ids
  out of the default UI;
- keep detailed file diffs in the OpenCode diff/review surface, not inside the
  artifact rail.

The artifact rail is therefore a thin Vela enhancement around the OpenCode
session, not a replacement task UI.

## Quality Rules

A plan artifact is acceptable only when it is user-facing and grounded:

- natural Chinese for user-facing explanations;
- concrete workspace-relative file paths;
- evidence that the agent inspected relevant context;
- implementation steps that map to the selected files;
- demand-level behavior tests for testable production changes, including
  RED/GREEN evidence where practical;
- verifier commands that Vela can run independently;
- syntax checks, lint, or build output may support the evidence but must not be
  the only proof for a testable behavior change;
- explicit exemption notes when the repository has no viable test surface,
  including what test entrypoints were checked and what real-surface validation
  replaced them;
- no prompt leakage such as "You are..." instructions, execution JSON, or raw
  system/developer scaffolding.

If the gate fails, Vela keeps the task paused and asks the same OpenCode primary
session to revise the artifact or ask a blocking clarification. It must not
start a second runtime to "fix" the plan.
