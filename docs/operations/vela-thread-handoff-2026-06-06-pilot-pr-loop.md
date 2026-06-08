# Vela Thread Handoff: Pilot PR Loop

Date: 2026-06-06
Branch: `main`
Latest pushed commit: `b4119b5 Add Pilot PR handoff artifact flow`

## Why This Handoff Exists

The next thread will likely run on a lower-cost model or a fresh GPT-5.5 Codex context. Do not restart the abstraction debate from scratch. The recent thread converged on this direction:

- `Pilot` is the main MVP path: one agent explores, clarifies, plans, executes, verifies, and prepares PR handoff.
- Legacy `vela-build` and `/build-plan` were removed from the active Pilot flow; the default direction is one Pilot session plus native OpenCode question replies.
- Vela should reuse OpenCode control-plane behavior where possible. Avoid adding heavy Vela-owned workflow machinery unless the existing OpenCode/Superpowers path cannot express the requirement.
- Prompt/profile changes must be stage-aware. Do not inject every future instruction into the initial launch prompt.

## Current Repo State

At handoff time:

- `git status --short` was clean.
- `git push` succeeded to `origin/main`.
- `bd dolt push` succeeded.
- Latest visible commits:
  - `b4119b5 Add Pilot PR handoff artifact flow`
  - `617766d Add bun for opencode-shell tests`
  - `e34d208 Refine session context panel`
  - `bbeb9ee Clarify Pilot worktree plan path`
  - `3f6569f Revert overfit Pilot TDD write gates`
  - `65db6b1 Revert "Harden Vela pilot workflow gates"`

## Important User Preferences

- Use Serena for code understanding.
- Use `rtk` wrappers for shell commands where practical.
- Use Retinue only for low-level/read-only dirty work; do not delegate architecture.
- Do not do broad/full log scans. Use trace tooling or improve infrastructure if logs are too noisy.
- Do not overfit hooks around one weak model failure. The user explicitly suspects Doubao lite was not agent-trained enough, and several hard gates were reverted.
- Keep discussion concise and evidence-backed. If an abstraction smells wrong, pause and discuss instead of layering fixes.
- Commit and push most finished changes; do not leave local-only work.

## Current Pilot Workflow Contract

The intended Pilot flow is:

1. User enters a requirement through Vela, which launches or opens an OpenCode shell session.
2. Pilot receives a launch prompt with:
   - task id
   - current OpenCode cwd is the task repo worktree
   - exact relative plan path from cwd: `.vela/plan.md`
   - Chinese communication and Chinese plan requirements
   - warning not to use absolute paths or create nested `.vela/tasks/<taskId>` artifact directories
3. Pilot explores the repo.
4. If the task is complex or materially ambiguous, Pilot should use the OpenCode-native `question` tool before writing the plan.
5. Pilot must not ask "should I write the plan?" Writing the plan is the planning artifact, not a user approval gate.
6. Once clear enough, Pilot writes the Chinese plan to `.vela/plan.md` and appends `<!-- vela:plan-ready -->`.
7. Immediately after the ready plan marker, Pilot should use the OpenCode-native `question` tool with the Vela three-option decision:
   - `执行计划`
   - `请求高标准审查`
   - `修改计划`
8. If user chooses `执行计划`, Vela forwards the OpenCode `question` answer, records the task as `executing`, and does not send a separate execution prompt.
9. The same Pilot agent continues from the `执行计划` answer and follows the plan/execution discipline already in its profile and compact skills:
   - read current plan
   - load `superpowers/executing-plans`, `superpowers/test-driven-development`, and `superpowers/verification-before-completion`
   - write tests where appropriate
   - run verification
   - only after code changes, verification, and a local commit, write Chinese PR draft to `.vela/pr.md`
10. Vela syncs artifacts. When `change_summary`, passed `verify_report`, and `pr_handoff` exist, task can become `pr_ready`.
11. PR creation defaults to the `pr_handoff` title/body/head branch.

## Files Touched By Latest Commit

Core schema:

- `packages/core/src/index.ts`
  - added artifact kind `pr_handoff`
  - added `PrHandoffArtifactSchema`

Artifact workspace:

- `packages/opencode-runner/src/prompt-packet.ts`
  - `buildVelaArtifactWorkspace(taskId)` now includes:
    - `.vela/plan.md`
    - `.vela/pr.md`

Pilot profile:

- `packages/opencode-runner/src/profile-files.ts`
  - Pilot should communicate in Chinese.
  - Pilot should not ask whether to write the plan.
  - Ambiguity should be handled with OpenCode-native `question`; once clear enough, write Chinese Vela plan artifact directly.

API launch prompt:

- `apps/api/src/server.ts`
  - initial prompt includes Chinese communication and Chinese plan requirements.
  - initial prompt says to ask a short batch of focused questions for materially ambiguous details.
  - initial prompt explicitly says not to ask whether to write the plan.
  - initial prompt does not mention PR handoff; that is intentionally not injected during planning.

API workflow:

- `apps/api/src/index.ts`
  - `syncArtifacts()` now syncs plan and PR handoff.
  - `syncPrHandoffArtifact()` reads only `.vela/pr.md` relative to the worktree cwd. The old nested `.vela/tasks/<taskId>/pr.md` path is not a current artifact contract.
  - `promotePrReadyWhenArtifactsComplete()` promotes to `pr_ready` only when:
    - stage is `executing`, `verifying`, or `verified`
    - `change_summary` exists
    - `verify_report.status === "passed"`
    - `pr_handoff` exists
  - `startPilotExecution()` records the `executing` projection and execution run; it must not send an execution steer prompt.
  - `/api/tasks/:id/pr` uses `pr_handoff` defaults if title/body/head/base are not supplied.
  - snapshots expose `pr` as ready when `pr_handoff` exists but no PR has been created.

## Verification Already Run

Manual target commands run before commit:

```bash
rtk pnpm --filter @vela/core exec vitest run tests/schemas.test.ts
rtk pnpm --filter @vela/opencode-runner exec vitest run tests/opencode-runner.test.ts tests/profile-files.test.ts
rtk pnpm --filter @vela/api exec vitest run tests/api.test.ts tests/server.test.ts
rtk pnpm exec tsc --noEmit -p apps/api/tsconfig.json
git diff --check
```

Commit hooks also ran:

- pre-commit:
  - `pnpm --filter @vela/opencode-runner test`
  - `pnpm --filter @vela/opencode-runner build`
- post-commit after local commit and again after rebase:
  - `pnpm --filter @vela/opencode-runner test`
  - `pnpm run opencode:refresh`
- pre-push:
  - `pnpm run test`
  - `pnpm run build`

All passed.

## Known Open Issues

### 1. Real Pilot E2E Still Needs Live Validation

The latest commit has unit/API coverage for:

- prompt boundaries
- executing-stage projection after the native OpenCode question answer
- artifact sync
- `pr_ready` promotion
- PR defaults from handoff

It does not prove a real model reliably follows the flow end-to-end. The user has been testing live traces manually. The next thread should not claim full E2E stability without live evidence.

### 2. Recent Trace To Study

User reported:

```text
vela_trace=7bcb6a25-64ce-44a6-ab7f-9d5fe68bc4ad:ses_16336eb4dffemtKYCMMKpdwtVC
```

Observed behavior: agent printed a plan first, then asked whether to write it.

Interpretation pinned in this thread:

- This is wrong for Pilot.
- The gate is not "whether to write plan".
- Correct behavior:
  - ask clarifying questions before plan if blocking ambiguity remains
  - otherwise write the plan artifact directly
  - after writing ready plan, ask the Vela three-option next-step question

The latest commit added prompt/profile language to address this, but the exact trace has not been re-run after push.

### 3. `/execute-plan` Naming Is Still Confusing

Current code still has this split:

- The Vela three-option question answer path calls `startPilotExecution()` to record execution state only; the same Pilot session continues from the native OpenCode question answer.
- The `/execute-plan`, `/plan/accept`, and `/run` routes still call `executePlan()`, which goes through `prepareBuildPlanCommand()` / `dispatchBuildPlanCommand()` legacy-ish path.

Route names such as `/execute-plan` may remain as compatibility URLs, but they should project the same Pilot session into execution rather than dispatching a build command or switching agents.

### 4. Real Change/Verify Artifact Ingestion Is Not Fully Productized

The API has artifact sync for plan and PR handoff files. `change_summary` and `verify_report` currently come from runner/verifier paths or tests. A robust Pilot PR loop still needs the real source of change/verify artifacts to be clear and reliable.

Question to resolve before implementation:

- Should the same OpenCode plugin/runtime event path produce these artifacts?
- Should Vela run its own verifier after Pilot reports completion?
- How should failed verification and missing external dependencies be surfaced?

Do not solve this by adding arbitrary hooks before discussing the abstraction.

### 5. TDD Discipline Is Still Prompt-Driven

Earlier hard hooks around TDD/write gates were reverted because they overfit weak model behavior and could block legitimate work. Current direction:

- Load Superpowers TDD/executing/verification skills at executing stage.
- Make prompt expectations explicit.
- Avoid hard-deny hooks unless there is clear evidence and a narrow contract.

The user still wants better agent discipline, but not noisy or brittle gates.

### 6. Chinese Output Policy

Current intent:

- agent talks to user in Chinese
- plan is Chinese
- PR title/body are Chinese by default

This is partially prompt/profile enforced, not a hard parser gate.

## Suggested Next Steps

1. Re-run a live Pilot trace with a complex full-stack requirement.
2. Use trace infrastructure, not broad log scanning, to confirm:
   - did Pilot use the OpenCode `question` tool before plan when ambiguity exists?
   - did it avoid asking "should I write the plan?"
   - did it write `.vela/plan.md` relative to the worktree cwd, without creating a nested `.vela/tasks/<taskId>` artifact path?
   - did it call the three-option post-plan question after ready marker?
   - after `执行计划`, did the same agent continue without waiting for a Vela continuation prompt?
   - did it write tests where appropriate?
   - did it write `.vela/pr.md` only after verification and local commit?
3. If live behavior still fails, first decide whether the issue is:
   - prompt wording
   - missing OpenCode tool availability
   - wrong session/profile not hot-reloaded
   - weak model capability
   - missing Vela state transition/injection point
4. Only then edit code.

## Useful Commands

```bash
bd prime
bd ready
bd show <id>
bd dolt pull
bd dolt push

rtk git status --short
rtk git log --oneline -6

rtk pnpm --filter @vela/api exec vitest run tests/api.test.ts tests/server.test.ts
rtk pnpm --filter @vela/opencode-runner exec vitest run tests/opencode-runner.test.ts tests/profile-files.test.ts
rtk pnpm --filter @vela/core exec vitest run tests/schemas.test.ts
rtk pnpm exec tsc --noEmit -p apps/api/tsconfig.json
```

## Warnings For Next Thread

- Do not treat `.beads/issues.jsonl` as collaboration source of truth. Use Dolt remote.
- Pull before claiming bd issues.
- Do not full-scan logs. Use trace tooling or improve the trace tool.
- Do not silently edit AGENTS.md or local-only rtk conventions unless the user asks.
- Do not add another Vela-owned workflow abstraction without first checking OpenCode/Superpowers/OMO precedent.
- Do not regress same-session Pilot execution into legacy Vela Build unless explicitly working on the legacy path.
- Do not put PR handoff instructions in the initial planning prompt; keep stage-aware injection.
