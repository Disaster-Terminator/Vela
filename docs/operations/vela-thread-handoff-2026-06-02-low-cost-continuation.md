# Vela Handoff 2026-06-02: low-cost continuation after build-plan cleanup

## Purpose

This handoff is for the next low-cost development thread. Codex quota is limited,
so the next agent should handle bounded implementation and verification work, and
must escalate architecture/product decisions back to the user.

The current sensitive area is Vela's OpenCode integration. Do not invent another
Vela-side planner, artifact renderer, or session abstraction unless the user
explicitly approves it after review.

## Current Repo State

Branch: `main`

Latest pushed code commit:

- `5379473 Require native post-plan choice and honest verification`

Current tracked working tree was clean after the push:

```text
## main...origin/main
```

Beads/Dolt state:

- `bd / Dolt` sync now uses the source repository `origin`.
- Issue data is stored on the same GitHub repo under `refs/dolt/data`.
- Confirmed remote ref:

```text
75142b64cc0ce43135e2cbceebb62023c93935d0 refs/dolt/data
```

`.beads/issues.jsonl` is ignored and is only a local export. Do not commit it.

## Decisions Already Made

### Beads Sync

Use the code repository's `origin` for beads Dolt sync. Do not create a separate
DoltHub or GitHub repository unless the user later decides there is a permissions
or data-separation reason.

Normal collaboration flow:

```bash
git pull --rebase
bd dolt pull
bd ready
bd show <id>
bd update <id> --claim
bd dolt push
```

Claiming before pulling is prohibited because two people are working on the same
branch.

### Build-Plan Workflow

Vela must reuse OpenCode's native interaction path where possible.

Correct direction:

- `vela-plan` writes a ready plan.
- After the plan is ready, `vela-plan` should use OpenCode's native Question
  tool to ask the user what to do next.
- Choices should include:
  - execute the plan, with instruction to type `/build-plan`;
  - high-standard review via subagents, currently a placeholder/follow-up;
  - continue revising the plan.
- If revising, the agent should either ask what is wrong or proactively list
  likely ambiguous/risky points.
- `/build-plan` should keep the same primary OpenCode session and route through
  Vela's command path to `vela-build`.
- `vela-build` must not claim verification passed when no verification command
  actually ran.

Wrong direction:

- Do not create a Vela API/web-generated post-plan question framework.
- Do not switch to a separate build session as a workaround.
- Do not hide Vela's own agents while exposing OpenCode's default `plan` and
  `build`.
- Do not solve duplicate slash commands by hiding only one frontend menu entry
  while leaving duplicate command sources unresolved.

### Plan File / Artifact UI

The current custom artifact page is probably the wrong abstraction.

Preferred direction for future review:

- Treat the plan as a real workspace file, likely under `.vela/tasks/<taskId>/plan.md`.
- Make the persistent plan tab essentially an auto-opened, pinned file preview.
- Reuse OpenCode's right-side workbench/file preview/comment capability instead
  of building a separate Vela artifact renderer.
- Do not wrap the plan in a heavy custom page unless the user approves a new
  product abstraction.

Open question for the user/high-level review:

- Whether Vela should move all task-local generated files into workspace-local
  `.vela/` so OpenCode can preview them naturally, and then exclude `.vela/`
  from external worktree/repo output where needed.

## Issue State

### `Vela-5of2` remains open

Title:

```text
Drive post-plan decision and honest build verification
```

Why it remains open:

- The latest fix only changed agent/profile instructions and runner tests.
- It did not add a backend/runtime observer that proves verification happened
  before a build run can be considered complete.

Known trace:

```text
vela_trace=ee8a28b8-9d84-4cca-810f-cdb98aa8c749:ses_179ac0084ffeynV39LSSehe5jH
```

Bounded diagnosis already run:

- plan file existed;
- plan was marked ready;
- `/build-plan` reached `vela-build`;
- there was no `question.asked` evidence;
- there was no verification command evidence.

Do not full-scan logs for this. Use the existing scoped diagnostics path.

Recommended follow-up implementation:

- Add runtime-level evidence tracking for verification attempts/results.
- Ensure build completion cannot report "verified" unless evidence exists.
- Add a focused trace/fixture test around "build ended without verification".

### Future issue candidate: plan tab/workspace `.vela`

Create or refine a bead before implementation. Suggested shape:

```text
Title: Reuse OpenCode file preview for persistent Vela plan tab
Priority: P1
Type: design/task
```

Acceptance criteria should include:

- plan is visible as a workspace file;
- plan tab opens automatically and cannot be closed accidentally;
- no separate Vela artifact renderer is introduced;
- OpenCode file preview/comment behavior is reused where feasible;
- `.vela/` storage and ignore/exclude behavior is documented and tested.

Escalate to the user before coding if this requires changing where task plans
are stored.

### Future issue candidate: high-standard review placeholder

Keep this behind the stable plan-build workflow.

Suggested shape:

```text
Title: Add high-standard post-plan review option
Priority: P2
Type: feature
```

This should probably use subagents/native OpenCode capabilities later, but do
not design a multi-agent framework now.

## Verification Already Performed

For commit `5379473`:

```bash
pnpm --filter @vela/opencode-runner test -- profile-files.test.ts
pnpm --filter @vela/api test -- track-task.test.mjs
pnpm --filter @vela/opencode-runner build
pnpm run test
pnpm run build
git push
bd dolt push
```

Observed:

- runner profile tests passed;
- API track-task tests passed;
- full repo test/build gate passed before push;
- Vite emitted existing asset/chunk warnings, not failures;
- code and Dolt data were pushed.

## How To Continue Safely

Start every work session with:

```bash
git pull --rebase
bd dolt pull
bd ready
```

Then pick one small issue:

```bash
bd show <id>
bd update <id> --claim
bd dolt push
```

Use bounded diagnostics:

```bash
pnpm --filter @vela/api track-task -- --trace 'vela_trace=<trace>:<session>' --json
```

Do not manually scan full OpenCode logs. If the scoped diagnostic is missing
needed evidence, improve the diagnostic tool or create an issue for doing so.

Use Retinue only for low-risk read-only auditing or implementation assistance.
The main agent owns edits. If a subagent proposes architecture changes, treat
that as input only and escalate before applying it.

## Escalation Rules

Escalate to the user/high-level reviewer before doing any of these:

- changing the OpenCode session topology;
- adding a new Vela-side planner/question/artifact framework;
- changing where plans or task artifacts are stored;
- replacing OpenCode file preview/workbench behavior with custom Vela UI;
- closing `Vela-5of2` without runtime evidence that verification is enforced;
- deleting the unused separate beads GitHub repository, if it still exists.

Low-cost agents may directly handle:

- focused tests for existing prompt/profile contracts;
- small frontend polish with clear acceptance criteria;
- scoped diagnostics around a provided `vela_trace`;
- bd cleanup when the user has already approved the issue changes;
- documentation updates that preserve the decisions above.

## Current Risk Summary

The product direction is not "build a Vela framework around OpenCode." The
direction is "use Vela to orchestrate stage gates while reusing OpenCode's
native session, command, question, file preview, permission, and workbench
capabilities."

Most recent mistakes came from fixing symptoms in Vela-owned UI/API layers
instead of checking whether OpenCode already had the right native abstraction.
Keep future changes small, evidence-backed, and tied to a bead.
