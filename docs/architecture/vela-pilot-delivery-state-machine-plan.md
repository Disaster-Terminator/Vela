# Vela Pilot Delivery State Machine Plan

Date: 2026-06-06

## Goal

Make Vela's default Pilot path follow a complete delivery loop while staying
inside OpenCode-native execution surfaces.

The default path should be:

```text
requirement
  -> same OpenCode Pilot session plans
  -> OpenCode question handles user decisions
  -> same OpenCode Pilot session executes
  -> agent commits locally and writes .vela/pr.md
  -> Vela creates PR through API/UI
```

## Non-Goals

- Do not create a second Vela-owned agent runtime.
- Do not add a new Vela skill loader.
- Do not delete legacy `vela-plan`, `vela-build`, or `/build-plan`.
- Do not move PR creation into the agent.
- Do not require full live E2E for every prompt wording change.

## Architecture Decision

Vela should use OpenCode as the runtime and Vela as the task-level projection.

OpenCode owns:

- agent/profile selection;
- session message loop;
- tool execution;
- `question`;
- `permission`;
- plugin hooks;
- command execution;
- worktree cwd.

Vela owns:

- task id;
- worktree binding;
- primary OpenCode session lineage;
- artifact paths `.vela/plan.md` and `.vela/pr.md`;
- task stage projection;
- PR creation API/UI;
- operator diagnostics.

The core rule is:

```text
OpenCode events + worktree artifacts + git facts -> Vela task stage projection
```

Agent prose is never state truth. Agent prose can explain facts, but Vela
advances stages only from observable artifacts, events, and git state.

Task worktrees should be created from the refreshed upstream baseline when a
remote tracking branch exists. Updating remote refs before `git worktree add`
avoids starting a new Vela task from a stale local `HEAD` while leaving the
base repository working tree untouched.

## State Machine Contract

The primary task stage machine stays small:

```text
planning
  -> plan_ready
  -> executing
  -> pr_ready
  -> pr_created
```

Waiting conditions are overlays, not main stages:

```text
blocking: none | question | permission | runtime_error | verification_failed
```

### Stage Derivation

| Stage | Vela derives it from |
| --- | --- |
| `planning` | Pilot has been started or resumed and no ready plan artifact exists |
| `plan_ready` | `.vela/plan.md` exists, contains `<!-- vela:plan-ready -->`, and no pending OpenCode question blocks the plan |
| `executing` | user answered the OpenCode `Vela 下一步` question with `执行计划`; Vela records the execution projection while the same agent continues from the question answer |
| `pr_ready` | git commit exists for the task, `.vela/pr.md` is parseable, verification evidence is present, no pending question/permission remains |
| `pr_created` | Vela PR API returns a PR URL/number and records it |

`verifying` may remain as a compatibility or verifier-run stage where existing
code already uses it, but the default Pilot path should treat verification as an
evidence gate inside `executing` until there is a separate stable verifier owner.

### Blocking Overlay Derivation

| Overlay | Vela derives it from |
| --- | --- |
| `question` | OpenCode pending question list contains a current task/session question |
| `permission` | OpenCode pending permission list contains a current task/session permission |
| `runtime_error` | OpenCode/runtime event reports aborted, failed, unavailable, or incompatible runtime state |
| `verification_failed` | verification command evidence exists with non-zero/fail status after agent edits |

## Methodology Decision

Superpowers remains useful, but Vela should not expose the full upstream
Superpowers skill bodies or load the whole chain for default Pilot tasks.

Current heavy path:

```text
using-superpowers
  + brainstorming
  + writing-plans
  + executing-plans
  + test-driven-development
  + verification-before-completion
```

New default path:

```text
Vela Delivery Method
  = compact Vela Pilot profile
  + agent-loaded lightweight skills
  + OpenCode-native question/permission tools
  + Vela artifact/state contract
```

The model still gets a complete method. It receives the part needed for the
current state instead of carrying every upstream Superpowers skill in the initial
prompt. Vela does not send a separate execution continuation prompt.

### Permission Model

Pilot permissions are not part of the task stage machine.

The default Pilot path uses one OpenCode agent profile for the whole task
lineage. It has worktree write permission from the start because the product
model is one responsible worker, not a separate planner/executor handoff.
State transitions such as `planning -> executing` disclose method and update UI
projection; they do not grant or revoke write permission.

Risk is controlled by narrower mechanisms:

- OpenCode-native `question` for user decisions;
- OpenCode-native `permission` for risky tool execution;
- Vela plugin hooks for mechanical delivery guardrails such as no direct push,
  no direct GitHub PR creation, verification before completion, local commit,
  `.vela/pr.md` handoff, and blocking execution-stage questions that turn fixed
  delivery duties back into user choices;
- Vela API/UI owns PR creation after `pr_ready`.

Following the OpenCode-plugin boundary used by OMO-style hooks, Vela plugin
hooks should validate observable protocol facts and tool behavior. They should
not try to judge whether the agent asked enough product questions from plan text
alone; that belongs in the stage prompt and skills.

Legacy planner/build profiles may remain for compatibility, but they are not the
default Pilot abstraction.

### Stage Skill Disclosure

| State or transition | Skill disclosure |
| --- | --- |
| enter `planning` | Vela prepares the OpenCode shell target and initial `vela:` prompt; load compact `superpowers/writing-plans` once the prompt is submitted |
| planning behavior change | load compact `superpowers/brainstorming` before writing the plan |
| unclear planning | use OpenCode-native `question`; multiple focused batches are allowed when new ambiguity appears |
| `plan_ready` | none; ask the Vela post-plan `question` |
| enter `executing` | agent receives the `执行计划` question answer and loads compact `superpowers/executing-plans` in the same Pilot session |
| execution behavior change | `executing-plans` must load compact `superpowers/test-driven-development` before production behavior edits |
| confusing execution failure | `executing-plans` may load compact `superpowers/systematic-debugging` |
| completion, commit, PR handoff | `executing-plans` must load compact `superpowers/verification-before-completion` |
| `pr_ready` / `pr_created` | none; Vela API/UI owns PR creation |

The OpenCode-native skill tool still performs loading. Vela only provides the
initial profile files, forwards question answers, and projects task state from
OpenCode events, worktree artifacts, and git facts.

## Simplified Vela Method Sections

These sections should be split between the initial `agents/vela-pilot.md`
profile and lightweight stage skills.

### `vela-intent-gate`

- classify the current user message as answer, investigation, evaluation,
  fix, implementation, or open-ended improvement;
- do not carry implementation mode across turns;
- implement only when the current request explicitly asks for implementation or
  the OpenCode question answer is `执行计划`;
- challenge a flawed approach before implementing.

### `vela-question-gate`

- use OpenCode-native `question`;
- ask only when ambiguity changes safety, cost, user-visible behavior, public-contract compatibility, business data semantics, validation, or success criteria, and the decision belongs to the user/PM;
- do not ask PMs to choose backend route names, API endpoint style, DB/table/migration shape, controller/service organization, or testing implementation; infer those from repo constraints and record them as technical assumptions or evidence-backed decisions;
- never hide implementation-changing decisions inside plan assumptions;
- ask one focused batch when multiple known decisions are blocking;
- allow later batches when earlier answers reveal new ambiguity;
- never end with plain text asking the user to choose.

### `vela-plan-contract`

- write exactly `.vela/plan.md`, relative to the current repo worktree cwd;
- include task reading, exact files, ordered steps, verification commands, risks,
  and acceptance criteria;
- include confirmed decisions, low-risk assumptions, and RED/GREEN test-first
  steps for every changed behavior surface;
- every confirmed decision must cite its source inline: `[需求原文]`,
  `[用户回答]`, or `[仓库约束]`; this is a planning-method requirement, not a
  plugin hard gate;
- treat behavior-changing assumptions, missing test strategy, or static-only
  verification as plan blockers;
- append `<!-- vela:plan-ready -->` only when no blocking ambiguity remains;
- after the marker, immediately ask the OpenCode `Vela 下一步` question.

### `vela-execution-discipline`

- read `.vela/plan.md`;
- keep edits scoped to the plan and current user answers;
- inspect existing patterns before editing;
- for new features, bug fixes, refactors, or behavior changes, load and follow
  compact `superpowers/test-driven-development` before production behavior
  edits;
- if the approved plan lacks required RED/GREEN coverage, treat that as a plan
  gap and ask/revise before editing;
- do not perform RED/GREEN ceremony for prompt-only, generated-code, or pure
  configuration changes;
- use a real surface QA step for changed behavior; tests passing is required
  evidence but not the whole completion gate;
- static inspection, grep, or source reading can supplement verification but
  must not replace behavior tests or surface QA;
- after the first successful focused verification, stop re-verifying unless a
  later edit changes the verified surface;
- after three distinct failed approaches, stop and ask/report rather than
  continuing random fixes.

### `vela-pr-handoff`

- after verification passes, review `git status` and diff;
- create a local git commit in the bound worktree;
- write `.vela/pr.md` with Chinese PR title, body, verification evidence,
  branch, commit SHA, and task id;
- do not push or create a PR from the agent;
- Vela API/UI creates the PR from `.vela/pr.md`.

## Implementation Tasks

### Task 1: Replace Pilot Prompt Ownership

**Files:**

- Modify: `packages/opencode-runner/src/profile-files.ts`
- Modify: `packages/opencode-runner/tests/profile-files.test.ts`

- [ ] Update `pilotPrompt()` so it names Vela Pilot as the owner of the delivery
      loop.

  Required prompt text concepts:

  ```text
  Vela owns the task state projection.
  OpenCode owns the runtime.
  You are one responsible Pilot worker for one Vela task lineage.
  ```

- [ ] Remove the `## Required Skill Use` section from `pilotPrompt()`.

  Expected removed concepts:

  ```text
  superpowers/using-superpowers
  superpowers/brainstorming
  superpowers/writing-plans
  superpowers/executing-plans
  superpowers/test-driven-development
  superpowers/verification-before-completion
  ```

- [ ] Add compact sections matching:

  ```text
  ## Vela Delivery Method
  ## Intent Gate
  ## Question Gate
  ## Plan Contract
  ## Post-Plan Decision Gate
  ```

- [ ] Update profile tests so they assert structural contracts instead of long
      Superpowers wording.

  Expected assertions:

  ```text
  pilot contains Vela Delivery Method
  pilot contains Intent Gate
  pilot contains Question Gate
  pilot contains Plan Contract
  pilot contains .vela/plan.md
  pilot contains .vela/pr.md
  pilot contains superpowers/writing-plans
  pilot contains superpowers/brainstorming
  pilot does not contain superpowers/using-superpowers
  pilot does not contain REQUIRED SUB-SKILL
  pilot does not contain /build-plan
  pilot does not contain TodoWrite
  ```

- [ ] Run:

  ```bash
  rtk pnpm --filter @vela/opencode-runner test
  ```

  Expected result: profile tests pass.

### Task 2: Remove Execution Steer

**Files:**

- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`

- [ ] In `startPilotExecution()`, remove the execution continuation prompt.
      The OpenCode `question` answer is the only signal the same agent needs to
      continue from `plan_ready` into execution.

- [ ] Keep existing relative artifact path guarantees:

  ```text
  .vela/plan.md
  .vela/pr.md
  no absolute worktree path
  same Pilot session
  ```

- [ ] Update API tests around the `执行计划` question response.

  Expected assertions:

  ```text
  respondQuestion receives 执行计划
  task stage becomes executing
  runtime status becomes executing
  execution_run artifact is recorded
  runtimeAdapter.steer is not called
  ```

- [ ] Run:

  ```bash
  rtk pnpm --filter @vela/api test
  ```

  Expected result: API tests pass.

### Task 3: Keep Legacy Plan/Build As Compatibility Only

**Files:**

- Modify: `packages/opencode-runner/src/profile-files.ts`
- Modify: `packages/opencode-runner/tests/profile-files.test.ts`

- [ ] Keep `vela-plan`, `vela-build`, and `commands/build-plan.md` generated.

  Expected profile facts:

  ```text
  config.agent["vela-plan"] exists
  config.agent["vela-build"] exists
  config.command["build-plan"] exists
  default hidden OpenCode plan/build remain hidden
  ```

- [ ] Update tests so default Pilot does not depend on legacy build.

  Expected assertions:

  ```text
  vela-pilot is visible
  vela-plan is visible or compatibility-available
  vela-build is visible or compatibility-available
  pilot prompt does not mention /build-plan
  planner prompt does not tell user to type /build-plan
  ```

- [ ] Do not delete vendored Superpowers skill files in this step.

  Reason: legacy `vela-plan` and `vela-build` may still reference them until a
  separate compatibility cleanup lands.

- [ ] Run:

  ```bash
  rtk pnpm --filter @vela/opencode-runner test
  ```

  Expected result: compatibility profile tests pass.

### Task 4: Document State Projection In Operator Diagnostics

**Files:**

- Modify: `apps/api/scripts/track-task.mjs`
- Modify: `apps/api/tests/track-task.test.mjs`

- [ ] Add compact diagnostic lines for:

  ```text
  stage source: api | artifact | local_trace
  blocking overlay: none | question | permission | runtime_error | verification_failed
  active artifact paths: .vela/plan.md, .vela/pr.md
  heavy workflow smell: superpowers runtime chain detected
  runtime interruption smell: OpenCode instance disposed while session processor active
  ```

- [ ] Keep diagnostics bounded. Do not dump full OpenCode logs.

- [ ] Add a fixture test with local log lines:

  ```text
  service=default directory=.../worktree disposing instance
  service=session.processor session.id=ses_... error=Aborted process
  ```

  Expected report:

  ```text
  runtime interruption smell: disposed active OpenCode instance
  ```

- [ ] Add a fixture test where a trace contains multiple Superpowers skill
      loads.

  Expected report:

  ```text
  heavy workflow smell: Superpowers runtime chain detected
  ```

- [ ] Run:

  ```bash
  rtk pnpm --filter @vela/api test -- track-task
  ```

  Expected result: track-task tests pass.

### Task 5: Refresh Profile Without Killing Active Work

**Files:**

- Modify: `scripts/quality-gate-lib.mjs`
- Modify: `scripts/opencode-refresh.mjs` only if the script's default behavior
  must change for dev safety
- Modify: existing tests under `apps/api/tests/dev-runtime.test.mjs` if refresh
  semantics are changed

- [ ] Ensure quality gates and normal profile refreshes use:

  ```bash
  rtk pnpm run opencode:refresh -- --skip-dispose
  ```

  Expected result: generated profile updates without disposing active task
  instances.

- [ ] Keep explicit dispose available for manual repair flows.

  Expected command remains valid:

  ```bash
  rtk pnpm run opencode:refresh
  ```

  Expected behavior: may dispose OpenCode instances when the operator
  intentionally asks for a full refresh.

- [ ] Run focused tests for refresh semantics:

  ```bash
  rtk pnpm --filter @vela/api test -- dev-runtime
  ```

  Expected result: dev runtime tests pass.

### Task 6: Final Verification And Commit

**Files:**

- No new source files beyond the files above.

- [ ] Run focused package tests:

  ```bash
  rtk pnpm --filter @vela/opencode-runner test
  rtk pnpm --filter @vela/api test
  ```

  Expected result: both packages pass.

- [ ] Run repo typecheck:

  ```bash
  rtk pnpm run typecheck
  ```

  Expected result: TypeScript typecheck passes.

- [ ] Run full unit test suite only once at the end:

  ```bash
  rtk pnpm run test
  ```

  Expected result: tests pass.

- [ ] Refresh generated OpenCode profile without disposing active tasks:

  ```bash
  rtk pnpm run opencode:refresh -- --skip-dispose
  ```

  Expected result: profile refresh succeeds and reports skipped dispose.

- [ ] Inspect git state:

  ```bash
  rtk git status --short
  rtk git diff --stat
  ```

  Expected result: only planned files changed.

- [ ] Commit and push with repository scripts:

  ```bash
  scripts/committer -am "fix: simplify Vela Pilot delivery method"
  scripts/pusher
  ```

  Expected result: commit created, remote up to date.

## Acceptance Criteria

- Default `vela-pilot` no longer requires loading the Superpowers runtime chain.
- Default `vela-pilot` still contains a complete delivery method.
- Vela no longer sends an execution continuation prompt after `执行计划`; the
  agent continues from the OpenCode question answer.
- Vela task state remains a projection of OpenCode events, artifacts, and git
  facts.
- Legacy plan/build assets remain available as compatibility infrastructure.
- Operator diagnostics can distinguish heavy workflow smell from runtime
  dispose interruption.
- Normal profile refresh in quality gates does not dispose active task
  instances.
- No full live E2E is required for prompt-only changes; focused tests and
  trace diagnostics are the inner loop.

## Risk Notes

- Removing Superpowers runtime loading may reduce method detail unless the Vela
  Delivery Method is explicit enough. Keep TDD, verification, debugging, and
  PR handoff rules embedded in Pilot.
- Legacy `vela-plan` and `vela-build` still reference Superpowers. That is
  acceptable for this step because they are compatibility paths.
- A future cleanup can replace legacy plan/build prompts with the same Vela
  Delivery Method, but that should not block the default Pilot fix.
