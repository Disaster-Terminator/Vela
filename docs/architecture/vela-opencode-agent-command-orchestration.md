# Vela OpenCode Agent/Command Orchestration

Date: 2026-06-01

## Decision

Vela is an OpenCode enhancement layer, not a second agent framework.

The core orchestration model is:

```txt
Vela task
  -> dedicated task worktree used as OpenCode cwd
  -> Vela-owned OpenCode profile
  -> one bound OpenCode primary session
  -> agent plans, asks OpenCode-native questions, and writes .vela/plan.md
  -> Vela observes the post-plan question reply and stage transitions
  -> same agent/session executes, verifies, commits, and writes .vela/pr.md
  -> Vela API creates the PR from the agent-authored handoff
```

Vela should use OpenCode-native extension surfaces wherever possible:

- `opencode.json` agent configuration;
- OpenCode permissions, including `question`;
- OpenCode plugin hooks such as `chat.message`, `command.execute.before`, and
  `tool.execute.before`;
- OpenCode-native model/profile/session behavior.

Vela must not rebuild a heavy planner/executor runtime outside OpenCode. Vela's
own state machine is the product control plane: task stage, artifacts,
verification, and PR creation.

## Why The Reset Is Needed

Earlier designs overfit a planner/build-agent split and a plan-to-build slash
command. That created the wrong abstraction for Vela: OpenCode only exposes
coarse agent/profile-level permissions, so switching agents to simulate
fine-grained phase permissions made the workflow harder to reason about.

The current reset keeps one OpenCode primary session and makes phase boundaries
explicit in Vela's observable state:

- `planning`: agent gathers context, asks product-level questions, and writes a
  plan.
- `waiting_question`: OpenCode-native question/permission needs user input.
- `plan_ready`: `.vela/plan.md` is ready and the agent has asked the
  post-plan decision question.
- `executing`: the same session implements the approved plan.
- `verifying` / `verified`: Vela plugin/verifier observes tracked test evidence.
- `pr_ready`: `.vela/pr.md` exists, the worktree has a commit, and verification
  passed or is explicitly waived.
- `pr_created`: Vela API has created the GitHub PR.

The task artifact paths are always cwd-relative:

```txt
.vela/plan.md
.vela/pr.md
```

Do not create nested `.vela/tasks/<taskId>/...` artifacts inside the worktree.
The task id is already represented by the Vela task binding and OpenCode cwd.

## Plan Contract

`plan.md` is the human-readable source of truth for the task workflow.

Required content:

- goal and user-visible acceptance criteria;
- clarified answers or explicit remaining blockers;
- inspected repository context with concrete paths;
- implementation scope and non-goals;
- ordered execution steps;
- verification commands or justified test-surface exemption;
- risks and rollback notes where relevant.

Planner marks the plan ready only when no blocking ambiguity remains and the
plan is actionable:

```txt
<!-- vela:plan-ready -->
```

The marker is not proof by itself. It is only a handoff signal; Vela/plugin
checks still verify plan path, current task binding, and basic completeness.

## Vela Responsibilities

Vela owns:

- task creation and worktree lifecycle;
- OpenCode profile generation;
- agent, permission, command, and plugin configuration;
- current task binding to one OpenCode session lineage;
- projection of plan/question/permission/verifier status into UI;
- independent verifier execution;
- diff collection and PR handoff;
- audit logs for debugging.

Vela does not own:

- model loop scheduling;
- a separate planning conversation;
- synthetic `context/questions/evidence` artifact protocols;
- UI-only state machines that decide whether the agent may proceed.

## UI Stance

The right-side browser-style workbench is a product advantage, but it should not
lead the reset. Backend and workflow correctness come first.

P0 UI should stay thin:

- show the current OpenCode session;
- surface OpenCode questions and permissions;
- show the single plan path and readiness;
- show verifier and diff state;
- provide Vela-owned task controls such as Create PR / View PR once
  `pr_ready` or `pr_created` is observed.

Remove or deprecate product controls that imply Vela owns a separate planning
runtime, especially plan revision buttons and stale plan-decision docks.

## Cleanup Scope

Archive or delete documents and code paths that present old baselines as current
truth:

- `context.md` / `questions.md` / `notepad.md` / `evidence.md` as P0 artifacts;
- `/plan/revise` product flow;
- frontend plan-decision docks that derive current capability from stale event
  history;
- API prompt repair loops that ask the same `build` agent to revise a weak
  plan;
- prose-heavy plan gates that treat model claims as evidence;
- docs that describe PlanAttempt/GateResult as the product-level orchestration
  core.

Keep useful evidence:

- competition requirements;
- OpenCode extension-surface research;
- OMO and Superpowers conclusions that support planning-before-build,
  question-first clarification, single plan files, and verifier evidence;
- current runtime/profile docs that remain accurate after the reset.

## Verification Strategy

The reset is only valid when a live task can prove the full path:

```txt
requirement
  -> planner session starts
  -> planner asks question if needed
  -> agent writes .vela/plan.md
  -> post-plan OpenCode question is answered by the user
  -> same session executes and produces a real diff
  -> agent writes tracked test evidence and .vela/pr.md
  -> Vela verifier runs independently
  -> Vela marks pr_ready and the UI creates a PR through the API
```

Regression names should describe product failures directly:

- `planning_agent_cannot_edit_product_files`;
- `planner_question_blocks_plan_ready`;
- `post_plan_question_blocks_execution_until_answered`;
- `execution_produces_diff_before_verifier`;
- `pr_ready_requires_commit_pr_handoff_and_verification`;
- `ui_button_creates_pr_only_after_pr_ready`.

## Non-Goals

This reset does not require:

- multi-agent OMO team mode;
- Metis/Momus-style model critique in P0;
- a rich right-side workbench before the backend flow works;
- backwards compatibility with the old plan-revision API;
- preserving misleading docs that describe the old abstraction.
