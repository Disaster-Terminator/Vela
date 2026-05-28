# OMO / Superpowers Gap Analysis

Date: 2026-05-28

## Sources

This analysis uses the synced OMO default branch, not a stale feature worktree:

```txt
/home/raystorm/projects/oh-my-openagent origin/HEAD -> origin/dev
commit 105a7ea5e66feb2b7790dc8a95ec8298cd825438
temporary read-only worktree: /tmp/omo-origin-dev-105a7ea
```

Retinue read-only cross-checks were used as secondary review:

```txt
job_e5e9c06a-f891-4f8d-8b38-3df84980c037: OMO default workflow audit
job_999799e7-8db8-4f9f-b1fe-3c21dbda7747: Vela competition gap audit
```

Local Vela evidence was checked in `README.md`, `plan.md`,
`docs/spikes/*`, `docs/operations/runtime-event-mapping.md`,
`apps/api/src/index.ts`, `apps/web/src/runtimeTimelineView.ts`, and
`packages/skills/src/index.ts`.

## Competition Bar

The MVP bar is not "a chat UI around OpenCode". It is a real PM-to-PR chain:

```txt
PM input -> clarification -> plan -> module location -> code change in real
Conduit repo -> lint/unit/build verification -> PR
```

The judging pressure points that matter most for Vela now:

- Real frontend + Node backend + AI orchestration, not a single-end demo.
- No fake repo, fake model calls, fake verification, or fake PR signal.
- Skill extensibility: a new demand pattern should be added by registering a
  Skill package, not by editing orchestrator mainline logic.
- Breakpoint replay, cross-stack consistency, observability, context feedback,
  and clarification depth are score multipliers after the P0 chain is stable.
- The demo should be Chinese-first because the user and task context are
  Chinese, and because raw English system prompts leaking into the UI look like
  implementation leakage rather than product behavior.

## Current Vela Position

Vela's boundary is directionally correct:

- Vela owns the delivery protocol and artifact gates.
- OpenCode owns the tool-capable runtime loop.
- The frontend consumes Vela DTOs and must not import OpenCode SDK/types.
- A task binds to a worktree and an OpenCode primary-session lineage.
- Independent verifier and PR gates exist so OpenCode self-report is not the
  source of truth.

The weakest claim is no longer "Vela has no architecture". The real risk is
that the architecture is ahead of the running product. If the live path stalls,
leaks internal prompts, or shows raw runtime plumbing, judges and users will
experience it as an OpenCode wrapper even when the docs are better than that.

## What OMO Gets Right

OMO is valuable less as a UI reference and more as a workflow discipline
reference.

Product review correction:

```txt
The important OMO lesson is not team mode or multi-agent breadth.
The important lesson is the workflow from intent understanding to research,
clarification, plan drafting, plan critique, and execution handoff.
```

Relevant patterns from OMO default branch:

- Planning and execution are separate. `docs/guide/orchestration.md` describes
  Prometheus planning, Metis gap analysis, optional Momus review, then Atlas
  execution.
- The planner is allowed to be flexible. OMO can ask clarifying questions,
  research the codebase, draft a plan, consult a critic, revise, and only then
  hand off execution. Vela's current path is too rigid if it treats every task
  as the same fixed sequence.
- Work is represented as durable agent state. OMO uses plans, boulder/todo
  continuation, notepads, and verification records to prevent drift and early
  stopping.
- Prompt dispatch is guarded. `ROADMAP.md` explains why raw
  `session.prompt` / `session.promptAsync` injection can corrupt a live loop;
  OMO gates prompt dispatch to prevent duplicate injections.
- Specialists are routed by capability category, not by user-facing model
  names.
- Hooks and tools expose only useful operation concepts to the agent. Raw
  runtime details are kept behind guardrails.
- Test discipline is explicit. Flaky tests and unverified completion are treated
  as failures, not noise.

What Vela should not copy for P0:

- Do not confuse OMO's team mode with the lesson. Team mode is optional breadth;
  the relevant P0 work is adaptive intent-to-plan workflow and evidence-backed
  execution handoff.
- Do not expose tmux or harness-native panels in the product UI.
- Do not overfit to OMO's exact model-routing tables. Vela should keep provider
  policy configurable.
- Do not create another generic agent framework. Vela's value is the PM-to-PR
  protocol and evidence chain.

## Superpowers Lessons

Superpowers contributes methodology rather than product surface:

- Brainstorming/spec before implementation prevents polishing the wrong
  abstraction.
- Plans must be executable by an agent with little context: exact files,
  verification commands, and acceptance criteria.
- Completion claims require fresh verification evidence.
- Subagents are useful for bounded, read-only cross-checks or disjoint
  implementation slices, but the main agent must integrate and verify.

For Vela, this maps to product behavior:

- A Vela plan should be reviewed for clarity, file evidence, verification, and
  user-facing language before execution.
- Accepting a valid plan should start execution immediately. A second visible
  Run button after plan acceptance is redundant control leakage.
- The task state should be resumable and inspectable through artifacts, not a
  fragile raw chat transcript.

## Web-Style Agent Frontend References

Most coding agents still lead with TUI or IDE extension surfaces, so Vela should
not blindly copy a terminal transcript. The useful web-style references are:

- OpenHands: chat panel, changes tab, terminal tab, browser/app preview, and an
  event-sourced backend. It proves that a web agent UI can keep conversation,
  actions, files, and diff review as separate surfaces.
- cdesktop: web-based desktop alternative that advertises sessions, transcript,
  diff viewer, plan/preview panel, and steering from the diff view.
- pi-dashboard: browser dashboard around a TUI agent with live chat and
  split/unified diff review for files touched in the session.
- Plannotator: plan annotation before execution plus PR-style diff review after
  agent changes. This is especially relevant to Vela's plan-quality gate.
- Emdash / Nova Code / ClauBoard / amux: control-plane dashboards for agent
  sessions. Useful for run history, worktree/diff review, and event timelines,
  but less directly useful for Vela's PM-to-PR single-task product flow.

Reference implication:

```txt
Vela should be transcript-first like Codex Web, but evidence-aware like
OpenHands/cdesktop/pi-dashboard: the user must see what the agent inspected,
what it plans to change, what it actually changed, and how verification/PR
state follows from those changes.
```

## Corrected Gap List

### P0: Running Product Truth

The running path must feel immediate and honest:

- Home submit should route to the task page immediately. Clarification,
  planning, waiting, and runtime events belong inside the task view.
- Plan acceptance should transition directly to execution when the plan passes
  the quality gate.
- The bottom composer should have one action: send when text exists, stop when
  text is empty and the task is running.
- Runtime transcript should auto-scroll while the user has not intentionally
  scrolled away.
- Diff and log panels must not mix content. Diff contains file diffs only; logs
  contain structured runtime operations and optional raw debug.
- Each shell/diff/output block owns its own overflow. Long commands and diff
  lines must not make the whole page horizontally scroll.

Existing beads already cover many of these running-state issues, especially
`Vela-kuk`, `Vela-82d`, `Vela-8fs`, `Vela-dkr`, `Vela-8nz`, and `Vela-cnr`.

### P0: Runtime Event Abstraction

The event abstraction should follow mature agent surfaces: expose operation,
target, and result; hide provider lifecycle plumbing.

Good default mapping:

- Shell: command, output excerpt, exit code, failure reason.
- Edit/write/patch: target file and inline diff preview when available.
- Read/search/glob/list: tool name plus relative workspace target or query.
- Permission/question: decision target and consequence, not provider ids.
- Agent message: user-facing update or final response.
- Thinking/internal prompts/raw OpenCode payloads: hidden from default Activity,
  available only in debug/raw audit.

This is already captured in `docs/operations/runtime-event-mapping.md`, but the
implementation must close the visual and data gaps: shell blocks need content,
edit blocks need diff, running/completed strings should not be primary labels,
and raw payloads should not be the default reading experience.

### P0: Chinese-First Agent Contract

The current product still has English-first leakage:

- `apps/api/src/index.ts` builds the default OpenCode execution packet in
  English.
- `apps/web/src/runtimeTimelineView.ts` still uses labels such as `Agent`,
  `Shell`, `Read`, and `Edit` as primary display names.
- Completion sections such as Summary / Testing exist in English in the product
  reference and screenshots.

The right fix is not a string sweep only. Vela needs a Chinese-first contract:

- The agent should communicate with the user in Chinese by default.
- User-facing plans, clarification, permission, errors, final summaries, and
  steering responses should be natural Chinese.
- Code identifiers, commands, file paths, and raw debug views can remain
  literal.

Tracked as `Vela-sk5.1`.

### P0: Plan Quality Gate

Plans should not display execution prompts as content. A valid user-facing plan
needs:

- Chinese, product-facing wording.
- Concrete target areas or file evidence.
- Acceptance criteria.
- Verification commands.
- Known risks and boundaries.
- No internal prompt scaffolding such as "You are executing..." or raw
  execution-contract dumps.

This is the narrow Vela version of OMO's Prometheus/Metis/Momus loop and
Superpowers' spec review. It should be deterministic first, with optional model
critique later.

Tracked as `Vela-sk5.2`.

### P0: Adaptive Intent-to-Plan Workflow

The current flow is too deterministic if every task is forced through the same
surface. A stronger Vela workflow needs routing before planning:

- If the requirement is clear and matches a Skill, draft a plan immediately.
- If ambiguity affects implementation, ask targeted clarification before
  planning.
- If repository context is unknown, perform visible context research first.
- If the plan has weak evidence, run a plan critique/revision pass.
- If the user changes an answer, mark downstream artifacts stale and regenerate
  the affected plan/context pieces.

The user-facing transcript should show this as natural progress, not as raw
prompt phases:

```txt
I understood the target.
I checked these files.
I need one clarification because it changes the implementation boundary.
Here is the plan and why these files are in scope.
```

Tracked as `Vela-4st`.

### P0: File-Change Evidence in the Frontend

Users need to steer while the agent is working. They cannot steer well if file
evidence is invisible.

The task frontend should expose, with workspace-relative paths:

- files inspected during context research
- files selected for the plan
- files modified during execution
- per-file diff previews for edit/write/patch operations
- final file diff review in the Diff panel

This must appear across the workflow, not only at completion. After
clarification changes scope, the UI should visibly update the planned files or
show that downstream artifacts were invalidated.

Tracked as `Vela-jov`.

### P1: Skill Extension Proof

Vela already has the right package shape:

```txt
packages/skills/registry/<skill-id>/
  contract.json
  SKILL.md
```

`packages/skills/src/index.ts` loads registry directories and merges
`contract.json` with `SKILL.md`. The gap is proof, not basic design:

- Demonstrate a new demand pattern by adding a registry package without editing
  orchestrator/API source.
- Avoid leaning on `fallbackP0Skills` as the story for extensibility.
- Add tests or demo notes that make the no-mainline-change claim auditable.

Tracked as `Vela-sk5.3`.

### P1: Evidence Notebook and Observability

Vela should keep using artifacts as the source of truth, but the user-facing
shape should become a readable evidence notebook:

- decisions made
- files inspected
- files changed
- verification commands and results
- model/runtime latency and token/cost where available
- PR handoff state

This should build on existing task events and model-call observability work
rather than creating a second log system.

## Next Direction

The next implementation batch should stay narrow:

1. Rework the PM-to-plan workflow so Vela can adaptively choose research,
   clarification, direct planning, or plan critique instead of forcing a rigid
   wizard.
2. Stabilize the running-state UX so users can steer/stop while events stream in
   the task page.
3. Show file evidence and diffs throughout the task flow, not only after
   completion.
4. Implement the Chinese-first agent/UI contract.
5. Add a plan quality gate and make plan acceptance execute directly.
6. Finish the semantic runtime operation rendering so shell/edit/read/search
   look like mature agent activity, not raw JSON logs.
7. Prove the Skill-only extension path with an auditable fixture or demo.

This ordering avoids a wrong abstraction: Vela should not become "OMO with a
web UI". It should become a PM-to-PR delivery product that borrows OMO's
discipline and Superpowers' planning/verification rigor where those directly
improve the competition chain.
