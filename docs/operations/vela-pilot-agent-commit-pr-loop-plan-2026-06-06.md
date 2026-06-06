# Vela Pilot Agent Commit And PR Loop Plan

Date: 2026-06-06

## Goal

Make Vela's default Pilot path close the competition-critical loop:

```text
PM requirement -> clarification -> plan -> implementation -> tests -> agent commit -> PR draft file -> user clicks Create PR
```

The important correction is that the agent, not the Vela backend, should own the
worktree delivery step after execution:

- the agent edits code;
- the agent runs the planned verification commands;
- the agent creates the git commit in the task worktree;
- the agent writes the PR title and body to `.vela/tasks/<taskId>/pr.md`;
- Vela syncs artifacts, validates state, and exposes the frontend Create PR
  button;
- the user clicks the frontend button, and Vela creates the GitHub PR from the
  committed branch and PR draft.

Vela should not turn this into a separate backend builder or a new workflow
abstraction. The workflow should stay inside OpenCode through generated agents,
skills, permissions, plugins, and Vela's task state machine.

## Product Contract

### Planning Stage

Pilot runs in the bound OpenCode task worktree and writes exactly one plan file:

```text
.vela/tasks/<taskId>/plan.md
```

The plan becomes actionable only after it contains:

```text
<!-- vela:plan-ready -->
```

Immediately after that marker, Pilot must use the OpenCode-native `question`
tool with the Vela three-option decision:

- `执行计划`
- `请求高标准审查`
- `修改计划`

### Execution Stage

When the user selects `执行计划`, Vela keeps the same Pilot session and steers it
into execution. The execution prompt/skill contract should require:

- load `superpowers/executing-plans`;
- load `superpowers/test-driven-development`;
- load `superpowers/verification-before-completion`;
- execute the accepted plan in the same worktree;
- write or update tests before behavior implementation when practical;
- run the planned verification commands;
- record exact verification evidence in the PR draft;
- create a git commit after verification passes;
- write `.vela/tasks/<taskId>/pr.md` only after code changes are committed.

### PR Stage

The PR draft file is the agent-owned handoff:

```text
.vela/tasks/<taskId>/pr.md
```

The file should be Chinese by default and include:

- PR title;
- PR body;
- summary of changes;
- verification commands and results;
- commit SHA or branch reference;
- known risks or "无已知风险";
- Vela task id.

Vela then syncs `pr_handoff`, confirms the worktree has a commit, confirms
verification evidence, and promotes the task to `pr_ready`. The frontend Create
PR button calls Vela's API. Vela creates the PR using the local GitHub provider
configuration; the agent does not call GitHub directly.

## State Machine Constraints

The state machine should enforce these transitions:

```text
requirement_ready/planning/waiting_question
  -> plan_ready
  -> executing
  -> verified
  -> pr_ready
  -> pr_created
```

`pr_ready` should require all of:

- current stage is `executing`, `verifying`, or `verified`;
- a ready plan artifact exists;
- a real diff/change summary exists;
- verification report is `passed`;
- a task worktree commit exists after the base SHA;
- `pr_handoff` exists and references the task;
- no plugin failure flag such as `.vela/verification-status.json` reports a
  failed or missing verification state.

The state machine should not trust final assistant prose as proof. It should
trust concrete artifacts, git state, and plugin-recorded execution evidence.

## OpenCode Integration

This should be implemented primarily through the generated OpenCode profile:

- `agents/vela-pilot.md` for stage-aware Pilot instructions;
- vendored/adapted Superpowers skill files for execution, TDD, and verification
  discipline;
- a Vela workflow plugin for tool/session constraints;
- OpenCode `question` for user decisions;
- permission profile changes at execution stage to allow source edits, tests,
  git commit, and PR draft file writes inside the worktree.

The plugin should constrain behavior, not replace agent work:

- allow plan writes only to the task plan path during planning;
- allow implementation edits only after execution starts;
- track verification command results;
- block completion claims after edits without verification;
- allow `git status`, `git diff`, `git add`, and `git commit` in execution;
- block `git push` and `gh pr create` unless Vela explicitly enables them;
- require `.vela/tasks/<taskId>/pr.md` after a successful commit.

## Current Trace Finding

Trace:

```text
vela_trace=0226ca5a-ac65-423f-8e44-0649115a85b3:ses_1631c75afffev8p53qHpJ4Kdzp
```

Observed facts:

- Pilot used OpenCode `question` twice for clarification.
- Pilot wrote the plan inside the bound worktree.
- The plan contains `## 计划前自检`.
- The plan did not reach `<!-- vela:plan-ready -->`.
- Vela API stayed at `requirement_ready`; artifacts stayed empty.
- Pilot attempted to append `<!-- vela:plan-ready -->`.
- The active contract plugin blocked the edit with:

```text
Vela Pilot plan must include 计划前自检 before marking the plan ready.
```

This block appears incorrect for the observed plan because the full plan already
contains `## 计划前自检`. The likely defect is that the plugin checks only the
current edit payload, such as `newString`, instead of checking the complete plan
text after applying the edit.

## Is The Plan-Ready Intercept Overfit?

The current "must include `计划前自检` before marker" gate is probably overfit in
its current form.

The useful invariant is real:

- a ready plan should not be a thin or accidental marker-only file;
- a ready plan should include self-review evidence;
- behavior-change plans should include TDD and verification steps;
- unresolved questions should prevent `plan_ready`.

The current implementation is too brittle:

- it failed on a valid plan because the marker was appended as a separate edit;
- it treats an edit payload as if it were the complete document;
- it creates a dead-end where the agent cannot finish the ready protocol even
  after recognizing the missing marker;
- it has no visible Vela task-state projection for "plan draft exists but was
  blocked by plugin";
- it risks turning one weak model behavior into a hard parser rule.

Recommendation: keep a small plan-readiness gate, but change what it validates
and where it validates it.

Keep:

- full-document validation when a plan is marked ready;
- blocking ready marker when the complete plan still has explicit unresolved
  questions;
- requiring TDD/verification shape for behavior changes;
- recording a clear plugin failure event or status flag for the UI.

Remove or soften:

- checks based only on `write`/`edit` input snippets;
- exact-section-title dependence as the only proof of self-review;
- hard failure that leaves the task invisible to Vela when a plan draft exists.

## Implementation Plan

### Task 1: Source The Active Contract Plugin

Files:

- Inspect: `.vela/opencode/xdg/config/opencode/plugins/vela-workflow.pilot-question-env-scope-gate-2026-06-06.mjs`
- Inspect: `scripts/dev-runtime.mjs`
- Inspect: `scripts/opencode-refresh.mjs`
- Inspect: `packages/opencode-runner/src/profile-files.ts`
- Inspect: `packages/opencode-runner/tests/profile-files.test.ts`

Steps:

1. Identify whether the contract plugin is generated from tracked source,
   copied from a local overlay, or manually injected into the managed profile.
2. If it is untracked/generated outside source, decide whether to fold it into
   tracked `packages/opencode-runner` generation or remove it from
   `opencode.json`.
3. Do not patch only the generated `.vela/opencode` file as the durable fix.

Verification:

```bash
rtk rg -n "pilot-question-env-scope-gate|hasPlanReadinessSelfCheck|planTextFromTool" scripts packages apps docs
rtk pnpm run opencode:doctor
```

Expected:

- the active plugin source path is known;
- generated profile and tracked source do not disagree silently.

### Task 2: Fix Plan-Ready Validation To Use Complete Plan Text

Files:

- Modify source that generates the active Vela workflow plugin.
- Test in `packages/opencode-runner/tests/profile-files.test.ts` or a new focused
  plugin policy test.

Behavior:

- For `write` to the plan path, validate `content` or `text` as the complete
  plan.
- For `edit` to the plan path, read the current file and apply
  `oldString -> newString` before validation.
- If the edit payload cannot be applied, fail with a specific message.
- Run self-review and TDD checks on the complete resulting text.

Regression test:

```text
Given an existing plan with ## 计划前自检 but without the ready marker
When Pilot edits the final acceptance section to append <!-- vela:plan-ready -->
Then the plugin allows the edit
```

Verification:

```bash
rtk pnpm --filter @vela/opencode-runner exec vitest run tests/profile-files.test.ts
rtk pnpm run opencode:refresh
```

Expected:

- test fails before the fix;
- test passes after the fix;
- refreshed generated plugin contains the corrected full-document validation.

### Task 3: Expose Draft-Plan Blockage To Vela

Files:

- Modify plugin source;
- Modify artifact sync/status logic if needed in `apps/api/src/index.ts`;
- Add API tests if task snapshot output changes.

Behavior:

- If a plan draft exists but ready marker is blocked, Vela should show a useful
  state instead of staying indistinguishable from "no plan".
- The plugin can write a task-local status file such as:

```text
.vela/tasks/<taskId>/plan-status.json
```

Suggested payload:

```json
{
  "schemaVersion": "vela.plan_status.v1",
  "taskId": "<taskId>",
  "status": "blocked",
  "reason": "plan_ready_gate_failed",
  "message": "Vela Pilot plan must include ...",
  "planPath": ".vela/tasks/<taskId>/plan.md"
}
```

Vela can sync this into a task event or expose it in artifact gates.

Verification:

```bash
rtk pnpm --filter @vela/api exec vitest run tests/api.test.ts
```

Expected:

- snapshot or artifact gate distinguishes "draft plan blocked" from "no plan".

### Task 4: Add Agent Commit Contract

Files:

- Modify `packages/opencode-runner/src/profile-files.ts`;
- Modify generated `agents/vela-pilot.md` / execution-stage steer prompt in
  `apps/api/src/index.ts`;
- Add tests in `packages/opencode-runner/tests/profile-files.test.ts` and
  `apps/api/tests/api.test.ts`.

Behavior:

- Execution stage prompt requires agent to commit after verification passes.
- The workflow plugin allows `git add` and `git commit` only in execution stage.
- The plugin blocks `git push` and PR creation commands.
- The plugin records commit evidence or lets Vela derive it from git.

Verification:

```bash
rtk pnpm --filter @vela/opencode-runner exec vitest run tests/profile-files.test.ts
rtk pnpm --filter @vela/api exec vitest run tests/api.test.ts
```

Expected:

- generated prompt mentions commit after verification;
- generated plugin allows local commit but blocks push/gh PR.

### Task 5: Require PR Handoff After Commit

Files:

- Modify `apps/api/src/index.ts`;
- Modify tests in `apps/api/tests/api.test.ts`;
- Possibly update `packages/core/src/index.ts` if PR handoff schema needs a
  commit SHA field.

Behavior:

- Vela syncs `.vela/tasks/<taskId>/pr.md` as `pr_handoff`.
- `pr_ready` requires a committed branch and `pr_handoff`.
- PR API defaults title/body/head branch from `pr_handoff`.
- Vela creates PR on frontend button click.

Verification:

```bash
rtk pnpm --filter @vela/api exec vitest run tests/api.test.ts
rtk pnpm --filter @vela/core exec vitest run tests/schemas.test.ts
```

Expected:

- no `pr_ready` before commit;
- `pr_ready` after commit plus passed verification plus `pr.md`;
- Create PR uses agent-authored draft.

### Task 6: Live Recheck The Failing Case

Trace:

```text
vela_trace=0226ca5a-ac65-423f-8e44-0649115a85b3:ses_1631c75afffev8p53qHpJ4Kdzp
```

After the plugin fix:

1. Resume or recreate a similar task.
2. Verify Pilot can append `<!-- vela:plan-ready -->`.
3. Verify Pilot immediately calls the `Vela 下一步` question.
4. Select `执行计划`.
5. Verify Pilot executes, tests, commits, writes `pr.md`, and Vela reaches
   `pr_ready`.

Useful commands:

```bash
rtk node apps/api/scripts/live-pilot-gate-smoke.mjs --trace vela_trace=0226ca5a-ac65-423f-8e44-0649115a85b3:ses_1631c75afffev8p53qHpJ4Kdzp --timeout-ms 10000
rtk pnpm --filter @vela/api track-task -- --trace vela_trace=0226ca5a-ac65-423f-8e44-0649115a85b3:ses_1631c75afffev8p53qHpJ4Kdzp --json
```

Expected:

- plan exists and is ready;
- question calls include the Vela next-step decision;
- later execution evidence includes tests, commit, and PR handoff.

## Decision Summary

The PR loop should be agent-authored and Vela-constrained:

- agent owns code, tests, commit, and PR draft;
- OpenCode plugin/skills constrain the agent;
- Vela state machine validates artifacts and current git state;
- frontend button creates the PR through Vela.

The current plan-ready interception is conceptually useful but currently too
overfit and brittle. Preserve the invariant, fix the implementation to validate
complete documents, and make blocked draft-plan states visible instead of
leaving Vela stuck at `requirement_ready`.
