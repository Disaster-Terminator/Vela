# P0 Design Freeze

## Decision

P0 design is frozen for Phase 1 implementation.

This freeze follows:

```txt
local review of the competition requirements
local review of meta.md and pro.md
Retinue consistency review: freeze-design-consistency-review
Retinue requirements review: freeze-design-requirements-review
Retinue implementation split review: freeze-design-implementation-split-review
```

All three Retinue reviews completed without read-only write intent and agreed that the current design can be frozen. Their shared conclusion is:

```txt
The design is coherent and aligned with the competition.
The remaining blocker is implementation evidence, not architecture.
```

## Frozen Points

The following P0 decisions are locked unless a live implementation probe proves them wrong:

```txt
Vela owns the delivery protocol.
OpenCode is the authoritative backend runtime for the task's primary execution session, not the product protocol.
Vela owns the workflow/artifact/gate/control-plane layer over one OpenCode primary session; OpenCode owns the task's agent/chat runtime, tool-capable loop, questions, permissions, and internal task/subagent activity.
P0 uses one execution workspace/worktree and one OpenCode primary session per task.
Workflow phases are product states and artifact gates, not Vela-authored standalone agent runtimes.
Context uses stronger-lite: Vela candidates first, OpenCode read-only evidence fill second, Vela validation last.
Read-only means OpenCode runtime permissions/subagent policy, not prompt convention.
Frontend never calls OpenCode server directly.
OpenCode session/permission IDs do not become frontend product state.
The OpenCode primary session starts from a Vela workflow/Skill packet; code-changing execution starts from an approved ExecutionContract, not raw PM text.
Plain execution steering is forwarded through Vela as execution_followup.
Structured controls such as stop, permissions, retry, verify, and PR remain Vela API commands.
Verifier must run real Conduit scripts and must not fake lint when no lint script exists.
P0 replay is artifact stale tracking plus abort/retry/rerun, not OpenCode fork/revert/session-restore UI.
Primary demo is Article detail word count and reading time.
Backup demo is Popular Tags first-five highlighting.
```

## Incorporated Review Refinements

The freeze includes the small refinements raised by `meta.md`, `pro.md`, and Retinue:

```txt
Skill schema includes schemaVersion, version, dslSchema, evidenceRequired, approval triggers, and expected verify signals.
DSL is a semi-strong schema with intent, entity, layers, surfaces, fields, constraints, acceptance criteria, and verify commands.
ContextManifest includes selected files, rejected candidates, evidence status, file hashes, confidence, missing evidence, and unknowns.
Conduit paths are environment-driven through VELA_SANDBOX_REPO_PATH and VELA_WORKTREE_ROOT.
Conduit framework versions and scripts are discovered from the target repository package.json.
Task state after OpenCode execution is named diff_ready before audit.
```

## Not Frozen As Final Behavior

These remain implementation probes or later gates:

```txt
exact OpenCode event payload shape
exact permission request payload shape
exact child-session creation request body
exact model prompt wording for each stage
managed server fallback cleanup and Retinue coexistence
SubtaskPartInput runner
nested OpenCode task topology
full checkpoint replay UI
historical business-context recall
cross-stack type propagation
```

## Implementation Gate

Phase 1 should begin with protocol and state evidence, not with a polished UI:

```txt
pnpm workspace
core Zod schemas
orchestrator reducer
Skill registry and three P0 skills
DSL validator and slot-based clarifier
storage schema
repo worktree interface
OpenCodeRunner interface and permission derivation helper
verifier interface
Fastify API skeleton
Codex Web-like task page shell
```

Mocks are allowed only for unit tests and scaffold-stage adapter tests. The demo path must use real model calls, real Conduit worktree writes, real verification commands, and real PR creation.
