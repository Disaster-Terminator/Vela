# Context Agent Boundary Hypothesis

## Status

This is a working hypothesis, not a locked implementation decision.

See also `docs/spikes/runtime-orchestrator-boundary.md`, which narrows the proposed decision:

```txt
Vela should not self-author a generic agent runtime.
Vela should self-author the workflow loop and context contract.
OpenCode should provide the tool-capable runtime loop.
```

The unresolved question is how much of Vela's context work should be self-authored versus delegated to OpenCode server/tooling. The current direction is:

```txt
Vela owns the Context Agent stage and context artifact.
OpenCode server may provide tool/model/runtime capability for that stage.
```

The important boundary is ownership of the contract, not whether the implementation calls OpenCode.

## Requirement Pressure

The competition asks for:

```txt
Skill / Agent / Orchestrator layering
context engineering beyond brute-force RAG chunking
clarification of ambiguous PM requirements
process artifacts and audit logs
new requirement modes via Skill registration
```

Therefore Vela cannot be just:

```txt
PM prompt -> OpenCode session -> diff
```

But Vela also should not build a full coding-agent runtime when OpenCode already provides model calls, tools, permission handling, events, abort, and diff.

## Proposed Split

### Skill

Skill defines the product/workflow contract, not a fixed file list.

It may provide:

```txt
intent examples
clarification slots
DSL shape
likely layers
retrieval strategy hints
change policy
verify commands
```

It should not hard-code the complete answer to context discovery. A public Conduit demo can include hints, but the framework must still work when the final task is not the demo task.

### Context Agent

Context Agent is a Vela stage.

It receives:

```txt
requirement artifact
skill match and retrieval hints
repo index
optional historical task memory
```

It can use:

```txt
local repo index
rg / git / parser-based search
OpenCode server read-only tools
OpenCode model/tool session
```

It outputs:

```txt
context-manifest.json
```

The manifest must include:

```txt
selected files
symbols/routes/API endpoints when available
relevance reasons
evidence snippets or line refs
file hashes
confidence
known unknowns
```

### OpenCode

OpenCode is allowed to power the Context Agent implementation, but it does not own the context contract.

For context discovery, OpenCode should run under a read-only policy. It may search/read/summarize, but it does not edit code and does not decide the Vela artifact graph.

For coding, OpenCode receives the execution packet containing:

```txt
requirement.md
delivery-plan.md
context-manifest.json
skill/change policy
verify commands
worktree path
permission policy
```

## Why This Is Not Brute RAG

The flow is not embedding top-k chunks into a prompt.

The intended context pipeline is:

```txt
requirement structure
skill retrieval strategy
repo index candidates
tool-verified evidence
ranked context manifest
auditable reasons
```

This gives evaluators something concrete to inspect: why these files were selected, what evidence supports them, and what is unknown.

## Execution Steering Hypothesis

During execution, the page input is an OpenCode steering input inside a Vela-governed session.

Default:

```txt
user steering text is forwarded verbatim to the active OpenCode session
Vela records it as a steering event
```

Vela still intercepts structured controls:

```txt
Stop button -> OpenCode abort
permission cards -> OpenCode permission reply
Run Verify -> Vela verifier
Retry -> new Vela execution run
Create PR -> Vela PR service
```

If the user wants to change the accepted requirement or plan, P0 should ask them to stop execution and return to the requirement/plan stage rather than silently rewriting the active execution prompt.

## Retinue Cross-Check

Retinue review found the core Context Agent split plausible, but it did not fully agree on steering.

Agreement:

```txt
Vela needs real Skill / Agent / Orchestrator components.
Context Agent should own context-manifest.json.
Context manifest with evidence, file hashes, confidence, and unknowns is stronger than brute-force RAG chunking.
OpenCode can be the execution runtime without making Vela a wrapper.
```

Concern from the architecture反方 review:

```txt
If P0 Context Agent is implemented entirely as a read-only OpenCode session,
evaluators may see context location as delegated to OpenCode rather than Vela-owned.

If execution steering is forwarded verbatim with no Vela command boundary,
Orchestrator loses control over execution-time user intent and the product may look like an OpenCode shell.
```

Opposing product review:

```txt
Verbatim steering best matches Codex Web intuition.
Low-confidence action classification should prefer pass-through.
Structured controls should be explicit and visibly acknowledged.
```

Current unresolved design axis:

```txt
Execution-time free text:
  Option 1: raw pass-through inside Vela-governed session
  Option 2: TaskMessage -> OrchestratorCommand -> append controlled execution_followup
  Option 3: hybrid, with explicit modes or confidence thresholds
```

This decision should be gated before implementation of the execution input. The rest of the backend skeleton can still proceed if the input boundary is kept behind a small interface.

## Open Question

The main design question is whether P0 Context Agent should be:

```txt
A. mostly local deterministic repo index/search with model ranking
B. a read-only OpenCode session that performs tool-based context search
C. hybrid: local candidates first, OpenCode/read-only model verification second
```

The current recommendation is now the hybrid shape:

```txt
Vela repo index + Skill hints first
OpenCode read-only exploration second when needed
Vela ContextManifest validation always
```

This is close to C, but with an explicit ownership rule: OpenCode may draft or verify context evidence, but Vela must own candidate generation inputs, manifest schema, validation, and artifact persistence.

Retinue反方 recommends locking P0 to A for stronger self-authored evidence and pushing C to P1. That is likely the safer judging posture unless implementation time allows C without weakening Vela ownership.
