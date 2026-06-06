# Vela Sisyphus Pilot State Machine Plan

Date: 2026-06-06

## Goal

Make Vela's default Pilot path follow a Sisyphus-style full delivery loop while
staying inside OpenCode-native execution surfaces.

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

## State Machine Contract

The primary task stage machine stays small:

```text
requirement_ready
  -> planning
  -> plan_ready
  -> executing
  -> verifying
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
| `requirement_ready` | task exists, worktree exists, primary OpenCode session binding exists |
| `planning` | Pilot has been started or resumed and no ready plan artifact exists |
| `plan_ready` | `.vela/plan.md` exists, contains `<!-- vela:plan-ready -->`, and no pending OpenCode question blocks the plan |
| `executing` | user answered the OpenCode `Vela 下一步` question with `执行计划`, and Vela steered the same primary session |
| `verifying` | execution has source/test changes and verification command evidence is being collected |
| `pr_ready` | git commit exists for the task, `.vela/pr.md` is parseable, verification evidence is present, no pending question/permission remains |
| `pr_created` | Vela PR API returns a PR URL/number and records it |

### Blocking Overlay Derivation

| Overlay | Vela derives it from |
| --- | --- |
| `question` | OpenCode pending question list contains a current task/session question |
| `permission` | OpenCode pending permission list contains a current task/session permission |
| `runtime_error` | OpenCode/runtime event reports aborted, failed, unavailable, or incompatible runtime state |
| `verification_failed` | verification command evidence exists with non-zero/fail status after agent edits |

## Methodology Decision

Superpowers remains useful, but Vela should not require runtime loading of the
full Superpowers chain for default Pilot tasks.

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
  = Sisyphus intent gate
  + Sisyphus-Junior focused executor discipline
  + selected Superpowers rules embedded as compact Vela rules
  + Vela artifact/state contract
```

The model still gets a complete method. It just does not need to reason about
which Superpowers skill to load at every stage.

## Simplified Vela Method Sections

These sections should be embedded into `agents/vela-pilot.md` rather than loaded
as separate Superpowers skills.

### `vela-intent-gate`

- classify the current user message as answer, investigation, evaluation,
  fix, implementation, or open-ended improvement;
- do not carry implementation mode across turns;
- implement only when the current request or Vela continuation explicitly asks
  for implementation;
- challenge a flawed approach before implementing.

### `vela-question-gate`

- use OpenCode-native `question`;
- ask only when ambiguity changes the implementation, safety, or cost;
- ask one focused batch when multiple known decisions are blocking;
- allow later batches when earlier answers reveal new ambiguity;
- never end with plain text asking the user to choose.

### `vela-plan-contract`

- write exactly `.vela/plan.md`, relative to the current repo worktree cwd;
- include task reading, exact files, ordered steps, verification commands, risks,
  and acceptance criteria;
- append `<!-- vela:plan-ready -->` only when no blocking ambiguity remains;
- after the marker, immediately ask the OpenCode `Vela 下一步` question.

### `vela-execution-discipline`

- read `.vela/plan.md`;
- keep edits scoped to the plan and current user answers;
- inspect existing patterns before editing;
- add or update tests for behavior changes unless a concrete no-test rationale
  is recorded;
- use TDD when practical, but do not perform oversized RED/GREEN ceremony for
  simple or infrastructure-only changes;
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

- [ ] Update `pilotPrompt()` so it names Vela Sisyphus Pilot as the owner of
      the delivery loop.

  Required prompt text concepts:

  ```text
  Vela owns the task state projection.
  OpenCode owns the runtime.
  You are one Sisyphus-style Pilot worker for one Vela task lineage.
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
  ## Execution Discipline
  ## PR Handoff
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
  pilot contains Execution Discipline
  pilot contains PR Handoff
  pilot contains .vela/plan.md
  pilot contains .vela/pr.md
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

### Task 2: Simplify Execution Steer

**Files:**

- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`

- [ ] In `startPilotExecution()`, replace the execution continuation prompt
      that instructs the model to load Superpowers skills.

  Remove this concept:

  ```text
  继续前先用 OpenCode-native skill 工具加载
  superpowers/executing-plans
  superpowers/test-driven-development
  superpowers/verification-before-completion
  ```

- [ ] Replace it with a compact same-session Vela delivery steer:

  ```text
  用户已选择执行计划。继续作为 Vela Sisyphus Pilot 在当前同一个 OpenCode session 中执行当前计划。
  读取 .vela/plan.md。
  按 Vela Delivery Method 执行。
  验证通过后创建本地 git commit。
  提交成功后写 .vela/pr.md。
  如果遇到阻塞，用 OpenCode question 工具提问，不要用普通文本停住。
  不要 push，不要创建 PR。
  ```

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
  steer contains 用户已选择执行计划
  steer contains same OpenCode session
  steer contains .vela/plan.md
  steer contains .vela/pr.md
  steer contains git commit
  steer does not contain superpowers/executing-plans
  steer does not contain superpowers/test-driven-development
  steer does not contain superpowers/verification-before-completion
  steer does not contain /build-plan
  steer does not contain vela-build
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
- Execution continuation prompt no longer mentions Superpowers skills.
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

