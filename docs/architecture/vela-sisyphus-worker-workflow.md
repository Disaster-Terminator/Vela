# Vela Sisyphus Worker Workflow

Date: 2026-06-05

## Decision

Vela freezes the current plan/build handoff path as a compatibility and advanced
workflow. The default MVP workflow moves to a Sisyphus-style single task worker.

The existing plan/build assets are not deleted:

- generated OpenCode agents;
- slash commands;
- permission profiles;
- task/worktree plumbing.

They should not receive new product-surface development as the default workflow.
They remain available while Vela migrates the default entry point to the
Sisyphus worker model.

## Why

The current plan/build shape is too close to the Prometheus + Atlas delegation
model: one planner prepares work and another executor receives it. Even with only
two agents, that model creates a handoff surface:

- the frontend can show build while the backend still has plan permissions;
- the task, session, agent, and worktree can drift apart;
- `/build-plan` becomes an agent switch instead of a task lifecycle transition;
- fixes tend to patch state synchronization rather than simplify the product
  abstraction.

Vela's MVP needs a lighter default: one task worker that can plan, execute,
verify, revise, and prepare PR handoff inside one task lineage.

## Default User Flow

The default Vela entry point is not "create a plan, then hand it to build." The
default entry point is:

```text
user enters a requirement
  -> Vela starts or resumes the task worker
  -> the worker explores the repository
  -> the worker asks clarifying questions when needed
  -> the worker writes or updates the task plan
  -> the worker edits files
  -> the worker writes or updates tests when the task requires tests
  -> the worker runs verification
  -> the worker summarizes evidence and asks for review
  -> the worker revises, prepares PR handoff, or continues based on user choice
```

The plan is an artifact owned by the worker. It is not a boundary between two
product actors.

The worker may pause for user approval before risky execution, but approval is a
decision gate inside the same worker loop. It is not a handoff to another agent.

For MVP, a successful task should feel like:

> I described the feature or bug. Vela explored, clarified, planned, changed the
> code, verified it, showed me the evidence, and got it ready for review or PR.

If the user asks for changes after review, the same task worker continues in the
same task/worktree/session lineage.

## Target Abstraction

The default Vela task is handled by one Sisyphus-style worker:

```text
read_task
  -> plan
  -> clarify_when_needed
  -> user_decision_when_needed
  -> execute
  -> verify
  -> review_with_user
  -> revise_or_pr
```

The task has one primary lineage:

- one Vela task id;
- one primary OpenCode session lineage;
- one worktree;
- one plan file;
- one verification and handoff trail.

The worker can change mode during the lifecycle. The mode change belongs to the
same task; it is not a handoff to a different product-level actor.

## Role Of Plan/Build

`Vela-plan` and `Vela-build` may continue to exist during migration, but their
target meaning changes:

- they are OpenCode control-plane profiles, not product-level actors;
- `plan` means low-risk planning/research/question mode;
- `build` means execution mode with write and verification authority;
- switching modes must preserve the same task, session lineage, and worktree.

The default Sisyphus path should not require the user to know whether Vela is in
`plan` or `build`. That distinction is runtime plumbing. The user gives the task;
the worker owns the loop.

`/build-plan` can remain as a compatibility command, but its product meaning must
be:

> The user approved the current plan. Move the same Sisyphus worker into execute
> mode for the same task lineage.

It must not mean:

> Start a separate executor and hope the frontend, backend, task, and permission
> state converge.

## OMO Baseline To Borrow

Vela should borrow the lightweight Sisyphus parts of OMO:

- a default capable worker, not a default agent team;
- explicit task reading before work starts;
- plan, execution, verification, and completion as one work loop;
- active work state comparable to OMO's boulder concept;
- skills selected by the worker for the task;
- a user decision point after planning and after review.

Vela should not copy the heavy Prometheus + Atlas path for MVP:

- no default planner/executor delegation;
- no default multi-agent team mode;
- no default verification waves;
- no Atlas-style category orchestration as the main task path.

Those can return later as optional review or delegation features after the
single-worker lifecycle is stable.

## Task Reading Contract

The worker must explicitly state how it reads the task before committing to a
plan or implementation strategy.

Example:

```markdown
## Task Reading

I read this task as: frontend-behavior-change

Why:
- It changes user-visible UI behavior.
- It requires regression coverage and a real UI or component-level check.

Not reading it as:
- docs-only, because product behavior changes.
- backend-contract-change, because the API shape is unchanged.

Confidence: high
```

The worker also declares a workflow profile:

```markdown
## Workflow Profile

taskType: frontend-behavior-change
requiredSkills:
  - vela-tdd
  - vela-frontend-change
  - vela-verification
requiredEvidence:
  - changed or added test, or explicit no-test rationale
  - focused test command result
  - build or typecheck command result
  - real-surface check when the change is user-visible
```

Vela does not classify tasks by hardcoded keyword rules in the core stage
machine. The worker declares the reading; Vela gates verify the evidence expected
by that declaration.

## Stage Machine

The core stage machine stays small:

```text
planning
  -> plan_ready
  -> executing
  -> verifying
  -> review_ready
  -> pr_ready
  -> pr_created
```

Workflow profiles select required evidence. They do not create separate stage
machines.

Adding a new demand pattern means adding or updating a workflow profile or skill,
not adding `if taskType === ...` branches to core orchestration.

## User Decision Gates

After planning, Vela should ask the user what to do next:

- execute the plan;
- request high-standard review of the plan;
- revise the plan.

For MVP, high-standard review may be a placeholder or follow-up issue. The stable
path is execute/revise.

After execution and verification, Vela should ask the user what to do next:

- accept and prepare PR handoff;
- continue modifying in the same task/worktree/session lineage;
- ask the worker to self-review and propose remaining issues.

This handles user dissatisfaction without treating the task as finished just
because the agent claimed completion.

## Skill Role

Skills are method modules used by the worker prompt and runtime profile. They are
not the orchestration layer.

The orchestration layer is:

- Vela task/worktree/session binding;
- Vela-generated OpenCode profiles, commands, permissions, and plugin hooks;
- Vela verifier and handoff gates.

Skills provide reusable discipline inside that orchestration, for example:

- `vela-tdd`;
- `vela-verification`;
- `vela-frontend-change`;
- `vela-api-change`;
- `vela-pr-draft`.

The worker selects skills in the workflow profile. Vela verifies that the
required evidence exists before advancing.

## Migration Policy

Freeze the plan/build handoff path:

- do not delete it;
- do not make it the default entry point for new MVP work;
- fix only compatibility bugs needed to keep existing tasks usable;
- avoid adding new product features to that path.

Develop the Sisyphus worker path as the default:

- default new task entry uses the worker lifecycle;
- plan/build profile switching, if reused, is an implementation detail;
- work must stay bound to one task id, one session lineage, one worktree, and one
  plan file.

Introduce multi-agent work later:

- high-standard plan review;
- specialist verification;
- parallel investigation;
- Atlas-style team mode.

These are optional extensions after the single-worker path is reliable.

## Pinned Principle

Vela's MVP is not a planner handing work to an executor. It is one Sisyphus-style
task worker moving through planning, execution, verification, review, and PR
handoff. Existing plan/build machinery is frozen as compatibility infrastructure
and may be reused as permission/profile plumbing, but it is not the default
product abstraction.
