# Runtime / Orchestrator Boundary

## Status

Accepted Phase 1 backend start gate.

The implementation can begin with the interfaces listed in `docs/spikes/backend-start-gate.md`. Remaining OpenCode live probes validate adapter behavior; they are not product abstraction blockers.

## Decision Shape

Vela should not build a general agent runtime.

```txt
Vela does not own the generic agent loop.
Vela owns the workflow loop.
OpenCode owns the tool-capable runtime loop.
```

In practice:

```txt
Vela Workflow Orchestrator
  -> stage state
  -> artifact schemas
  -> Skill binding
  -> context contract
  -> local validators
  -> audit / verifier / PR handoff

OpenCode Runtime Adapter
  -> model/provider config
  -> tool-call loop
  -> file read/write/edit tools
  -> bash/tool execution
  -> permissions
  -> messages/events/diff/abort
```

This avoids the two bad extremes:

```txt
Bad A: Vela builds a weak homegrown AutoGPT/OpenCode runtime.
Bad B: Vela forwards PM text to OpenCode and calls the result a product.
```

## Why This Is Not Just Chat

The product surface is a task conversation, but the backend unit of progress is not a chat message.

The backend unit of progress is:

```txt
Task
Stage
Artifact
Gate
ExecutionRun
VerifierRun
PrArtifact
```

The minimum Vela loop is:

```txt
runStage(stage, inputs):
  load task state and upstream artifacts
  bind matching Skill contract
  render stage prompt and schema
  call model or OpenCode runtime adapter
  parse artifact candidate
  validate locally
  persist events and artifact version
  transition, retry, or ask for human gate
```

This is a workflow loop, not a generic agent loop. The tool-use loop stays inside OpenCode.

## What Vela Must Not Rebuild

Vela should not self-author these runtime capabilities:

```txt
generic LLM tool-calling loop
file read/edit/write tools
bash runner
diff engine
permission transport
abort/session/message streaming runtime
coding-agent edit strategy
provider/model configuration stack
```

Those are not the competition's differentiator, and a rushed implementation would be weaker than OpenCode.

## What Vela Must Own

Vela must self-author these product and evaluation-facing contracts:

```txt
Task state machine
Skill schema / registry / matcher
clarification slot policy
RequirementSpec schema
ContextManifest schema
DeliveryPlan schema
ExecutionContract schema
artifact versioning and stale graph
stage gates and validators
change policy auditor
verifier report
PR handoff
observability events
```

This is the boundary that prevents Vela from becoming an OpenCode wrapper.

## Execution Truth Source

P0 uses one OpenCode primary session per Vela task.

```txt
one Vela Task
  -> one task worktree
  -> one OpenCode primary session
       -> may invoke OpenCode subagents / Task-tool work
       -> emits tool events, permission requests, logs, and diff
```

The primary session is the task's execution fact source. Vela owns the
PM-to-PR product protocol over that source:

```txt
Vela-owned facts:
  requirement, DSL, Skill match, DeliveryPlan, ExecutionContract,
  audit result, VerifyReport, PrArtifact

OpenCode-owned facts:
  repository exploration, tool calls, subagent activity, session events,
  permission requests, execution transcript, worktree diff source

Vela projection:
  indexes OpenCode facts, persists selected raw references, normalizes task
  events, enforces gates, runs verifier, and exposes the Codex Web-like UI
```

Vela must not fork execution truth by running a second execution-time agent loop
over OpenCode events. During execution, user steering is recorded by Vela and
forwarded unchanged to the primary OpenCode session. Vela resumes model-driven
work only at explicit product stages such as clarification, plan generation,
audit summarization, or user-requested requirement changes.

## Context Assembly

Context assembly should be hybrid, but Vela must own the contract.

Recommended P0:

```txt
RequirementSpec
  -> Skill retrieval hints
  -> Vela repo index candidate generation
  -> OpenCode read-only exploration if needed
  -> ContextManifest candidate
  -> Vela validator
  -> ExecutionContract
```

Vela-owned pieces:

```txt
repo index: files, package scripts, routes, API surfaces, models, tests, imports/exports where practical
Skill hints: likely layers, allowed globs, forbidden globs, verification commands
ContextManifest schema: selected files, reasons, evidence, hashes, confidence, unknowns
Validator: path existence, repo containment, policy fit, evidence presence, file hashes
```

OpenCode-owned pieces:

```txt
read-only repository exploration
tool-based file/search inspection
ambiguity explanation
candidate manifest drafting
execution of approved implementation contract
```

This is not a claim that Vela's context search is smarter than mature coding agents. It is a claim that Vela can make context selection auditable, bounded, and aligned with a Skill contract.

P0 context should use the stronger-lite boundary:

```txt
Vela local deterministic candidate generation first.
OpenCode read-only child agent exploration second.
Vela validation and artifact persistence last.
```

Vela's local work is intentionally small and deterministic:

```txt
build repo index: files, package scripts, route/API/model/test surfaces where practical
apply Skill hints: likely layers, allowed globs, forbidden globs, verification commands
generate top-k candidate files or surfaces from RequirementSpec + Skill hints + repo index
```

OpenCode is still the main agentic context worker. It should inspect, reason, and fill evidence, but from inside the task's primary session lineage:

```txt
input: RequirementSpec, Skill hints, Vela top-k candidates, required ContextManifestCandidate schema
output: evidence, relevance reasons, confidence, known unknowns, missingContextCandidates
```

OpenCode cannot directly replace the Vela candidate set or promote its own
output to a final artifact. Vela decides whether missing candidates are accepted
and whether the final ContextManifest passes. Any read-only explorer result must
be tied back to the same Vela task, worktree, primary session, and message/event
reference.

## Read-Only Child Agent Boundary

Read-only is not a prompt convention.

```txt
Read-only must be a runtime permission structure.
```

Vela should reuse the Retinue lesson from OpenCode-native permission structure:

```txt
bind one OpenCode primary session for the task
allow only stage-approved subagent/Task-tool activity inside that primary session
derive activity permissions from:
  primary session permission rules
  primary agent permission rules
  requested subagent permission rules
overlay Vela stage policy
```

For read-only context/planning subagent activity:

```txt
allow: read, glob, grep, list, lsp if available
allow optional readonly_git bash: pwd, git status, targeted git diff, git show metadata, git ls-files
deny: edit, write, patch, apply_patch
deny: task unless Vela explicitly allows a nested topology
deny: todowrite unless the requested child agent explicitly allows it and Vela also allows it
deny: external_directory
deny: doom_loop
deny: interactive question
deny: arbitrary bash
```

This means Vela should not create a generic OpenCode session and merely prompt
"please be read-only". It should bind the task primary session and allow only
read-only activity whose OpenCode permissions make write attempts impossible or
visible as violations.

For execution activity:

```txt
allow: edits inside task worktree according to ExecutionContract
allow: verifier-related safe commands only when policy permits
ask/deny: external writes, destructive commands, network-sensitive commands, git commit/push
deny by default: nested task, external_directory, doom_loop
```

If P1 introduces nested OpenCode task/subagents, that topology must be explicit in Vela's stage policy. P0 should not allow arbitrary nested `task` from context/planning/execution stages.

## Session Topology

P0 should prefer one OpenCode primary session per task:

```txt
primary session:
  build-capable session bound to the task worktree
  receives clarification/context/plan prompts as product-stage messages
  may invoke read-only Explore/Scout/Plan subagents through OpenCode-native
  mechanisms when the current stage policy allows it
  receives the approved ExecutionContract for write-capable execution
```

The frontend still renders one continuous Codex Web-like task transcript. The user does not need to know how many OpenCode sessions are used.

The one-primary-session topology keeps task context coherent and avoids two
competing execution fact sources. Execution is still not launched directly from
raw PM text: it starts from Vela artifacts and an approved ExecutionContract.

OpenCode may be used as the runtime behind a Vela planning stage, but it must not receive the PM request as an unconstrained "do the whole task" prompt. Raw PM text can appear only as one input inside a Vela stage prompt that includes the stage goal, Skill constraints, required schema, and stop condition.

The execution session has a stricter rule:

```txt
Execution never starts from raw PM text.
Execution starts from an approved ExecutionContract.
```

Avoid treating OpenCode `SubtaskPartInput` or subagent output as a separate
Vela task/session in P0. Subagents are allowed only as primary-session internal
activity and evidence producers. Vela records their summarized result and raw
references, but the task's product controls, steering, abort, and diff remain
anchored to the primary session and worktree.

## Model Behavior Control

Vela should not rely on prompt quality alone.

Correct behavior is enforced through:

```txt
stage isolation
schema-constrained artifact output
local validation
read-only planning policy
execution policy and permissions
artifact gates
Vela-owned verifier runs
human confirmation gates
auditable events
```

If a model returns an invalid artifact, the stage does not progress. The orchestrator can retry with validation errors, ask a clarification question, or surface the failure.

Additional P0 rules:

```txt
stage transitions are computed by Vela, not by model text
model output can propose an artifact, but cannot directly choose the next stage
stage prompts receive only explicit upstream artifacts, not the full raw chat history by default
OpenCode runtime side effects enter Vela only through adapter events and validated artifacts
```

## Steering Boundary

During execution, the task input remains one input, not separate Chat/OpenCode modes.

P0 behavior:

```txt
Stop button -> Vela abort endpoint -> OpenCode abort through adapter
permission card -> Vela permission endpoint -> OpenCode permission reply through adapter
Run Verify -> Vela verifier
Retry -> new Vela execution run
plain execution text -> Vela records an execution_followup event and forwards the message body to OpenCode
requirement/plan change -> ask user to stop and return to the upstream artifact stage
```

This preserves the Codex Web-like steering intuition while keeping Vela as the control plane.

### Retry And Replay Boundary

User-initiated retry creates a new execution attempt. Vela models this with an
`execution_runs` row that is linked from the active runtime binding as
`currentExecutionRunId`.

```txt
Retry -> clear current attempt from runtime binding
Run   -> new ExecutionRun record
      -> clean isolated task worktree check
      -> new OpenCode primary session binding when using the OpenCode runner
      -> fresh execution session
```

Vela does not implement OpenCode session rewind, checkpoint restore, or state
fork as the product replay primitive. OpenCode raw session objects are preserved
for audit and event projection, but Vela-owned artifacts, task events,
execution-run records, verifier outputs, and PR artifacts remain the product
fact source for retry and future replay.

## Framework Choice

Do not make LangGraph, LangChain, Mastra, or a similar framework the main P0 orchestrator unless a later spike proves a concrete advantage.

Reason:

```txt
The hard part here is not a generic graph executor.
The hard part is Vela's artifact protocol, Skill contract, context manifest, OpenCode adapter boundary, and Conduit verifier.
```

A large agent framework would add another runtime abstraction above OpenCode and make ownership harder to explain. Vela's workflow loop is small enough to implement directly.

Allowed:

```txt
Use small libraries for schemas, persistence, queues, SSE, logging, or command execution.
Borrow design ideas from mature agent frameworks.
Keep the OpenCode adapter replaceable.
```

Not allowed for P0:

```txt
Let a framework own the Vela task state model.
Let a framework hide stage artifacts.
Let OpenCode or any framework decide when a task is deliverable without Vela gates.
```

## Implementation Interfaces That Can Proceed

These are safe to scaffold before every detail is final:

```txt
Task / TaskEvent / Artifact core types
Stage enum and transition reducer
Skill registry interface
Artifact store interface
ContextManifest schema and validator
ExecutionContract schema
OpenCodeRunner interface
Verifier interface
Repo/worktree interface
PR service interface
```

These should wait until live probes or later gates:

```txt
exact planning-session prompt compiler
execution-time free-text classification beyond the P0 rules above
any direct frontend control surface for OpenCode internals
any replay UI depending on OpenCode fork/revert/session-restore
```

## Locked Context Boundary

P0 context uses stronger-lite:

```txt
Vela deterministic repo index + Skill hints generate top-k candidates.
OpenCode read-only child agent fills evidence and proposes missingContextCandidates.
Vela validator decides the final ContextManifest.
```

This is the accepted boundary for Phase 1 scaffolding.

## Retinue Cross-Check

Retinue review was run on 2026-05-21.

Trusted completed review:

```txt
review-workflow-runtime-boundary
vela-retinue-permission-reuse-review
vela-context-opencode-main-agent-review
```

It agreed with the proposed boundary and highlighted four P0 hard lines:

```txt
OpenCode must not receive PM text as an unconstrained do-the-whole-task prompt.
Artifact validation must stay in Vela; OpenCode output is only a candidate.
Execution must start from Vela's ExecutionContract, not planning chat history.
Vela Verifier is the delivery gate; OpenCode self-report is not enough.
```

The Retinue permission reuse reviews added these design constraints:

```txt
Read-only must be enforced by child-session permissions, not prompt text.
Vela should derive child permissions from parent session/agent and requested child agent, then overlay stage policy.
Context should use stronger-lite: Vela top-k candidates first, OpenCode read-only child agent fills evidence and missing candidates, Vela validator decides.
P0 should deny arbitrary nested task from read-only and execution stages unless explicitly designed.
```

Additional Retinue attempts:

```txt
review-agent-loop-risk
review-context-framework-choice
no-tools-agent-loop-risk-rerun
no-tools-framework-choice-rerun
```

These returned directionally useful text, but Retinue marked them `stalled` because the read-only child emitted patch/write intent or failed recovery. They are not counted as formal evidence.

Full-plan Retinue audit on 2026-05-21:

```txt
full-requirements-plan-contradiction-review
full-opencode-readonly-boundary-review
full-implementation-readiness-review
```

All three returned useful advisory text but were marked `stalled` by Retinue because the read-only child emitted patch/write intent. They are not counted as formal evidence. Their advisory content did not identify a blocker after the stronger-lite context boundary and child-session permission boundary were written into the docs.
