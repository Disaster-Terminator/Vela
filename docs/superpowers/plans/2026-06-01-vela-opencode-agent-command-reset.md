# Vela OpenCode Agent/Command Reset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Vela's old self-authored artifact/orchestrator abstraction with a thin OpenCode-native planner-to-builder workflow.

**Architecture:** Vela owns task/worktree/profile/verifier/PR control plane; OpenCode owns the agent loop. A task starts with a restricted custom planner agent that can research, ask OpenCode-native questions, and write `.vela/tasks/<taskId>/plan.md`; a custom slash command switches the same task context to a builder agent with execution permissions. Old DSL/context/plan-revise/floating-dock abstractions are deleted, not preserved.

**Tech Stack:** TypeScript, pnpm workspaces, Fastify API, OpenCode SDK, OpenCode custom agents/commands/plugins, Vitest, Playwright only for thin shell smoke.

---

## Source Of Truth

Read first:

- `docs/architecture/vela-opencode-agent-command-orchestration.md`

Do not treat older docs as current architecture. This implementation intentionally removes the old baselines.

## Deletion Policy

This reset has no backwards compatibility requirement. Remove misleading code and docs when they encode old abstractions.

Keep only:

- competition/product requirements still used by the app;
- `docs/architecture/vela-opencode-agent-command-orchestration.md`;
- a short OpenCode profile/runbook after it is updated;
- a short OMO/OpenCode evidence note after contradictory research docs are deleted;
- live observe runbooks that still match the OpenCode shell path.

Do not archive deleted docs inside the repo. Archived markdown is still scanned by agents and will reintroduce stale guidance.

## Documentation Deletion List

Delete these tracked docs during Task 1:

- `docs/architecture/opencode-app-shell-decision.md`
- `docs/architecture/vela-artifact-workflow-contract.md`
- `docs/operations/omo-superpowers-gap-analysis.md`
- `docs/operations/omo-superpowers-single-agent-research.md`
- `docs/operations/vela-thread-handoff-2026-05-31-navigation-jump.md`
- `docs/operations/vela-thread-handoff-2026-06-01-plan-gate-abstraction.md`
- every file under `docs/spikes/`
- `docs/superpowers/plans/2026-05-28-opencode-app-shell-vendor-adoption.md`
- `docs/superpowers/plans/2026-05-30-vela-single-agent-implementation-plan.md`
- `docs/superpowers/plans/2026-05-30-vela-single-agent-workflow.md`
- `docs/superpowers/plans/2026-06-01-omo-superpowers-baseline-workflow-reset.md`

Keep and update:

- `docs/operations/opencode-profile-config.md`
- `docs/operations/runtime-event-mapping.md`
- `docs/operations/task-tracking.md`
- `docs/operations/vela-live-observe.md`
- `docs/architecture/vela-opencode-agent-command-orchestration.md`
- this plan until the reset is implemented and committed

Create one replacement research note:

- `docs/operations/opencode-omo-evidence.md`

That file should only contain verified implementation evidence: OpenCode agent/command/permission/plugin surfaces and OMO's planner-only hook/start-work pattern. It must not describe old Vela artifacts as current decisions.

## Target File Structure

### Keep

- `apps/api/`: task API, runtime binding, verifier orchestration, PR handoff.
- `apps/opencode-shell/`: forked OpenCode shell, only thin Vela launch/session affordances.
- `packages/core/`: current domain schemas, simplified to the new workflow.
- `packages/opencode-runner/`: OpenCode profile, agents, command, plugin, SDK adapter.
- `packages/storage/`: current task/runtime/verifier persistence, reset schema allowed.
- `packages/repo-runner/`, `packages/verifier/`, `packages/pr/`: still useful control-plane pieces.

### Delete

- `packages/artifacts/`: old static context/plan builders.
- `packages/dsl/`: old requirement DSL abstraction.
- `packages/skills/`: old static skill matching authority.
- `packages/orchestrator/`: old stage/artifact gate engine.
- `packages/demo-runner/`: old deterministic artifact pipeline demo.
- `packages/model-adapter/`: old DSL extraction path.

### Create

- `packages/opencode-runner/src/workflow-ids.ts`
- `packages/opencode-runner/src/profile-files.ts`
- `packages/opencode-runner/src/vela-plugin.ts`
- `packages/opencode-runner/tests/profile-files.test.ts`
- `packages/opencode-runner/tests/vela-plugin.test.ts`
- `apps/api/tests/opencode-workflow.test.ts`
- `apps/api/scripts/live-agent-command-smoke.mjs`
- `docs/operations/opencode-omo-evidence.md`

## Task 1: Delete Stale Documentation And Write Evidence Note

**Files:**
- Delete: every file listed in "Documentation Deletion List"
- Create: `docs/operations/opencode-omo-evidence.md`
- Modify: `docs/operations/opencode-profile-config.md`
- Modify: `docs/operations/runtime-event-mapping.md`

- [ ] **Step 1: Remove stale markdown files**

Run:

```bash
git rm docs/architecture/opencode-app-shell-decision.md
git rm docs/architecture/vela-artifact-workflow-contract.md
git rm docs/operations/omo-superpowers-gap-analysis.md
git rm docs/operations/omo-superpowers-single-agent-research.md
git rm docs/operations/vela-thread-handoff-2026-05-31-navigation-jump.md
git rm docs/operations/vela-thread-handoff-2026-06-01-plan-gate-abstraction.md
git rm docs/spikes/*.md
git rm docs/superpowers/plans/2026-05-28-opencode-app-shell-vendor-adoption.md
git rm docs/superpowers/plans/2026-05-30-vela-single-agent-implementation-plan.md
git rm docs/superpowers/plans/2026-05-30-vela-single-agent-workflow.md
git rm docs/superpowers/plans/2026-06-01-omo-superpowers-baseline-workflow-reset.md
```

Expected: files are removed from `git status`. Do not move them to an archive folder.

- [ ] **Step 2: Write replacement evidence note**

Create `docs/operations/opencode-omo-evidence.md`:

```markdown
# OpenCode / OMO Evidence For Vela

Date: 2026-06-01

## Current Decision

Vela is an OpenCode enhancement layer. It uses OpenCode agents, commands,
permissions, questions, and plugins to constrain the task workflow.

## OpenCode Evidence

- `opencode.json` can define custom agents with `mode`, `model`, `prompt`, and
  `permission`.
- `opencode.json` can define custom slash commands with `template`,
  `description`, `agent`, and `model`.
- OpenCode permission config supports the `question` tool.
- OpenCode plugins can intercept `chat.message`, `command.execute.before`, and
  `tool.execute.before`.
- OpenCode plugins can block a tool call by throwing from `tool.execute.before`.

## OMO Evidence

- OMO's planner pattern is read-only except for plan markdown files.
- OMO uses hooks to enforce planner-only file writes instead of trusting prompt
  text.
- OMO uses a slash-command handoff from plan to execution.

## Vela Translation

- Vela planner agent can research, ask OpenCode questions, and write only
  `.vela/tasks/<taskId>/plan.md`.
- Vela builder agent runs only through a plan-to-build slash command.
- Vela verifier and PR handoff remain outside the agent's authority.
```

- [ ] **Step 3: Update OpenCode profile runbook**

Edit `docs/operations/opencode-profile-config.md` so its first decision block says:

```markdown
Vela's OpenCode profile owns only OpenCode-native configuration:
agents, commands, permissions, plugins, providers, and model defaults.

If a workflow rule can be represented as OpenCode agent, command, permission,
or plugin behavior, represent it there instead of in Vela API prompt packets.
```

- [ ] **Step 4: Verify stale terms are gone from live docs**

Run:

```bash
rg -n "context.md|questions.md|notepad.md|evidence.md|PlanAttempt|GateResult|plan/revise|VelaPlanDecisionDock" docs
```

Expected: no matches outside this plan and the architecture reset doc.

- [ ] **Step 5: Commit docs cleanup**

```bash
git add docs
git commit -m "docs: remove stale orchestration baselines"
```

## Task 2: Simplify Core Workflow Schema

**Files:**
- Modify: `packages/core/src/index.ts`
- Modify: `packages/core/tests/schemas.test.ts`
- Delete package references to old deleted packages in root/package manifests during Task 6

- [ ] **Step 1: Replace old task stages with OpenCode workflow stages**

In `packages/core/src/index.ts`, replace `TaskStageSchema` with:

```ts
export const TaskStageSchema = z.enum([
  "created",
  "planning",
  "waiting_question",
  "plan_ready",
  "executing",
  "waiting_permission",
  "verifying",
  "verified",
  "needs_repair",
  "pr_ready",
  "pr_created",
  "failed",
  "cancelled"
]);
```

- [ ] **Step 2: Replace old artifact kinds**

Replace `ArtifactKindSchema` and `ArtifactRecordMapSchema` with only current workflow records:

```ts
export const ArtifactKindSchema = z.enum([
  "plan",
  "execution_run",
  "change_summary",
  "verify_report",
  "pr_artifact"
]);

export const ArtifactRecordMapSchema = z.object({
  plan: ArtifactRecordSchema.optional(),
  execution_run: ArtifactRecordSchema.optional(),
  change_summary: ArtifactRecordSchema.optional(),
  verify_report: ArtifactRecordSchema.optional(),
  pr_artifact: ArtifactRecordSchema.optional()
});
```

- [ ] **Step 3: Remove old schema exports**

Delete these schemas and exported types from `packages/core/src/index.ts`:

- `RequirementDslSchema`
- `RequirementDsl`
- `ContextManifestSchema`
- `ContextManifest`
- `DeliveryPlanSchema`
- `DeliveryPlan`
- `ExecutionContractSchema`
- `ExecutionContract`

Keep `VerifyReportSchema`, task/runtime binding schemas, permission/question event types, and PR artifact types.

- [ ] **Step 4: Add plan summary schema**

Add:

```ts
export const VelaPlanSummarySchema = z.object({
  taskId: z.string().min(1),
  path: z.string().min(1),
  ready: z.boolean(),
  goal: z.string().min(1).optional(),
  blockers: z.array(z.string().min(1)).default([]),
  verifyCommands: z.array(z.string().min(1)).default([])
});

export type VelaPlanSummary = z.infer<typeof VelaPlanSummarySchema>;
```

- [ ] **Step 5: Update core schema tests**

In `packages/core/tests/schemas.test.ts`, replace old artifact/stage expectations with:

```ts
expect(TaskStageSchema.options).toEqual([
  "created",
  "planning",
  "waiting_question",
  "plan_ready",
  "executing",
  "waiting_permission",
  "verifying",
  "verified",
  "needs_repair",
  "pr_ready",
  "pr_created",
  "failed",
  "cancelled"
]);

expect(ArtifactKindSchema.options).toEqual([
  "plan",
  "execution_run",
  "change_summary",
  "verify_report",
  "pr_artifact"
]);
```

Add a `VelaPlanSummarySchema` parse test with a ready plan and a blocked plan.

- [ ] **Step 6: Run core tests**

Run:

```bash
pnpm --filter @vela/core test
```

Expected: core tests pass after code updates.

- [ ] **Step 7: Commit core reset**

```bash
git add packages/core
git commit -m "refactor: simplify core workflow schema"
```

## Task 3: Build OpenCode Agent, Command, Permission, And Plugin Files

**Files:**
- Create: `packages/opencode-runner/src/workflow-ids.ts`
- Create: `packages/opencode-runner/src/profile-files.ts`
- Create: `packages/opencode-runner/src/vela-plugin.ts`
- Modify: `packages/opencode-runner/src/permission-profiles.ts`
- Modify: `packages/opencode-runner/src/index.ts`
- Test: `packages/opencode-runner/tests/profile-files.test.ts`
- Test: `packages/opencode-runner/tests/vela-plugin.test.ts`

- [ ] **Step 1: Add workflow ids**

Create `packages/opencode-runner/src/workflow-ids.ts`:

```ts
export const VELA_PLANNER_AGENT = "vela-plan";
export const VELA_BUILDER_AGENT = "vela-build";
export const VELA_PLAN_TO_BUILD_COMMAND = "build-plan";
export const VELA_PLAN_READY_MARKER = "<!-- vela:plan-ready -->";
export const VELA_TASK_PLAN_RELATIVE_PATH = ".vela/tasks/{taskId}/plan.md";
```

Names are isolated here so product naming can change without touching the workflow.

- [ ] **Step 2: Replace old permission stages**

In `packages/opencode-runner/src/permission-profiles.ts`, replace `OpenCodeStage` with:

```ts
export type OpenCodeStage = "planning" | "execution";
```

Replace planning rules with:

```ts
const planningRules: ReadonlyArray<PermissionRule> = Object.freeze([
  { permission: "read", pattern: "*", action: "allow" },
  { permission: "glob", pattern: "*", action: "allow" },
  { permission: "grep", pattern: "*", action: "allow" },
  { permission: "list", pattern: "*", action: "allow" },
  { permission: "lsp", pattern: "*", action: "allow" },
  { permission: "question", pattern: "*", action: "allow" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "write", pattern: "*", action: "deny" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);
```

Change `buildStagePermissionRules("planning", { worktreePath, taskId })` so it appends allow rules only for:

```ts
`${worktreePath}/.vela/tasks/${taskId}/plan.md`
```

Do not allow `.vela/tasks/**`.

- [ ] **Step 3: Add profile file builder**

Create `packages/opencode-runner/src/profile-files.ts` with a pure builder:

```ts
import { VELA_BUILDER_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND } from "./workflow-ids.js";

export type VelaOpenCodeProfileFile = {
  path: string;
  content: string;
};

export function buildVelaOpenCodeProfileFiles(): VelaOpenCodeProfileFile[] {
  return [
    {
      path: "opencode.json",
      content: `${JSON.stringify({
        "$schema": "https://opencode.ai/config.json",
        agent: {
          [VELA_PLANNER_AGENT]: {
            mode: "primary",
            prompt: "{file:./agents/vela-plan.md}"
          },
          [VELA_BUILDER_AGENT]: {
            mode: "primary",
            prompt: "{file:./agents/vela-build.md}"
          }
        },
        command: {
          [VELA_PLAN_TO_BUILD_COMMAND]: {
            description: "Switch from Vela planning to implementation",
            agent: VELA_BUILDER_AGENT,
            template: "{file:./commands/build-plan.md}"
          }
        },
        plugin: ["./plugins/vela-workflow.mjs"]
      }, null, 2)}\n`
    },
    {
      path: "agents/vela-plan.md",
      content: plannerPrompt()
    },
    {
      path: "agents/vela-build.md",
      content: builderPrompt()
    },
    {
      path: "commands/build-plan.md",
      content: buildPlanCommandTemplate()
    },
    {
      path: "plugins/vela-workflow.mjs",
      content: velaWorkflowPluginSource()
    }
  ];
}
```

Implement `plannerPrompt`, `builderPrompt`, `buildPlanCommandTemplate`, and `velaWorkflowPluginSource` in the same file as string builders. Keep prompts short and procedural; enforcement belongs in permissions and plugin hooks.

- [ ] **Step 4: Add plugin policy functions**

Create `packages/opencode-runner/src/vela-plugin.ts` as testable pure policy helpers:

```ts
import { VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

export type VelaCommandGateInput = {
  command: string;
  taskId?: string;
  planPath?: string;
  planText?: string;
};

export function evaluatePlanToBuildGate(input: VelaCommandGateInput) {
  if (!input.taskId) return { ok: false as const, reason: "missing_task_id" };
  if (!input.planPath?.endsWith(`.vela/tasks/${input.taskId}/plan.md`)) {
    return { ok: false as const, reason: "wrong_plan_path" };
  }
  if (!input.planText?.includes(VELA_PLAN_READY_MARKER)) {
    return { ok: false as const, reason: "plan_not_ready" };
  }
  if (/阻塞问题|待澄清|blocking question/i.test(input.planText)) {
    return { ok: false as const, reason: "plan_has_blockers" };
  }
  return { ok: true as const };
}
```

The runtime plugin source generated in `profile-files.ts` should call equivalent logic in JavaScript. Tests cover the TypeScript helper; live smoke covers the generated plugin.

- [ ] **Step 5: Export new builders**

In `packages/opencode-runner/src/index.ts`, export:

```ts
export * from "./workflow-ids.js";
export * from "./profile-files.js";
export * from "./vela-plugin.js";
```

- [ ] **Step 6: Write profile tests**

Create `packages/opencode-runner/tests/profile-files.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildVelaOpenCodeProfileFiles, VELA_BUILDER_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND } from "../src/index.js";

describe("Vela OpenCode profile files", () => {
  it("defines planner, builder, command, and plugin files", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);

    expect(config.agent[VELA_PLANNER_AGENT].mode).toBe("primary");
    expect(config.agent[VELA_BUILDER_AGENT].mode).toBe("primary");
    expect(config.command[VELA_PLAN_TO_BUILD_COMMAND].agent).toBe(VELA_BUILDER_AGENT);
    expect(config.plugin).toEqual(["./plugins/vela-workflow.mjs"]);
    expect(files.map((file) => file.path)).toContain("agents/vela-plan.md");
    expect(files.map((file) => file.path)).toContain("commands/build-plan.md");
  });
});
```

- [ ] **Step 7: Write plugin policy tests**

Create `packages/opencode-runner/tests/vela-plugin.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { evaluatePlanToBuildGate, VELA_PLAN_READY_MARKER } from "../src/index.js";

describe("plan-to-build gate", () => {
  it("rejects missing current task", () => {
    expect(evaluatePlanToBuildGate({ command: "build-plan" })).toEqual({ ok: false, reason: "missing_task_id" });
  });

  it("rejects a plan outside the current task", () => {
    expect(evaluatePlanToBuildGate({
      command: "build-plan",
      taskId: "task-1",
      planPath: ".vela/tasks/task-2/plan.md",
      planText: VELA_PLAN_READY_MARKER
    })).toEqual({ ok: false, reason: "wrong_plan_path" });
  });

  it("accepts a ready current-task plan", () => {
    expect(evaluatePlanToBuildGate({
      command: "build-plan",
      taskId: "task-1",
      planPath: ".vela/tasks/task-1/plan.md",
      planText: `# Plan\n\n${VELA_PLAN_READY_MARKER}`
    })).toEqual({ ok: true });
  });
});
```

- [ ] **Step 8: Run opencode-runner tests**

```bash
pnpm --filter @vela/opencode-runner test
```

Expected: all opencode-runner tests pass.

- [ ] **Step 9: Commit OpenCode workflow package**

```bash
git add packages/opencode-runner
git commit -m "feat: define vela opencode workflow profile"
```

## Task 4: Generate The Vela OpenCode Profile At Runtime

**Files:**
- Modify: `scripts/dev-runtime.mjs`
- Modify: `scripts/opencode-profile.mjs`
- Modify: `scripts/sync-opencode-profile.mjs`
- Modify: `package.json`
- Test: existing script tests if present; otherwise add focused Node tests under `scripts/*.test.mjs` only if the repo already runs script tests

- [ ] **Step 1: Add a profile writer helper to `scripts/dev-runtime.mjs`**

Add a function near `buildVelaOpenCodeProfileEnv`:

```js
export async function ensureVelaOpenCodeWorkflowProfile(env, root = projectRoot) {
  const { buildVelaOpenCodeProfileFiles } = await import("@vela/opencode-runner");
  const profileEnv = buildVelaOpenCodeProfileEnv(env, root);
  const configDir = profileEnv.OPENCODE_CONFIG_DIR;

  for (const file of buildVelaOpenCodeProfileFiles()) {
    const target = resolve(configDir, file.path);
    mkdirSync(resolve(target, ".."), { recursive: true });
    writeFileSync(target, file.content, "utf8");
  }

  return profileEnv;
}
```

- [ ] **Step 2: Call the profile writer before starting OpenCode**

In the dev runtime path that starts managed OpenCode, call `ensureVelaOpenCodeWorkflowProfile(managedEnv, root)` before spawning `opencode serve`.

Expected behavior: `.vela/opencode/xdg/config/opencode/opencode.json`, agent prompts, command template, and plugin are always regenerated from source.

- [ ] **Step 3: Update profile doctor**

In `scripts/opencode-profile.mjs`, print:

```txt
agents: vela-plan, vela-build
command: build-plan
plugin: plugins/vela-workflow.mjs
```

Read these from generated files instead of hardcoding where reasonable.

- [ ] **Step 4: Keep provider sync but stop overwriting workflow config**

In `scripts/sync-opencode-profile.mjs`, preserve provider/model/credential fields from the host profile, then merge in Vela workflow fields from `buildVelaOpenCodeProfileFiles()`. Vela's `agent`, `command`, and `plugin` keys win over host profile values.

- [ ] **Step 5: Verify profile generation**

Run:

```bash
pnpm --filter @vela/opencode-runner build
pnpm run opencode:doctor
```

Expected: doctor reports the generated agents, command, and plugin.

- [ ] **Step 6: Commit profile generation**

```bash
git add scripts package.json
git commit -m "feat: generate vela opencode workflow profile"
```

## Task 5: Replace API Planning And Execution Dispatch

**Files:**
- Modify: `apps/api/src/server.ts`
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`
- Create: `apps/api/tests/opencode-workflow.test.ts`
- Delete old prompt packet usage from `packages/opencode-runner/src/prompt-packet.ts` after call sites are gone

- [ ] **Step 1: Planning starts a planner session**

In `apps/api/src/server.ts`, change `startPlanning` to create/reuse a session with:

```ts
agent: VELA_PLANNER_AGENT,
permission: buildStagePermissionRules("planning", {
  worktreePath: binding.worktree.path,
  taskId: task.id
})
```

Then prompt with only the user's requirement as a user message. Do not send the old large Vela planning system prompt; the planner agent prompt comes from the OpenCode profile.

- [ ] **Step 2: Planning stage is `planning`**

In task creation and planning dispatch code in `apps/api/src/index.ts`, set stage to `planning` once the OpenCode planner prompt is dispatched.

Question events from OpenCode should move the task to `waiting_question`; resolving the question returns it to `planning`.

- [ ] **Step 3: Remove `/plan/revise`**

Delete the route:

```txt
POST /api/tasks/:id/plan/revise
```

Delete tests that assert plan revision prompt dispatch. Replace them with tests that assert follow-up steering is forwarded to the current planner session as normal OpenCode input.

- [ ] **Step 4: Replace accept-plan execution with command dispatch**

Remove old `accept_plan` command handling that builds an `ExecutionContract`.

Add a narrow API shortcut:

```txt
POST /api/tasks/:id/commands/build-plan
```

This endpoint calls OpenCode `session.command` with:

```ts
{
  command: VELA_PLAN_TO_BUILD_COMMAND,
  arguments: "",
  agent: VELA_BUILDER_AGENT
}
```

The endpoint is optional for UI convenience; OpenCode shell users can invoke `/build-plan` directly.

- [ ] **Step 5: Execution upgrades permissions only through the command path**

When the build-plan command is accepted, update session permissions to:

```ts
buildStagePermissionRules("execution", { worktreePath: binding.worktree.path, taskId: task.id })
```

Then set task stage to `executing`.

Do not construct or send `buildVelaExecutionPrompt`.

- [ ] **Step 6: Remove old planning artifact sync**

Delete code paths in `apps/api/src/index.ts` that parse `plan.md` into:

- `context_manifest`
- `delivery_plan`
- `opencode_execution`

Replace snapshot plan projection with a minimal `VelaPlanSummary`:

```ts
{
  taskId,
  path: `.vela/tasks/${taskId}/plan.md`,
  ready: planText.includes(VELA_PLAN_READY_MARKER),
  blockers: extractPlanBlockers(planText),
  verifyCommands: extractPlanVerifyCommands(planText)
}
```

Use this projection only for UI display and command preflight, not as an execution contract.

- [ ] **Step 7: Write API workflow tests**

Create `apps/api/tests/opencode-workflow.test.ts` with tests for:

```ts
it("starts planning with the Vela planner agent and task-scoped plan write permission", async () => {});
it("does not expose the removed plan revision endpoint", async () => {});
it("dispatches build-plan as an OpenCode command instead of an execution prompt", async () => {});
it("moves OpenCode questions into waiting_question and back to planning after answer", async () => {});
```

Use existing API test fakes for runtime adapter/storage. Assert concrete agent/command names from `@vela/opencode-runner`.

- [ ] **Step 8: Run API tests**

```bash
pnpm --filter @vela/api test
```

Expected: API tests pass without old artifact packages.

- [ ] **Step 9: Commit API workflow reset**

```bash
git add apps/api packages/opencode-runner
git commit -m "refactor: route api through opencode command workflow"
```

## Task 6: Delete Old Packages And Workspace References

**Files:**
- Delete: `packages/artifacts/`
- Delete: `packages/dsl/`
- Delete: `packages/skills/`
- Delete: `packages/orchestrator/`
- Delete: `packages/demo-runner/`
- Delete: `packages/model-adapter/`
- Modify: `package.json`
- Modify: `pnpm-workspace.yaml` if it lists packages explicitly
- Modify: package manifests that reference deleted packages
- Modify: `apps/api/package.json`

- [ ] **Step 1: Remove package directories**

Run:

```bash
git rm -r packages/artifacts
git rm -r packages/dsl
git rm -r packages/skills
git rm -r packages/orchestrator
git rm -r packages/demo-runner
git rm -r packages/model-adapter
```

- [ ] **Step 2: Remove dependencies from `apps/api/package.json`**

Delete:

```json
"@vela/artifacts": "workspace:*",
"@vela/dsl": "workspace:*",
"@vela/model-adapter": "workspace:*",
"@vela/orchestrator": "workspace:*",
"@vela/skills": "workspace:*"
```

Keep:

```json
"@vela/core": "workspace:*",
"@vela/opencode-runner": "workspace:*",
"@vela/pr": "workspace:*",
"@vela/repo-runner": "workspace:*",
"@vela/storage": "workspace:*",
"@vela/verifier": "workspace:*"
```

- [ ] **Step 3: Remove deleted packages from API test script**

In `apps/api/package.json`, replace the current test script prebuild chain with:

```json
"test": "pnpm --filter @vela/core build && pnpm --filter @vela/opencode-runner build && pnpm --filter @vela/pr build && pnpm --filter @vela/storage build && pnpm --filter @vela/verifier build && vitest run --passWithNoTests --exclude '**/.vela/**'"
```

- [ ] **Step 4: Search for deleted package imports**

Run:

```bash
rg -n "@vela/(artifacts|dsl|model-adapter|orchestrator|skills)|RequirementDsl|ContextManifest|DeliveryPlan|ExecutionContract|buildVelaExecutionContract|validateRequirementDsl|validateVelaPlanQuality|buildVelaPlanningArtifactsFromWorktree" apps packages scripts
```

Expected: no matches. If matches remain, remove the caller rather than keeping compatibility adapters.

- [ ] **Step 5: Install/update lockfile**

Run:

```bash
pnpm install --lockfile-only
```

Expected: lockfile no longer references deleted workspace packages.

- [ ] **Step 6: Commit package deletion**

```bash
git add package.json pnpm-lock.yaml pnpm-workspace.yaml apps/api/package.json packages
git commit -m "refactor: delete old artifact orchestrator packages"
```

## Task 7: Reset Storage To Current Workflow

**Files:**
- Modify: `packages/storage/src/db/schema.ts`
- Modify: `packages/storage/src/db/migrations.ts`
- Modify: `packages/storage/src/index.ts`
- Modify: `packages/storage/tests/sqlite-storage.test.ts`

- [ ] **Step 1: Remove artifact-centric storage tables**

Delete schema and storage APIs for old generic artifacts if they only exist to support:

- `requirement`
- `dsl`
- `skill_match`
- `context_manifest`
- `delivery_plan`
- `opencode_execution`

Keep or create tables for:

- tasks;
- task events;
- runtime bindings;
- permission/question records;
- verifier runs;
- PR artifacts.

- [ ] **Step 2: Add plan metadata storage only if file projection needs cache**

If snapshot performance needs a cache, use:

```ts
export type StoredPlanState = {
  taskId: string;
  path: string;
  ready: boolean;
  updatedAt: string;
};
```

Do not store parsed execution contracts.

- [ ] **Step 3: Reset migrations without compatibility**

Because this reset has no compatibility requirement, replace old migrations with a clean current schema migration. Do not write data migration code for old artifact rows.

- [ ] **Step 4: Update storage tests**

Replace artifact versioning tests with:

```ts
it("persists task stage changes for planning and execution", () => {});
it("persists OpenCode question records by task and session", () => {});
it("persists verifier results independent of agent summary", () => {});
it("persists PR artifact after verification", () => {});
```

- [ ] **Step 5: Run storage tests**

```bash
pnpm --filter @vela/storage test
```

Expected: storage tests pass against the reset schema.

- [ ] **Step 6: Commit storage reset**

```bash
git add packages/storage
git commit -m "refactor: reset storage to opencode workflow"
```

## Task 8: Strip Broken Plan Decision UI

**Files:**
- Delete: `apps/opencode-shell/src/vela/vela-plan-decision-dock.tsx`
- Delete or simplify: `apps/opencode-shell/src/vela/vela-gate-rail.tsx`
- Delete or simplify: `apps/opencode-shell/src/vela/vela-artifact-panel.tsx`
- Modify: `apps/opencode-shell/src/vela/vela-api.ts`
- Modify: `apps/opencode-shell/src/vela/vela-api.test.ts`
- Modify imports in `apps/opencode-shell/src/pages/session.tsx` and related session components

- [ ] **Step 1: Remove plan decision dock**

Run:

```bash
git rm apps/opencode-shell/src/vela/vela-plan-decision-dock.tsx
```

Remove all imports and JSX references to `VelaPlanDecisionDock`.

- [ ] **Step 2: Remove revise/execute action derivation from shell API**

In `apps/opencode-shell/src/vela/vela-api.ts`, delete fields and helpers for:

- `canExecutePlan`
- `canRefinePlan`
- `canRevisePlan`
- plan blocked reason derived from historical `workspace_plan_quality_failed` events

Expose only:

```ts
type VelaPlanView = {
  path: string;
  ready: boolean;
  blockers: string[];
  verifyCommands: string[];
};
```

- [ ] **Step 3: Add a command shortcut only after backend command exists**

If a UI shortcut remains, implement it as:

```ts
await client.session.command({
  sessionID,
  command: VELA_PLAN_TO_BUILD_COMMAND,
  arguments: "",
  agent: VELA_BUILDER_AGENT
});
```

Do not call a Vela `/plan/revise` endpoint.

- [ ] **Step 4: Update shell tests**

In `apps/opencode-shell/src/vela/vela-api.test.ts`, replace old plan-decision tests with:

```ts
it("projects only the current plan summary", () => {});
it("does not derive execution availability from stale failure events", () => {});
it("uses the OpenCode command shortcut for plan-to-build", () => {});
```

- [ ] **Step 5: Run shell tests**

```bash
pnpm --filter @vela/opencode-shell test
pnpm --filter @vela/opencode-shell typecheck
```

Expected: shell tests and typecheck pass.

- [ ] **Step 6: Commit shell cleanup**

```bash
git add apps/opencode-shell
git commit -m "refactor: remove stale plan decision ui"
```

## Task 9: Add Live Workflow Smoke

**Files:**
- Create: `apps/api/scripts/live-agent-command-smoke.mjs`
- Modify: `apps/api/package.json`
- Modify: `package.json`
- Modify: `docs/operations/vela-live-observe.md`

- [ ] **Step 1: Add script entry**

In `apps/api/package.json` add:

```json
"smoke:agent-command-live": "node scripts/live-agent-command-smoke.mjs"
```

In root `package.json` add:

```json
"smoke:agent-command-live": "pnpm --filter @vela/api smoke:agent-command-live"
```

- [ ] **Step 2: Implement smoke script**

Create `apps/api/scripts/live-agent-command-smoke.mjs` that:

1. creates a task with an intentionally ambiguous requirement;
2. verifies the bound session uses `VELA_PLANNER_AGENT`;
3. polls until an OpenCode question appears or a plan file exists;
4. verifies planner cannot edit a product file by attempting a controlled denied write through a test prompt;
5. writes a minimal ready plan only if the live model does not produce one within timeout;
6. invokes `/build-plan` through `session.command`;
7. verifies execution permissions are active and the task reaches `executing` or a verifier terminal state.

The script must print:

```txt
taskId:
sessionId:
planPath:
plannerAgent:
command:
finalStage:
```

- [ ] **Step 3: Update live observe runbook**

In `docs/operations/vela-live-observe.md`, replace old plan-revision references with:

```bash
pnpm run smoke:agent-command-live
```

The runbook should explain that failures in this smoke are product failures, not flaky UI-only checks.

- [ ] **Step 4: Run unit gates before live smoke**

```bash
pnpm test
pnpm typecheck
```

Expected: all workspace unit tests and typecheck pass.

- [ ] **Step 5: Run live smoke when OpenCode credentials are configured**

```bash
pnpm run smoke:agent-command-live
```

Expected: the script prints task/session/plan/command/finalStage and exits 0.

- [ ] **Step 6: Commit smoke**

```bash
git add apps/api package.json docs/operations/vela-live-observe.md
git commit -m "test: add opencode agent command smoke"
```

## Task 10: Final Repo-Wide Cleanup

**Files:**
- Root `package.json`
- `pnpm-lock.yaml`
- Any remaining imports found by search
- Documentation kept after Task 1

- [ ] **Step 1: Search for old abstractions**

Run:

```bash
rg -n "context_manifest|delivery_plan|RequirementDsl|ContextManifest|DeliveryPlan|ExecutionContract|skill_match|dsl_ready|context_ready|needs_plan_revision|plan/revise|VelaPlanDecisionDock|notepad.md|questions.md|evidence.md|PlanAttempt|GateResult" .
```

Expected: no matches outside this plan, git history, or deleted-file diff output. Remove any live code/doc matches.

- [ ] **Step 2: Run complete verification**

```bash
pnpm test
pnpm typecheck
pnpm build
```

Expected: all pass.

- [ ] **Step 3: Inspect final diff**

```bash
git diff --stat HEAD
git status --short
```

Expected: only intentional reset changes remain.

- [ ] **Step 4: Commit final cleanup**

```bash
git add .
git commit -m "chore: finish opencode orchestration reset"
```

- [ ] **Step 5: Push**

```bash
git pull --rebase
git push origin main
git status --short --branch
```

Expected: `main...origin/main` and clean worktree.

## Self-Review

- The plan implements the approved design by making OpenCode agents, commands,
  permissions, questions, and plugins the workflow boundary.
- The plan deletes old Vela abstractions instead of wrapping compatibility
  adapters around them.
- The plan removes stale documentation from the repository instead of archiving
  it.
- The plan keeps frontend work thin until the backend flow is proven by tests
  and a live smoke.
- The plan has one intentional temporary naming compromise:
  `vela-plan`, `vela-build`, and `build-plan` are isolated constants so product
  naming can change safely after the reset.
