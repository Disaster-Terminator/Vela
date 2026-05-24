# Task Session Workflow Boundary

## Decision

One Vela task is a product delivery run. In P0, that delivery run binds one
task worktree and one OpenCode primary session lineage.

Vela does not implement a separate agent/chat runtime for clarification,
planning, context discovery, coding, or execution-time steering. The OpenCode
primary session is the delivery run's main runtime agent and execution fact
source.

Vela implements the product workflow around that session:

```txt
Task/worktree/session binding
Skill package selection
workflow instruction injection
artifact gates
permission/stop/steering/retry/verify/PR control surface
OpenCode event projection
independent audit and verification
```

## Why This Is Not Bare OpenCode

Bare OpenCode accepts a natural-language request and lets the agent decide how
to proceed.

Vela constrains the same OpenCode runtime with a product protocol:

```txt
initial requirement
  -> Vela task + isolated worktree + OpenCode primary session
  -> Skill/workflow packet injected into that session
  -> clarification questions surfaced through Vela
  -> plan and context artifacts validated by Vela
  -> approved ExecutionContract sent to the same session
  -> OpenCode tool events, questions, permissions, logs, and diff mirrored to Vela
  -> Vela audit and verifier gates
  -> PR handoff
```

The originality is not a new agent loop. It is a repeatable PM-to-PR delivery
protocol over a mature runtime.

## Agent / Skill / Orchestrator Mapping

```txt
Agent
  One OpenCode primary session lineage per P0 Vela delivery run.
  This session may use OpenCode-native task/subagent activity when allowed by
  stage policy. Those child activities belong to the primary session lineage and
  are not Vela product-level agents.

Skill
  A versioned workflow capability package. It contains runtime instructions,
  clarification slots, context hints, change policy, verification commands, and
  optional examples. Skill content guides the OpenCode session; Vela validates
  the machine-readable metadata and produced artifacts.

Orchestrator
  Vela API/control plane. It owns task state, worktree/session binding,
  artifact versions, gates, permissions, stop/steering/retry actions, event
  projection, independent verifier, and PR handoff.
```

## Workflow Phases Are Not Vela Agents

The following names are product phases and artifact gates:

```txt
Requirement
Plan
Context
Execution
Audit
Verify
PR
```

They must not be implemented as independent Vela-managed chat/model agents in
P0. Vela can send phase instructions to the task's OpenCode primary session and
can validate the resulting artifacts.

## OpenCode Native Capability Use

P0 should intentionally use OpenCode's existing capabilities:

```txt
questions              -> user clarification and execution questions
permissions            -> tool approval / dangerous command elevation
task/subagent activity  -> read-only exploration, plan review, focused checks
tool events            -> frontend logs and observability
diff/session metadata   -> Vela artifacts and side panel views
abort/status            -> stop and task state
```

Vela should not expose raw OpenCode session IDs, permission IDs, or OpenCode API
payloads as product state. Vela stores raw refs only for backend routing and
audit.

## P0 Schema Boundary

Strong schema belongs at the product boundary:

```txt
Task stage and status
Artifact envelope and schemaVersion
Skill metadata
clarification slots
allowed/forbidden file policy
ContextManifest selected files, hashes, confidence, missing evidence
DeliveryPlan required sections and approval status
ExecutionContract task/worktree/session/artifact refs
ChangeArtifact diff summary, files changed, policy violations
VerifyReport commands, exit codes, status
PrArtifact provider, branch, commit, URL, status
```

Free-form text belongs inside OpenCode-readable content:

```txt
SKILL.md instructions
plan prose
context explanations
risk notes
execution summary
test failure explanation
```

This avoids schema explosion while still giving Vela stable gates and UI data.

## MVP Implication

The next MVP slice should prove the artifact-gated execution path end to end:

```txt
Home requirement input
  -> create Vela task/worktree/runtime binding
  -> generate and validate requirement/DSL/skill/context/plan artifacts
  -> surface plan artifact for approval
  -> create or bind OpenCode primary session for approved execution
  -> send workflow + Skill + ExecutionContract packet
  -> mirror OpenCode events / permissions / logs
  -> collect real diff
  -> run Vela verifier
  -> show Diff/Logs side panel and PR entry
```

Mocked OpenCode remains acceptable for unit tests. The demo path must use a real
OpenCode session, real target worktree, real diff, and real verification.

Moving clarification, context discovery, and planning narration fully into the
same OpenCode primary session is a P1a refinement. P0 may let Vela's artifact
pipeline produce those gates before handing the approved ExecutionContract to
OpenCode, as long as the product state remains explicit and auditable.

## Pre-Live OpenCode Gates

Before relying on real OpenCode execution in the MVP path, run a tiny live probe
against a disposable worktree:

```txt
attach or start OpenCode server
create/bind one primary session under the disposable worktree
send a workflow packet
observe SSE event shape
observe question event shape
observe permission request/response shape
verify directory/header binding
verify abort/status behavior
collect a small diff
dispose only resources Vela owns
```

Code-level guards must reject product/API requests that try to pass raw OpenCode
state:

```txt
frontend cannot submit OpenCode session IDs
frontend cannot submit OpenCode permission IDs
frontend cannot submit raw OpenCode directories
API DTOs cannot export OpenCode SDK types
OpenCodeRunner resolves raw refs only from the task runtime binding
```
