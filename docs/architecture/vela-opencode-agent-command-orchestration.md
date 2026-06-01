# Vela OpenCode Agent/Command Orchestration

Date: 2026-06-01

## Decision

Vela is an OpenCode enhancement layer, not a second agent framework.

The core orchestration model is:

```txt
Vela task
  -> task worktree
  -> Vela-owned OpenCode profile
  -> one bound OpenCode session starts in planning mode
  -> planner agent researches, asks questions, and writes one plan file
  -> user invokes a plan-to-build slash command
  -> builder agent executes the approved plan in the same task context
  -> Vela verifier independently checks the result
  -> PR handoff
```

Vela should use OpenCode-native extension surfaces wherever possible:

- `opencode.json` agent configuration;
- OpenCode command configuration and slash-command execution;
- OpenCode permissions, including `question`;
- OpenCode plugin hooks such as `chat.message`, `command.execute.before`, and
  `tool.execute.before`;
- thin custom tools only when they expose a real Vela control-plane capability.

Vela must not rebuild a heavy planner/executor runtime outside OpenCode.

## Why The Reset Is Needed

The current implementation simulates planning and execution by using OpenCode's
native `build` agent for both phases, sending Vela-built prompt packets from the
API, and patching session permissions when execution begins.

That shape is too implicit. The UI, API, event history, and permission updates
can disagree about whether the task is still planning, blocked on questions, or
ready to execute. It also encouraged product controls such as "revise plan" or
"continue editing plan" that duplicate work OpenCode should already do through
questions, steering, commands, and permissions.

The reset makes phase boundaries explicit in OpenCode instead of recreating them
in Vela.

## Agents

Vela should define two OpenCode agents. Final product names are intentionally
not fixed in this document; the names can change without changing the
architecture.

### Planner Agent

The planner is Prometheus-like:

- understand the user's actual requirement;
- inspect the real repository with read/search/LSP tools;
- ask OpenCode-native questions when an ambiguity affects implementation;
- discuss tradeoffs with the user in Chinese;
- write and maintain exactly one user-facing plan file;
- never modify product source, tests, dependencies, or repository config.

Planner permissions:

- allow `read`, `glob`, `grep`, `list`, `lsp`;
- allow `question`;
- allow `edit`/`write` only for the current task plan path;
- deny product file edits, shell execution, nested agent task tools, and todo
  tools.

The task plan path is:

```txt
.vela/tasks/<taskId>/plan.md
```

This is the only P0 workflow artifact. Vela should not create peer
`context.md`, `questions.md`, `notepad.md`, or `evidence.md` product artifacts.
Questions belong to OpenCode's question mechanism; context and evidence belong
inside the single living plan and the verifier/audit stream.

### Builder Agent

The builder executes only after the user invokes the plan-to-build slash command.

Builder responsibilities:

- read the accepted plan;
- implement only the approved scope;
- stop and ask/re-plan if repository evidence invalidates the plan;
- run relevant verification commands where possible;
- leave a real worktree diff for Vela to inspect;
- communicate progress and blockers in Chinese.

Builder permissions:

- allow product edits in the task worktree;
- allow safe verification/build commands;
- ask or deny for risky shell operations such as dependency install, destructive
  commands, or pushing;
- keep Vela-owned verifier and PR handoff outside the agent's authority.

## Slash Command Boundary

The phase transition should be a custom OpenCode slash command, not a Vela-only
floating dock state transition.

The command is conceptually "plan to build". Its final name can be changed later;
it should not have to copy OMO's `/start-work` name.

Command behavior:

1. The user invokes the command from the OpenCode shell, or a Vela UI shortcut
   sends the same command.
2. A Vela/OpenCode plugin intercepts command execution before the model runs.
3. The plugin verifies that the current task has a planner-written
   `.vela/tasks/<taskId>/plan.md`.
4. The plugin rejects the transition if the plan is missing, outside the current
   task, still contains blocking questions, or has no ready marker.
5. If accepted, the command runs with the builder agent and execution
   permissions.

The UI may expose a button later, but the button must only be a shortcut for the
same command. It must not maintain a separate "plan revision" state machine.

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
- provide an optional shortcut for the plan-to-build command.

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
  -> planner writes .vela/tasks/<taskId>/plan.md
  -> plan-to-build command is blocked when the plan is not ready
  -> plan-to-build command switches to builder when the plan is ready
  -> builder produces a real diff
  -> Vela verifier runs independently
```

Regression names should describe product failures directly:

- `planning_agent_cannot_edit_product_files`;
- `planner_question_blocks_plan_ready`;
- `plan_to_build_rejects_missing_plan`;
- `plan_to_build_switches_agent_and_permissions`;
- `builder_execution_produces_diff_before_verifier`;
- `ui_button_is_only_command_shortcut`.

## Non-Goals

This reset does not require:

- multi-agent OMO team mode;
- Metis/Momus-style model critique in P0;
- a rich right-side workbench before the backend flow works;
- backwards compatibility with the old plan-revision API;
- preserving misleading docs that describe the old abstraction.
