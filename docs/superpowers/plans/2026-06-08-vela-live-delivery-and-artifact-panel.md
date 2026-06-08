# Vela Live Delivery And Artifact Panel Implementation Plan

> **For agentic workers:** Use the current Vela/OpenCode worktree. Do not create another worktree. Execute task-by-task with TDD and fresh verification. Commit after each green slice when practical.

**Goal:** Close the remaining live delivery failures and make the right-side Vela artifact tab a credible OpenCode-native product surface.

**Architecture:** Vela keeps owning task state and artifact projection. OpenCode keeps owning native `question`, file rendering, line comments, permissions, and execution. The right panel is a Vela-owned tab shell, but plan/pr content should reuse OpenCode UI primitives instead of custom static cards.

**Tech Stack:** TypeScript, Fastify API, SQLite storage, SolidJS OpenCode shell, Playwright/Vitest.

---

## Current Failure Facts

- `vela_trace=19781211-8704-4d3e-b3f0-18bdf994f5ab:ses_158f1a928ffeclVoWeK3C1JZrW`
  - Agent did ask clarification questions and the Vela post-plan question.
  - `.vela/plan.md` existed and had `<!-- vela:plan-ready -->`.
  - Vela reached `plan_ready`, then `executing`.
  - Agent wrote a test file: `backend/helper/articleValidation.test.js`.
  - Agent wrote `.vela/pr.md` and made commit `2a289c0`.
  - Vela ended at `needs_repair` because `.vela/verification-status.json` was `verified:false` with reason `Delivery session ended without running verification commands after code edits.`
  - Product gap: user sees “agent ended” rather than a clear repair state explaining why PR-ready was blocked.

- `vela_trace=46e62d46-a812-4a7b-9946-8cb38969be62:ses_158f72807ffeRZ02XlQO16bLwF`
  - Agent asked the specified Vela post-plan question with the correct labels.
  - `.vela/plan.md` did not contain `<!-- vela:plan-ready -->`.
  - Vela correctly did not enter `plan_ready/executing`.
  - Product gap: Vela silently recorded `question_replied` but did not surface `plan_decision_ignored: plan_not_ready`.

## Boundary

This plan continues the old Round 4 plus the newly observed state-machine gaps.

This plan does not redo:

- verification invalidation already implemented in Round 1;
- `pr_ready` artifact gate semantics already implemented in Round 2;
- OpenCode native `question` itself;
- a new Vela question UI;
- a new external steering/orchestration layer.

## Task 1: Make Post-Plan Decisions Fully Observable

**Files:**

- Modify: `apps/opencode-shell/src/pages/layout.tsx`
- Modify: `apps/opencode-shell/src/vela/vela-api.ts`
- Modify: `apps/opencode-shell/src/vela/vela-api.test.ts`
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`
- Modify: `packages/opencode-runner/src/index.ts`
- Modify: `packages/opencode-runner/tests/opencode-runner.test.ts`

- [x] **Step 1: Add failing runner/API tests for `question.asked` + exact decision matching**

  Add tests proving:

  - OpenCode `question.asked` translates to `question_requested`.
  - Shell can POST `question.asked` to `/runtime-events`.
  - API stores `question_requests.backendQuestionId`.
  - A later `question.replied` is interpreted as a Vela post-plan decision only when the matching stored question has:
    - header `Vela 下一步`
    - question `计划已生成，下一步怎么处理？`
    - labels `执行计划`, `请求高标准审查`, `修改计划`

  Run:

  ```bash
  pnpm --filter @vela/opencode-runner test -- opencode-runner.test.ts
  pnpm --filter @vela/api test -- api.test.ts
  pnpm --filter @vela/opencode-shell test -- vela-api.test.ts
  ```

  Expected before implementation: FAIL on missing question ask bridge or missing exact match.

- [x] **Step 2: Bridge current task `question.asked` from 5174**

  In `apps/opencode-shell/src/pages/layout.tsx`, extend the current Vela shell event bridge:

  - keep the existing `question.replied` bridge;
  - also bridge `question.asked`;
  - only bridge when:
    - `resolveVelaShell()` is active;
    - `velaApiUrl` and `velaTaskId` exist;
    - event directory matches `currentDir()`.

  Do not bridge permissions in this task.

- [x] **Step 3: Store and match native questions in API**

  In `apps/api/src/index.ts`:

  - keep `appendTranslatedOpenCodeEvent()` creating `question_requests`;
  - add a helper that finds a question request by `backendQuestionId`;
  - parse stored `payload.questions`;
  - only treat a reply as Vela post-plan decision when the stored question matches the contract.

  Run:

  ```bash
  pnpm --filter @vela/api test -- api.test.ts
  ```

  Expected: PASS for exact question matching.

- [x] **Step 4: Sync artifacts before acting on `执行计划`**

  In `/api/tasks/:id/runtime-events`, when a matched Vela post-plan decision reply arrives:

  - call `syncArtifacts(storage, task, options)` first;
  - if sync promotes to `plan_ready`, allow `执行计划` to call `startPilotExecution`;
  - if still not `plan_ready`, do not execute.

  Expected behavior:

  - marker written but not yet synced: `planning -> plan_ready -> executing`;
  - marker absent: no execution.

- [x] **Step 5: Surface ignored post-plan decisions**

  If matched post-plan answer is `执行计划` but synced task is not `plan_ready`, append:

  ```json
  {
    "subtype": "plan_decision_ignored",
    "reason": "plan_not_ready",
    "questionId": "<backend question id>"
  }
  ```

  Then move task to `needs_repair` with reason `post_plan_decision_before_plan_ready`.

  Expected: user sees a repair state instead of a no-op.

## Task 2: Make Verification Repair State Actionable

**Files:**

- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`
- Modify: `apps/web/src/runConsole.tsx`
- Modify: `apps/web/tests/run-console.test.tsx`
- Modify: `apps/opencode-shell/src/components/session/session-header.tsx` if PR button state needs the same message

- [x] **Step 1: Add failing API test for plugin verification failure detail**

  Use a fixture equivalent to trace `197812...`:

  - task is `executing`;
  - `.vela/pr.md` exists;
  - commit exists;
  - `.vela/verification-status.json` is `verified:false` with reason `Delivery session ended without running verification commands after code edits.`

  Expected snapshot:

  - `task.stage === "needs_repair"`;
  - `controls.canCreatePr === false`;
  - snapshot includes a user-facing repair reason.

- [x] **Step 2: Expose repair reason in task snapshot**

  Extend snapshot shape minimally:

  ```ts
  repair?: {
    reason: string;
    message: string;
  }
  ```

  Map plugin verification failure to:

  - reason: `plugin_verification_failed`
  - message: `代码改动后没有重新运行验证，已阻止进入 PR-ready。`

- [x] **Step 3: Render repair reason in 5173 task page**

  In `apps/web/src/runConsole.tsx`, when `model.task.stage === "needs_repair"` and repair exists:

  - show the message near the top of the transcript/status area;
  - keep the composer available for steering;
  - do not show create PR.

  Run:

  ```bash
  pnpm --filter @vela/web test -- run-console.test.tsx
  ```

  Expected: test HTML contains the repair message and does not contain enabled create PR control.

## Task 3: Remove Close From The Persistent Artifact Tab

**Files:**

- Modify: `apps/opencode-shell/src/pages/session/session-side-panel.tsx`
- Modify: `apps/opencode-shell/src/pages/session/helpers.ts`
- Modify: `apps/opencode-shell/src/pages/session/helpers-tabs.test.ts`

- [ ] **Step 1: Add failing tab behavior test**

  Update `helpers-tabs.test.ts` so Vela artifact tab is treated as persistent when artifacts are available:

  - active tab may be `artifact`;
  - `closableTab()` must not return `artifact`;
  - middle-click close should not close `artifact`.

  Run:

  ```bash
  pnpm --filter @vela/opencode-shell test -- helpers-tabs.test.ts
  ```

  Expected before implementation: FAIL because artifact is currently closable.

- [ ] **Step 2: Remove artifact tab close UI**

  In `session-side-panel.tsx`:

  - remove `closeButton` from the `Tabs.Trigger value="artifact"`;
  - remove `hideCloseButton`/middle-click close behavior for artifact;
  - keep the tab visible when `artifactsAvailable()` is true.

  Run the same test again.

## Task 4: Reuse OpenCode Rendering For Plan And PR Artifacts

**Files:**

- Modify: `apps/opencode-shell/src/vela/vela-artifact-panel.tsx`
- Modify: `apps/opencode-shell/src/vela/vela-api.ts`
- Modify: `apps/opencode-shell/src/vela/vela-api.test.ts`
- Test: add `apps/opencode-shell/src/vela/vela-artifact-panel.test.tsx` if current test setup supports Solid component rendering

- [ ] **Step 1: Preserve Vela-owned tab shell**

  Keep the right-side tab as a Vela-owned surface named `产物`.

  The tab is responsible for:

  - selecting artifact files;
  - showing artifact state;
  - refreshing artifact workspace.

  It must not create another custom markdown renderer.

- [ ] **Step 2: Render artifact contents with OpenCode UI primitives**

  Current `VelaArtifactPanel` already uses `@opencode-ai/ui/markdown`.

  Refactor the panel so the two inner files are rendered as OpenCode-style document panes:

  - one tab/segmented control for `.vela/plan.md`;
  - one tab/segmented control for `.vela/pr.md`;
  - use `Markdown` from `@opencode-ai/ui/markdown`;
  - keep OpenCode typography/copy-button behavior;
  - no nested cards around the whole file content.

  Do not implement line comments in this task.

- [ ] **Step 3: Decide line-question integration as a follow-up**

  Document in code comments or plan notes:

  - OpenCode line comments are file/diff primitives tied to file path and prompt context.
  - Vela artifacts are generated workflow files, not source diffs.
  - If line-level questions are needed, the correct follow-up is to open `.vela/plan.md` and `.vela/pr.md` as normal file tabs using `tabs().open(filePath)`, not duplicate the line-comment system inside `VelaArtifactPanel`.

## Task 5: Restore Round 4 Live Demo Checks

**Files:**

- Create: `scripts/live-pr.mjs`
- Modify: `package.json`
- Modify: `apps/web/e2e/live-pr-acceptance.spec.ts`
- Modify: `apps/web/e2e/live-pr-harness.ts`
- Modify: `apps/web/playwright.live-pr.config.ts` only if naming/config drift is found
- Modify: `apps/api/scripts/live-p0-smoke.mjs` only for API smoke assertions
- Test: `apps/api/tests/live-pr-script.test.mjs`

- [x] **Step 0: Add async local live PR runner**

  Add a local runner that:

  - pins the tested code with `git worktree --detach <sha>`;
  - starts the live run in the background;
  - assigns isolated API/web/OpenCode shell/OpenCode server ports;
  - writes status/logs/evidence under `.vela/live-runs/<runId>/`;
  - inherits local environment at runtime without writing secrets into status files;
  - keeps Docker/cloud out of the first version to avoid LiteLLM/CF/local-worker networking tail risk.

- [ ] **Step 1: Add live assertions for topbar and artifact tab**

  In the headed live PR test:

  - assert task id is visible in the 5174 topbar;
  - assert return-to-5173 control is visible;
  - assert browser-like forward/back controls are absent in Vela shell mode;
  - assert artifact tab is visible and has no close button.

- [ ] **Step 2: Add live assertion for terminal stage**

  The live test must fail if final task stage is not `pr_ready` or `pr_created`.

  If final stage is `needs_repair`, collect:

  - task id;
  - repair reason;
  - `.vela/verification-status.json`;
  - `.vela/pr.md` presence.

- [ ] **Step 3: Run a fast non-live gate first**

  Run:

  ```bash
  pnpm --filter @vela/opencode-runner test -- opencode-runner.test.ts profile-files.test.ts
  pnpm --filter @vela/api test -- api.test.ts
  pnpm --filter @vela/opencode-shell test -- vela-api.test.ts helpers-tabs.test.ts
  pnpm --filter @vela/web test -- run-console.test.tsx
  ```

  Expected: all pass before using the expensive live PR check.

## Task 6: Commit And Push

**Files:**

- No source files beyond Tasks 1-5.

- [ ] **Step 1: Review diff**

  Run:

  ```bash
  git status --short
  git diff --stat
  ```

  Expected: only files listed in this plan changed.

- [ ] **Step 2: Commit with script**

  Run:

  ```bash
  git add apps packages scripts docs
  scripts/committer -m "fix: 收敛live交付和产物页"
  ```

  Expected: commit succeeds.

- [ ] **Step 3: Push with script**

  Run:

  ```bash
  scripts/pusher origin main
  ```

  Expected: repository is clean and up to date.

## Acceptance

- A Vela post-plan question answer is only actionable when Vela can observe the matching question and the task is or can sync to `plan_ready`.
- If an agent asks the post-plan question before plan readiness, Vela shows a clear repair reason.
- If an agent finishes with stale verification, Vela shows a clear repair reason and keeps PR creation disabled.
- The 5174 artifact tab is persistent and cannot be closed while artifacts are available.
- `.vela/plan.md` and `.vela/pr.md` are shown through OpenCode UI primitives inside the Vela-owned right-side tab.
- The expensive live PR check gives enough evidence to know whether failure is state-machine, verification, UI, or demo-environment related.
