# Vela Thread Handoff: Plan Gate Abstraction Reset

Date: 2026-06-01

## Why This Handoff Exists

The current thread repeatedly fixed visible symptoms in the Vela/OpenCode
workflow, but the user kept surfacing new contradictory states. The latest
trace made the deeper issue clear:

```txt
vela_trace=3b868342-4369-4d85-8886-0e48de2add5e:ses_17d9b38caffeSuyl3Q5njU3QIo
```

Observed product state:

- The dock showed plan-quality failure: "计划需要补充 / 计划缺少测试证据".
- The same UI also exposed "执行计划".
- After clicking execute, OpenCode received an "Accepted plan" execution prompt,
  while the dock still showed the old quality failure.
- The accepted plan included a broad "测试基础设施豁免清单" and wrong or weakly
  grounded file paths.

This is not just a UI bug. It is an abstraction bug.

## Current Beads State

Open issue:

```txt
Vela-3a1l [P0] Fix stale plan quality state and overbroad test exemption
```

Keep it open. It should be re-scoped as an abstraction reset, not implemented as
another local string/regex patch.

## Important: What Not To Do

Do not continue by adding more localized `if` checks, Chinese text matching, or
regular expressions to `plan-quality.ts` or the shell dock.

Wrong directions already attempted and reverted:

- Treating later `artifact_recorded` events as clearing older quality failures
  by scanning event history in the frontend.
- Tightening natural-language exemption regexes with more Chinese keywords.
- Adding path-missing checks into the current `ContextManifest` shape without
  fixing what the fields mean.

These make the bad abstraction more complicated and still trust model prose as
evidence.

## Root Abstraction Problems

### 1. Model Output Is Treated As Fact

The agent can write in `plan.md` that it checked test entrypoints, that tests are
not configured, or that a broad exemption applies. Current Vela code can then
accept that prose as evidence.

OMO/Superpowers do not solve this by hoping the model obeys. They assume the
model can drift, and require durable plan state plus verifiable evidence.

### 2. Events Are Used As Current State

`apps/opencode-shell/src/vela/vela-api.ts` derives `blockedReason` by scanning
historical `workspace_plan_quality_failed` events. After a later valid plan or
execution transition, old error events can still pollute the current dock.

Events should be audit history. They should not be the source of truth for
current action availability.

### 3. `plan.files` Has Too Many Meanings

The current flow treats plan files as if they can simultaneously mean:

- files inspected as context evidence;
- files expected to be modified;
- files allowed for execution;
- new files to create;
- test files;
- verify-only files.

This caused wrong paths and weakly grounded targets to enter the accepted
execution prompt.

### 4. Skill / DSL Still Leaks Authority

Earlier traces showed skill/DSL-derived constraints turning into business file
authority, such as "只改前端". Recent work partially demoted this, but the
workflow still has remnants of schema-first thinking: a typed artifact can make
the product look precise even when it is only parsing model prose.

Skill and DSL should be methodology/context hints, not implementation authority.

### 5. Plan Quality Is A Prose Gate Instead Of Evidence Gate

The current quality gate relies too much on natural language:

- "新增/更新测试"
- "测试基础设施豁免"
- "checked entrypoints"

The system needs structured evidence from the runtime and verifier instead:

- which files were actually inspected;
- which files are writable targets;
- which files are test targets;
- which verifier commands were run;
- exit codes and outputs;
- if exempted, which entrypoints were checked by tool output, not only prose.

### 6. UI Actions Are Not A State Machine Projection

"执行计划", "让 agent 修订计划", and "计划需要补充" must be mutually consistent
outputs from one current state. They should not be independently derived from
snapshot fields plus event history.

## Baseline To Re-read Before Coding

Start with these docs:

- `docs/operations/omo-superpowers-single-agent-research.md`
- `docs/operations/omo-superpowers-gap-analysis.md`
- `docs/superpowers/plans/2026-06-01-omo-superpowers-baseline-workflow-reset.md`
- `docs/architecture/vela-artifact-workflow-contract.md`

Key lesson: OMO/Superpowers are not "more prompt text". They are workflow
discipline:

- design/clarify before implementation;
- plan must be executable and grounded;
- tests before implementation where applicable;
- verifier evidence before completion;
- durable state prevents drift;
- events are audit/debug, not current truth.

## Recommended Target Shape

Introduce a current-state abstraction before patching more symptoms:

```txt
Task
  -> PlanAttempt(version, status)
  -> PlanEvidence
       - inspectedFiles
       - writableTargets
       - testTargets
       - verifyCommands
       - structuredExemptions
  -> GateResult(current, status, issues, repairAction)
  -> UserDecision(approve | request_revision | answer_question)
  -> ExecutionRun
  -> VerificationEvidence
```

Important boundaries:

- `plan.md` remains the living user-facing workflow document.
- Typed `PlanAttempt` is the current parsed/projection state for gates.
- `GateResult` is the current source of truth for UI actions.
- `events` remain append-only audit history.
- Skill/DSL only provide methodology and context hints.
- Execution prompt must use only an approved current `PlanAttempt`, not a stale
  or failed attempt.

## E2E / Observability Gap

The previous agent did not run a true end-to-end task from:

```txt
home requirement input
  -> shell routing
  -> planning
  -> plan quality gate
  -> user decision
  -> execution
  -> verification / repair / PR-ready state
```

It only ran endpoint tests, component tests, and single trace live checks. That
missed contradictory full-product states.

Next implementation should add an operator-grade live E2E/smoke that records:

- task id and `vela_trace`;
- stage transitions;
- current `PlanAttempt` and `GateResult`;
- visible shell action state;
- prompt dispatch attempts;
- execution start and stop;
- diff files;
- verifier commands and exit codes;
- final state.

This should be able to fail with a compact reason such as:

```txt
plan_gate_blocked_but_execute_visible
stale_quality_failure_after_plan_ready
execution_started_without_current_gate_pass
plan_claimed_test_exemption_without_evidence
```

## Concrete Next Steps

1. Reframe `Vela-3a1l` from "tighten current code" to "introduce current
   PlanAttempt/GateResult abstraction".
2. Write RED tests at API level first:
   - old quality-failure event plus newer passed plan must not show blocked UI;
   - current failed gate must not expose execute;
   - execution endpoint must re-check current gate before starting;
   - broad prose exemption alone must not satisfy evidence.
3. Define a structured evidence projection before implementation:
   - do not parse Chinese prose as the primary proof;
   - prefer tool-derived file existence, read/search evidence, verifier command
     records, and explicit typed exemptions.
4. Add or extend live E2E so a new task can be driven from user requirement to a
   terminal/repair state and produce an artifact log.
5. Only after that, update shell UI to project from `GateResult`.

## Current Worktree Note

Before this handoff, production-code and test experiments were reverted. The
only intentional pending change should be this handoff plus beads updates.
