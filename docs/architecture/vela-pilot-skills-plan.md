# Vela Pilot Built-In Skills Plan

Date: 2026-06-05

## Goal

Add Vela-owned built-in skills for `vela-pilot` so the default worker is
constrained by reusable workflow discipline instead of one large hand-written
prompt or hardcoded task classification.

This is the next step after adding `vela-pilot`.

## Non-Goals

- Do not implement Atlas/team-mode.
- Do not add completion/continuation hooks yet.
- Do not hardcode task routing in Vela code.
- Do not copy OMO boulder storage directly.
- Do not import local RTK or machine-specific conventions.

## Source Baseline

The first skill set should be adapted from proven local baselines, not invented
from scratch:

- OMO Sisyphus:
  - intent verbalization;
  - task/todo discipline;
  - clarify only when ambiguity affects the work;
  - plan as working artifact, not agent handoff.
- Superpowers:
  - test-driven-development;
  - systematic-debugging;
  - verification-before-completion.

Do not copy the heavy parts:

- Ultrawork mandatory plan agent;
- default multi-agent delegation;
- mandatory 3+ scenarios for every task;
- Atlas verification waves;
- mode activation slogans.

## Language

Skill bodies should be Chinese-first because Vela is being developed for a
Chinese-language ByteDance competition context.

Keep stable machine identifiers in English:

- `taskType`;
- `skill`;
- `review_ready`;
- `pr_ready`;
- file names and command names.

## Skill Layers

### Base Skills

Base skills apply to every `vela-pilot` task.

1. `vela-task-routing`
   - The worker reads the user's true intent before acting.
   - It explicitly states the task reading for non-trivial tasks.
   - It distinguishes implementation, bug fix, investigation, evaluation,
     documentation, and open-ended improvement.
   - It does not require user approval for every plan; it only asks when
     ambiguity would change the implementation.

2. `vela-step-discipline`
   - The worker breaks non-trivial work into small ordered steps.
   - Only one step is actively in progress at a time.
   - The plan/checklist is a working artifact, not a handoff boundary.
   - If evidence changes the approach, the worker updates the plan and continues.

3. `vela-verification`
   - The worker cannot claim completion without verification evidence.
   - It records exact commands and results.
   - If verification cannot run, it reports `not verified` with the concrete
     blocker.
   - Behavior changes need tests unless there is a concrete no-test rationale.

### Scenario Skills

Scenario skills are selected by `vela-pilot` after task reading. Vela should not
choose them by keyword rules in code.

First batch:

1. `vela-code-change`
   - General source-code modification workflow.
   - Inspect local patterns before editing.
   - Keep changes scoped.
   - Update tests or explain why not.

2. `vela-tdd`
   - Adapted from Superpowers TDD.
   - Prefer a failing test before implementation when practical.
   - Keep RED/GREEN loop lightweight; do not require oversized scenario matrices
     for small tasks.

3. `vela-debugging`
   - Adapted from Superpowers systematic debugging.
   - Reproduce or localize the failure before fixing.
   - Do not patch symptoms without a cause hypothesis.

4. `vela-frontend-change`
   - User-visible UI changes need focused tests and, when practical, real surface
     evidence.
   - Avoid broad visual redesign unless requested.

5. `vela-pr-draft`
   - Used after `review_ready` and user acceptance.
   - PR title/body are generated before `pr_ready`, not at button-click time.
   - PR draft includes summary, verification evidence, risks, and linked Vela
     task.

## Pilot Prompt Contract

`vela-pilot` should say, for non-trivial tasks:

```text
任务读取: <taskType>
默认技能: vela-task-routing, vela-step-discipline, vela-verification
场景技能: <selected scenario skills>
```

This is a model-visible declaration. Vela code should not infer task type by
string matching user input.

## Runtime Integration

First implementation should be profile-level and small:

- Generate built-in skill markdown files from
  `packages/opencode-runner/src/profile-files.ts`.
- Put them under the Vela-managed OpenCode profile, for example:
  `skills/vela-task-routing.md`.
- Build `agents/vela-pilot.md` from the same skill text at profile generation
  time. Do not rely on recursive `{file:...}` includes inside an agent prompt
  unless OpenCode's implementation is verified to support that.
- Require explicit scenario skill declaration in the Pilot prompt.
- Keep legacy `vela-plan`, `vela-build`, and `/build-plan` unchanged.

This is not a dynamic skill loader. In the single-agent MVP, task routing is a
prompt policy:

```text
taskType -> strategy
```

The worker reads the task, declares the selected strategy/skills, and then
executes. Vela code does not classify user input.

If OpenCode later provides a native skill-loader path for the current agent
session, follow OpenCode's existing convention instead of inventing a new loader.

## Gate Integration Later

Do not implement this in the first step.

Later Vela gates can check:

- a non-trivial task has a task reading;
- base skills are declared;
- selected scenario skills have matching evidence;
- `review_ready` has verification evidence;
- `pr_ready` has a stored PR draft.

This should be Vela-native gate logic, not copied OMO boulder state.

## Acceptance Criteria For First Implementation

- `vela-pilot` prompt references Vela built-in skills instead of carrying all
  workflow discipline inline.
- Base skill files are generated in the Vela OpenCode profile.
- Scenario skill files for the first batch are generated.
- Tests verify skill files exist and are referenced structurally.
- Tests do not assert long prompt wording.
- `pnpm --filter @vela/opencode-runner test` passes.
- `pnpm run opencode:refresh` shows the profile still includes `vela-pilot`,
  `vela-plan`, `vela-build`, and `/build-plan`.

## Open Questions

- Exact OpenCode native skill directory format should be verified against the
  vendored OpenCode code before implementation.
- Whether Vela should surface selected skills in the UI is deferred.
- Completion/continuation hook remains deferred until the Pilot path is stable.
