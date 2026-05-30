# Vela Single-Agent Task Workflow Implementation Plan

> **Tracking rule:** this repository uses beads for task tracking. This document is an implementation design and execution guide, not a markdown TODO tracker. Execution status must be recorded in `bd`, primarily `Vela-e7m` or follow-up issues.

**Goal:** Replace the active four-file planning abstraction with a Vela single-agent task workflow over one bound OpenCode primary session.

**Architecture:** Vela creates and binds one OpenCode primary session per task, injects a Chinese-first Vela single-agent task workflow protocol into that session, keeps OpenCode's real tool surface visible, and indexes task-local artifacts as delivery evidence. Vela owns task lifecycle, artifact gates, verifier, audit, and PR handoff; OpenCode owns the live transcript, tools, questions, permissions, file edits, shell output, and steering.

**Tech Stack:** TypeScript, Fastify, Vitest, OpenCode SDK/client, Vela API, `@vela/opencode-runner`, vendored OpenCode shell.

---

## Current State To Undo

The working tree currently contains a tactical patch that should not become the baseline:

- `apps/api/src/index.ts` precreates `.vela/tasks/<id>/{plan,context,questions,evidence}.md` before planning.
- `apps/api/tests/api.test.ts` adds a test asserting that four-file seeding behavior.
- `packages/opencode-runner/src/prompt-packet.ts` tells the model the four-file workspace was precreated.
- `packages/opencode-runner/src/permission-profiles.ts` still models a separate artifact-only planning stage.
- `packages/opencode-runner/tests/opencode-runner.test.ts` asserts the old permission/prompt behavior.

M0 must remove or supersede those changes before any new functionality is added.

## Scenario Contract

### S1: Task Startup Uses One OpenCode Session With Vela single-agent task workflow

Pass condition: creating a task with a runtime adapter calls `startPlanning` once, creates/binds one primary session, and sends a Vela single-agent task workflow prompt that instructs one agent to explore, maintain artifacts, ask native questions when needed, and proceed within the same session.

Automated test surface:

- `apps/api/tests/server.test.ts`: runtime adapter receives `buildVelaUlwPrompt` output through `startPlanning`.
- `packages/opencode-runner/tests/opencode-runner.test.ts`: Vela single-agent task workflow prompt contains `notepad.md`, `plan.md`, `evidence.md`, and does not mention `context.md` or `questions.md`.

Real surface:

- API smoke task starts a bound session and emits a Chinese runtime event saying it entered the OpenCode task session.

### S2: Artifact Workspace Is Work-Memory Based

Pass condition: `/api/tasks/:id/artifact-workspace` exposes only `notepad`, `plan`, and `evidence` for P0; sync builds Vela typed artifacts from `plan.md` and optional evidence text, not from a required `context.md` / `questions.md`.

Automated test surface:

- `apps/api/tests/api.test.ts`: artifact workspace endpoint returns three files.
- `apps/api/tests/api.test.ts`: sync works when `plan.md` exists and `evidence.md` may exist, with no `context.md` / `questions.md` files.

Real surface:

- A seeded worktree containing `.vela/tasks/<id>/plan.md` can be synced into `delivery_plan` and `context_manifest` artifacts.

### S3: Same Session Uses Phase Permissions, Not A Separate Planner Runtime

Pass condition: the active single-agent flow starts in a planning profile that can inspect the repository and write only Vela artifacts, rejects product-file mutations before plan acceptance, and upgrades the same bound OpenCode primary session to the execution profile before sending the execution prompt.

Automated test surface:

- `packages/opencode-runner/tests/opencode-runner.test.ts`: task/planning profile allows read/search and `.vela/tasks/**` writes, but denies product edit/write, bash, nested task, and todowrite.
- `packages/opencode-runner/tests/opencode-runner.test.ts`: HTTP client can PATCH an existing session permission before execution prompting.
- `apps/api/tests/api.test.ts`: plan acceptance fails if the planning session dirtied product files.
- `apps/api/tests/api.test.ts`: a reused bound primary session receives execution permissions before execution prompting.

Real surface:

- A live OpenCode task cannot silently skip planning by editing product files before plan acceptance; execution uses the same session after permission upgrade.

### S4: Task Shell Has A Non-Intrusive Home Return

Pass condition: OpenCode task shell route receives `vela_home_url` and renders a return-to-home affordance without a new floating overlay or visually unreviewed widget.

Automated test surface:

- `apps/web/e2e/opencode-shell.spec.ts` or `apps/opencode-shell/e2e/visual.spec.ts`: route preserves `vela_home_url` and a stable home/back control exists.

Real surface:

- Visual QA screenshot shows no ugly floating window and a user can navigate back to the Vela home route without editing the URL.

### S5: Testable Behavior Requires Demand-Level Tests

Pass condition: for production behavior changes, the workflow requires the agent to add or update tests that cover the user request, run those tests through RED/GREEN where practical, and record the evidence. Syntax checks, lint, or build output can support validation but cannot be the only proof for a testable behavior change.

Automated test surface:

- `packages/opencode-runner/tests/opencode-runner.test.ts`: workflow prompt states that behavior tests are required and syntax/lint/build cannot replace them.
- `apps/api/tests/server.test.ts`: the prompt sent to the bound OpenCode session includes the same demand-level test rule.

Real surface:

- A live task that changes behavior should produce either a relevant test diff and test command evidence, or a concrete evidence note explaining why the repo has no viable test surface and what real-surface validation replaced it.

## Implementation Sequence

### M0: Remove Old Four-File Tactical Patch

Files:

- Modify `apps/api/src/index.ts`
- Modify `apps/api/tests/api.test.ts`
- Modify `packages/opencode-runner/src/permission-profiles.ts`
- Modify `packages/opencode-runner/src/prompt-packet.ts`
- Modify `packages/opencode-runner/tests/opencode-runner.test.ts`

Actions:

1. Remove `seedPlanningArtifactWorkspace`.
2. Remove the test that asserts four-file seeding.
3. Remove prompt text saying Vela precreated `plan/context/questions/evidence`.
4. Restore or replace planning permission expectations so they no longer encode the wrong artifact-only stage.

Verification:

```bash
pnpm --filter @vela/opencode-runner test
pnpm --filter @vela/api test
```

Expected result: existing tests either pass or fail only on tests that must be updated by M1/M2 for the new artifact contract.

### M1: Define Vela single-agent task workflow Prompt And Artifact Workspace

Files:

- Modify `packages/opencode-runner/src/prompt-packet.ts`
- Modify `packages/opencode-runner/tests/opencode-runner.test.ts`

Actions:

1. Replace `VelaPlanningPromptInput` / `buildVelaPlanningPrompt` with a single-agent task workflow prompt builder, or keep the exported name as a deprecated wrapper over the new builder only if API churn would be too large.
2. Change `VelaArtifactWorkspace.files` to:

```ts
{
  notepad: string;
  plan: string;
  evidence: string;
}
```

3. Make `buildVelaArtifactWorkspace("task-1")` return:

```txt
.vela/tasks/task-1/notepad.md
.vela/tasks/task-1/plan.md
.vela/tasks/task-1/evidence.md
```

4. The Vela single-agent task workflow prompt must require:
   - Chinese user communication;
   - repository exploration before implementation;
   - durable notepad;
   - scenario contract;
   - demand-level behavior tests for testable production changes;
   - native OpenCode question/permission/steering for blocking ambiguity;
   - real file edits through tools;
   - evidence before completion.

Tests:

- `buildVelaArtifactWorkspace` returns only `notepad`, `plan`, `evidence`.
- Vela single-agent task workflow prompt includes `notepad.md`, `plan.md`, `evidence.md`.
- Vela single-agent task workflow prompt does not include `context.md`, `questions.md`, `plan/context/questions/evidence`, or `不要修改产品源码` as a planning-stage hard stop.
- Vela single-agent task workflow prompt explicitly says syntax checks, lint, or build output cannot replace demand-level tests.

### M2: Replace Planning Runtime With Single-Session Startup

Files:

- Modify `apps/api/src/server.ts`
- Modify `apps/api/src/index.ts`
- Modify `apps/api/tests/server.test.ts`
- Modify `apps/api/tests/api.test.ts`

Actions:

1. `runtimeAdapterFromEnv.startPlanning` should create/resolve one primary session and send the Vela single-agent task workflow prompt to that same session.
2. The session creation permission should use the single-agent profile, not `buildStagePermissionRules("planning")`.
3. API task bootstrap should still transition immediately into the OpenCode task session.
4. Do not add a second `Run` phase after task acceptance as part of this slice.

Tests:

- Runtime adapter sends Vela single-agent task workflow prompt to the bound session.
- Create-session input uses the expected agent and permission profile.
- API startup no longer seeds four files.

### M3: Sync Artifact Workspace From Three Files

Files:

- Modify `apps/api/src/index.ts`
- Modify `apps/api/tests/api.test.ts`

Actions:

1. `artifactWorkspaceForTask` should expose `notepad`, `plan`, `evidence`.
2. `artifactWorkspaceFileLabel` should label them as `工作记录`, `计划`, `证据`.
3. `syncPlanningArtifactsFromWorkspace` should require only `plan.md`.
4. Context evidence extraction should use `plan.md + evidence.md + notepad.md` text.
5. `deliveryPlan` source path remains `plan.md`.
6. `context_manifest` can be saved without a `context.md` path, or its path should point to `notepad.md` / `evidence.md` only if the storage model requires one.

Tests:

- Workspace endpoint returns exactly the three P0 files.
- Sync succeeds with `plan.md` plus optional evidence.
- Sync does not require or read `context.md` / `questions.md`.

### M4: Phase Permission Profile

Files:

- Modify `packages/opencode-runner/src/permission-profiles.ts`
- Modify `packages/opencode-runner/tests/opencode-runner.test.ts`
- Possibly modify `apps/api/src/server.ts`

Actions:

1. Use the `task` profile as the planning profile for the same OpenCode primary session.
2. Allow read/search/list/lsp in planning.
3. Allow artifact writes only under `.vela/tasks/**`.
4. Deny planning-stage product edit/write, bash, nested task, todowrite, and external directories.
5. Use the `execution` profile after plan acceptance; do not create a second planner/executor runtime.
6. PATCH a reused bound session to execution permissions before sending the execution prompt.

Tests:

- Planning profile contains artifact-only write allowances and broad product write denials.
- Existing bound session is upgraded to execution permissions before execution prompt.
- Newly created execution session still starts with execution permissions.

### M5: Non-Intrusive Return To Home

Files:

- Inspect before editing:
  - `apps/opencode-shell/src/utils/vela-launch.ts`
  - `apps/opencode-shell/src/pages/session.tsx`
  - `apps/opencode-shell/src/components/titlebar.tsx`
  - `apps/web/e2e/opencode-shell.spec.ts`

Actions:

1. Reuse an existing header/titlebar/nav region if possible.
2. Add a small inline home/back affordance only when `vela_home_url` exists.
3. Remove or hide any current unreviewed floating debug window/overlay if present.
4. Do not add new visual language without screenshot QA.

Tests:

- E2E verifies route includes `vela_home_url`.
- E2E verifies home control exists and clicking it navigates home.
- Visual screenshot is captured for review.

### M6: Verification

Run after implementation:

```bash
pnpm --filter @vela/opencode-runner test
pnpm --filter @vela/api test
pnpm --filter @vela/opencode-shell typecheck
pnpm --filter @vela/web e2e -- opencode-shell.spec.ts
```

If a full live OpenCode smoke is feasible in the current environment, run the smallest task that proves:

- immediate task-shell entry;
- Vela single-agent task workflow prompt injection;
- real file read/edit events;
- artifact workspace updates;
- no unavailable-tool failure.

If live smoke is blocked by model/server state, record the exact blocker in beads and do not claim live success.
