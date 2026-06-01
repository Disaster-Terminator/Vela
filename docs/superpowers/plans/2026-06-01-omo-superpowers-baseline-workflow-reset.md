# OMO Superpowers Baseline Workflow Reset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Vela's hard-coded DSL/skill/schema execution path with an OMO-style single-session workflow and Superpowers-style methodology, testing, and verification gates.

**Architecture:** DSL and skill matching become advisory task understanding, not business implementation authority. The accepted `plan.md`, grounded in repository exploration, becomes the execution boundary; Vela enforces safety, plan quality, demand-level tests, verifier evidence, and PR handoff. OpenCode remains the single primary session runtime; Vela does not add a second planner or executor chat.

**Tech Stack:** TypeScript, Fastify, Vitest, Playwright, OpenCode prompt packets, `@vela/core`, `@vela/orchestrator`, `@vela/skills`, `@vela/opencode-runner`, `@vela/api`, `@vela/opencode-shell`.

---

## Baseline Sources

- `docs/operations/omo-superpowers-gap-analysis.md`
- `docs/operations/omo-superpowers-single-agent-research.md`
- `docs/superpowers/plans/2026-05-30-vela-single-agent-workflow.md`
- `docs/architecture/vela-artifact-workflow-contract.md`
- Real regression trace: `vela_trace=a862ab44-1436-4c2a-b47b-a418b3c8b352:ses_17f6857f9ffe242MArCu44u1Dt`

The trace proves the current architecture is wrong:

- `buildRequirementDsl()` classifies `updatedAt` as `frontend.display_existing_api_field`.
- `matchSkill()` maps that to `frontend-display-existing-api-field`.
- `buildVelaExecutionContract()` turns the skill into `allowedFileGlobs:["frontend/src/**"]` and `forbiddenFileGlobs:["backend/**"]`.
- `buildVelaExecutionPrompt()` tells the agent to stop if the plan conflicts with DSL or skill policy.
- The agent therefore only edits frontend files and can truthfully claim "根据 DSL 约束，不需要修改后端".

The reset must prevent that entire path, not patch the `updatedAt` regex.

## File Responsibility Map

### Core Types

- `packages/core/src/index.ts`
  - Demote execution `skillPolicy` into a safety-oriented `executionPolicy`.
  - Keep backward-compatible public fields only where tests still require them, but stop modeling skill as business file authority.

### Skill / Methodology

- `packages/skills/src/index.ts`
  - Convert skill definitions from business change-policy packages into methodology/capability guides.
  - Stop exporting `changePolicy` as an execution authority.
- `packages/skills/registry/*/contract.json`
  - Remove business file allow/deny authority from registry contracts.
  - Keep methodology prompts, context search hints, and risk checklists.
- `packages/skills/tests/matcher.test.ts`
  - Assert skill matches are advisory and do not produce backend/frontend hard locks.

### Orchestrator

- `packages/orchestrator/src/execution-contract.ts`
  - Build execution scope from accepted plan files plus global safety deny rules.
  - Keep skill id/hash only as methodology provenance.
- `packages/orchestrator/src/plan-quality.ts`
  - Validate plan against raw requirement, selected context, behavior-test evidence, and ambiguity.
  - Fail plans that ignore a user-stated backend/API/data guarantee without backend evidence or an explicit, code-backed exemption.
- `packages/orchestrator/src/delivery-evidence.ts`
  - New file. Validate completion evidence after execution: changed files, tests, verifier commands, and explicit exemptions.
- `packages/orchestrator/tests/reducer.test.ts`
  - Update execution-contract tests.
- `packages/orchestrator/tests/plan-quality.test.ts`
  - New focused tests for plan gate behavior.
- `packages/orchestrator/tests/delivery-evidence.test.ts`
  - New focused tests for completion gate behavior.

### OpenCode Prompt Packets

- `packages/opencode-runner/src/prompt-packet.ts`
  - Planning prompt keeps methodology and artifact rules.
  - Execution prompt stops exposing raw DSL/contract JSON.
  - Execution prompt instructs the agent to run local tests and record evidence; Vela still re-runs verifier independently.
- `packages/opencode-runner/tests/opencode-runner.test.ts`
  - Assert no raw execution contract / DSL leak.
  - Assert prompt describes accepted plan, safety policy, test evidence, and plan-revision behavior.

### API

- `apps/api/src/index.ts`
  - Pass raw requirement and accepted plan into plan-quality validation.
  - Pass accepted plan payload into execution-contract construction.
  - Apply delivery-evidence validation before moving to `pr_ready`.
- `apps/api/tests/api.test.ts`
  - Add the `a862...` regression as an API-level workflow test.
  - Update existing assertions that expect frontend-only skill policy.
- `apps/api/tests/server.test.ts`
  - Update prompt-dispatch assertions for the new methodology prompt boundary.

### OpenCode Shell

- `apps/opencode-shell/src/vela/vela-metadata.ts`
  - Show one opaque trace label, copy the full `vela_trace=task:session`.
- `apps/opencode-shell/src/vela/vela-metadata.test.ts`
  - Assert label does not separately expose task id and session id.
- `apps/opencode-shell/e2e/visual.spec.ts`
  - Assert one metadata badge and no visible `task ... · ses ...` pair.

## Task 1: Lock the Real Regression Before Refactoring

**Files:**
- Modify: `apps/api/tests/api.test.ts`
- Modify: `packages/orchestrator/tests/reducer.test.ts`
- Modify: `apps/opencode-shell/src/vela/vela-metadata.test.ts`

- [ ] **Step 1: Add an API regression test for the `updatedAt` workflow hard lock**

Add this test near the existing DSL routing tests in `apps/api/tests/api.test.ts`:

```ts
it("does not turn an updatedAt backend guarantee into a frontend-only execution policy", async () => {
  const app = buildApiApp({
    databasePath: ":memory:",
    clarificationGate: true,
    bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
  });

  const created = await app.inject({
    method: "POST",
    url: "/api/tasks",
    payload: {
      requirement: "利用 updatedAt 在文章详情页展示最后编辑于 X 小时前，同时后端保证 update 会刷新该字段，并补充测试。"
    }
  });
  const taskId = created.json().task.id;
  await waitForTaskStage(app, taskId, "waiting_user");
  const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
  const skillMatch = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "skill_match")?.payload;
  const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
  const execution = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
  const executionContract = execution
    .json()
    .artifacts.find((artifact: { kind: string }) => artifact.kind === "opencode_execution")?.payload;

  expect(accepted.statusCode).toBe(202);
  expect(skillMatch?.skillId).not.toBe("frontend-display-existing-api-field");
  expect(JSON.stringify(executionContract)).not.toContain("\"backend/**\"");
  expect(JSON.stringify(executionContract)).not.toContain("\"frontend/src/**\"");
  await app.close();
});
```

- [ ] **Step 2: Add an execution-contract unit regression**

In `packages/orchestrator/tests/reducer.test.ts`, add:

```ts
it("builds execution policy from the accepted plan instead of the matched skill", () => {
  const contract = buildVelaExecutionContract({
    taskId: "task-updated-at",
    binding: runtimeBinding,
    artifacts: {
      requirement: { id: "artifact-requirement", kind: "requirement", version: 1, status: "current" },
      dsl: { id: "artifact-dsl", kind: "dsl", version: 1, status: "current" },
      contextManifest: { id: "artifact-context", kind: "context_manifest", version: 1, status: "current" },
      plan: { id: "artifact-plan", kind: "delivery_plan", version: 1, status: "current" }
    },
    dsl: {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_existing_api_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", componentHint: "Article" }],
      fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["展示最后编辑时间"],
      verify: { commands: [{ command: "npm run test", required: true }] }
    },
    deliveryPlan: {
      schemaVersion: "vela.plan.v1",
      goal: "展示最后编辑时间并验证后端更新会刷新 updatedAt",
      files: ["frontend/src/routes/Article/Article.jsx", "backend/controllers/articles.js", "backend/tests/articles.test.js"],
      steps: ["检查后端 update 路径", "添加后端行为测试", "展示 updatedAt"],
      outOfScope: [],
      verifyCommands: [{ command: "npm run test", required: true }],
      risks: []
    }
  });

  expect(contract.executionPolicy.allowedFileGlobs).toEqual(
    expect.arrayContaining([
      "frontend/src/routes/Article/Article.jsx",
      "backend/controllers/articles.js",
      "backend/tests/articles.test.js"
    ])
  );
  expect(contract.executionPolicy.forbiddenFileGlobs).not.toContain("backend/**");
  expect(contract.skillContract.id).toBe("frontend-display-existing-api-field");
});
```

- [ ] **Step 3: Add metadata label regression**

In `apps/opencode-shell/src/vela/vela-metadata.test.ts`, replace the visible split-label expectation with:

```ts
it("formats one opaque trace label while copying the full trace", () => {
  const anchor = buildVelaTraceAnchor({
    taskId: "a862ab44-1436-4c2a-b47b-a418b3c8b352",
    sessionId: "ses_17f6857f9ffe242MArCu44u1Dt"
  });

  expect(formatVelaTraceLabel(anchor)).toBe("trace a862ab44");
  expect(formatVelaTraceClipboard(anchor)).toBe(
    "vela_trace=a862ab44-1436-4c2a-b47b-a418b3c8b352:ses_17f6857f9ffe242MArCu44u1Dt"
  );
});
```

- [ ] **Step 4: Run tests and confirm they fail**

Run:

```bash
pnpm --filter @vela/api test -- api.test.ts
pnpm --filter @vela/orchestrator test -- reducer.test.ts
pnpm --filter @vela/opencode-shell test
```

Expected:

- API regression fails because current skill match is `frontend-display-existing-api-field`.
- Orchestrator test fails because `buildVelaExecutionContract` has no `deliveryPlan` input and emits `skillPolicy`.
- Metadata test fails because the current label is `task a862ab44 · ses 17f6857f`.

- [ ] **Step 5: Commit failing tests**

```bash
git add apps/api/tests/api.test.ts packages/orchestrator/tests/reducer.test.ts apps/opencode-shell/src/vela/vela-metadata.test.ts
git commit -m "test: lock OMO baseline workflow regressions"
```

## Task 2: Demote Skill Packages to Methodology Guides

**Files:**
- Modify: `packages/skills/src/index.ts`
- Modify: `packages/skills/registry/frontend-display-existing-api-field/contract.json`
- Modify: `packages/skills/registry/frontend-display-derived-field/contract.json`
- Modify: `packages/skills/registry/frontend-highlight-list-items/contract.json`
- Modify: `packages/skills/registry/frontend-add-tab/contract.json`
- Modify: `packages/skills/registry/article-persisted-field/contract.json`
- Modify: `packages/skills/registry/backend-comment-reactions/contract.json`
- Modify: `packages/skills/tests/matcher.test.ts`

- [ ] **Step 1: Replace `changePolicy` with advisory `methodology` in the schema**

In `packages/skills/src/index.ts`, change the skill schema section from:

```ts
  changePolicy: z.object({
    allowedFileGlobs: z.array(z.string()).min(1),
    forbiddenFileGlobs: z.array(z.string()),
    maxFilesChanged: z.number().int().positive(),
    requireHumanApprovalWhen: z.array(z.string()).optional()
  }),
```

to:

```ts
  methodology: z.object({
    kind: z.enum(["general", "frontend", "backend", "fullstack", "test"]),
    rules: z.array(z.string().min(1)).min(1),
    evidenceChecklist: z.array(z.string().min(1)).min(1),
    riskChecklist: z.array(z.string().min(1)).default([])
  }),
```

- [ ] **Step 2: Update the fallback frontend existing-field skill**

In `packages/skills/src/index.ts`, replace the `changePolicy` block for `frontend-display-existing-api-field` with:

```ts
    methodology: {
      kind: "frontend",
      rules: [
        "Treat this match as an initial hypothesis; inspect the actual API and backend update path before deciding scope.",
        "If the user asks for a backend/API/data guarantee, include backend context evidence or ask a blocking clarification.",
        "Do not infer that backend files are forbidden from this methodology."
      ],
      evidenceChecklist: [
        "Article detail component flow inspected",
        "API response field flow inspected",
        "Behavior-level test or explicit test-infrastructure exemption recorded"
      ],
      riskChecklist: ["Existing API field may not be refreshed by the backend path the user cares about"]
    },
```

- [ ] **Step 3: Update all other fallback skill objects**

For each fallback skill object in `packages/skills/src/index.ts`, replace `changePolicy` with a methodology block using the same pattern:

```ts
    methodology: {
      kind: "fullstack",
      rules: [
        "Treat this match as a workflow guide, not a file permission policy.",
        "Inspect repository code before deciding which layers need changes.",
        "Put every implementation file and behavior-test file in the accepted plan before execution."
      ],
      evidenceChecklist: [
        "Relevant route/controller/component files inspected",
        "Demand-level behavior test planned",
        "Verifier command planned"
      ],
      riskChecklist: ["Early DSL classification may understate the implementation scope"]
    },
```

Use `kind: "frontend"` for purely visual or display-oriented guides and `kind: "fullstack"` for persisted fields and comment reactions.

- [ ] **Step 4: Update registry JSON contracts**

For each `packages/skills/registry/*/contract.json`, remove the `changePolicy` object and add:

```json
"methodology": {
  "kind": "fullstack",
  "rules": [
    "Treat this skill as a methodology guide, not a business file permission policy.",
    "Inspect repository code before deciding implementation scope.",
    "Put implementation files and behavior-test files in the accepted plan before execution."
  ],
  "evidenceChecklist": [
    "Relevant code paths inspected",
    "Demand-level behavior test planned or an explicit test-infrastructure exemption recorded",
    "Verifier command selected"
  ],
  "riskChecklist": [
    "A keyword match may not capture the user's actual implementation boundary"
  ]
}
```

Set `"kind": "frontend"` only for the frontend guide packages.

- [ ] **Step 5: Update matcher tests**

In `packages/skills/tests/matcher.test.ts`, replace assertions on `changePolicy` with:

```ts
expect(match?.skill.methodology.rules.join("\n")).toContain("methodology guide");
expect(JSON.stringify(match?.skill)).not.toContain("allowedFileGlobs");
expect(JSON.stringify(match?.skill)).not.toContain("forbiddenFileGlobs");
```

- [ ] **Step 6: Run package tests**

Run:

```bash
pnpm --filter @vela/skills test
pnpm --filter @vela/skills build
```

Expected: skills tests and build pass.

- [ ] **Step 7: Commit**

```bash
git add packages/skills/src/index.ts packages/skills/registry packages/skills/tests/matcher.test.ts
git commit -m "refactor: demote skills to methodology guides"
```

## Task 3: Build Execution Policy from the Accepted Plan

**Files:**
- Modify: `packages/core/src/index.ts`
- Modify: `packages/orchestrator/src/execution-contract.ts`
- Modify: `packages/orchestrator/tests/reducer.test.ts`
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`

- [ ] **Step 1: Add `ExecutionPolicySchema` and keep a transitional alias**

In `packages/core/src/index.ts`, add before `ExecutionContractSchema`:

```ts
export const ExecutionPolicySchema = z.object({
  allowedFileGlobs: z.array(z.string()),
  forbiddenFileGlobs: z.array(z.string()),
  maxFilesChanged: z.number().int().positive(),
  requireHumanApprovalWhen: z.array(z.string()).optional(),
  source: z.enum(["accepted_plan"])
});

export type ExecutionPolicy = z.infer<typeof ExecutionPolicySchema>;
```

Then replace the inline `skillPolicy` schema with:

```ts
  executionPolicy: ExecutionPolicySchema,
  skillPolicy: ExecutionPolicySchema.optional(),
```

- [ ] **Step 2: Change execution-contract input**

In `packages/orchestrator/src/execution-contract.ts`, import `DeliveryPlan` and update the input type:

```ts
import type { ArtifactRecord, DeliveryPlan, ExecutionContract, RequirementDsl, TaskRuntimeBinding } from "@vela/core";

export type BuildVelaExecutionContractInput = {
  taskId: string;
  binding: TaskRuntimeBinding;
  artifacts: {
    requirement: ArtifactRecord;
    dsl: ArtifactRecord;
    contextManifest: ArtifactRecord;
    plan: ArtifactRecord;
  };
  dsl?: RequirementDsl;
  deliveryPlan: DeliveryPlan;
};
```

- [ ] **Step 3: Add plan-derived policy helper**

In `packages/orchestrator/src/execution-contract.ts`, add:

```ts
function executionPolicyFromPlan(plan: DeliveryPlan): ExecutionContract["executionPolicy"] {
  const allowedFileGlobs = uniqueStrings(plan.files.map((file) => file.trim()).filter(Boolean));
  return {
    allowedFileGlobs,
    forbiddenFileGlobs: [
      ".git/**",
      "node_modules/**",
      "**/node_modules/**",
      "package-lock.json",
      "**/package-lock.json",
      "pnpm-lock.yaml",
      "**/pnpm-lock.yaml"
    ],
    maxFilesChanged: Math.max(allowedFileGlobs.length + 3, 8),
    requireHumanApprovalWhen: ["file outside accepted plan", "package manifest touched", "lockfile touched"],
    source: "accepted_plan"
  };
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}
```

- [ ] **Step 4: Emit `executionPolicy` and stop deriving file policy from skill**

In `buildVelaExecutionContract()`, delete the `skillPolicy` ternary and use:

```ts
  const executionPolicy = executionPolicyFromPlan(input.deliveryPlan);
```

In the returned object, replace:

```ts
    skillPolicy,
```

with:

```ts
    executionPolicy,
    skillPolicy: executionPolicy,
```

Keep `skillPolicy` only as a transitional compatibility field until all downstream code has moved.

- [ ] **Step 5: Update API contract construction**

In `apps/api/src/index.ts`, find every `buildVelaExecutionContract({ ... })` call and pass:

```ts
deliveryPlan
```

where `deliveryPlan` is the current `latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan")`. If no delivery plan exists, return the current precondition failure instead of building an execution contract.

- [ ] **Step 6: Update audit builder input**

In `apps/api/src/index.ts`, change:

```ts
      skillPolicy: executionContract.skillPolicy
```

to:

```ts
      skillPolicy: executionContract.executionPolicy
```

This keeps `buildAuditedChangeArtifactFromDiff()` unchanged while changing the authority source.

- [ ] **Step 7: Update tests**

In `packages/orchestrator/tests/reducer.test.ts` and `apps/api/tests/api.test.ts`, replace assertions like:

```ts
expect(executionArtifact.payload.skillPolicy).toMatchObject({
  allowedFileGlobs: ["frontend/src/**"],
  forbiddenFileGlobs: ["backend/**", "migrations/**", "package.json", "package-lock.json"],
  maxFilesChanged: 4
});
```

with:

```ts
expect(executionArtifact.payload.executionPolicy).toMatchObject({
  source: "accepted_plan",
  allowedFileGlobs: expect.arrayContaining(["frontend/src/routes/Article/Article.jsx"]),
  forbiddenFileGlobs: expect.arrayContaining([".git/**", "node_modules/**", "**/pnpm-lock.yaml"])
});
expect(executionArtifact.payload.executionPolicy.forbiddenFileGlobs).not.toContain("backend/**");
```

- [ ] **Step 8: Run tests**

Run:

```bash
pnpm --filter @vela/core test
pnpm --filter @vela/orchestrator test -- reducer.test.ts
pnpm --filter @vela/api test -- api.test.ts
```

Expected: tests pass, including the failing regressions from Task 1.

- [ ] **Step 9: Commit**

```bash
git add packages/core/src/index.ts packages/orchestrator/src/execution-contract.ts packages/orchestrator/tests/reducer.test.ts apps/api/src/index.ts apps/api/tests/api.test.ts
git commit -m "refactor: derive execution policy from accepted plan"
```

## Task 4: Demote DSL from Execution Authority to Advisory Understanding

**Files:**
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`
- Modify: `packages/opencode-runner/src/prompt-packet.ts`
- Modify: `packages/opencode-runner/tests/opencode-runner.test.ts`

- [ ] **Step 1: Stop treating `backendChange=false` as a hard fact in tests**

In `apps/api/tests/api.test.ts`, replace the `updatedAt` DSL test expectation:

```ts
expect(dsl).toMatchObject({
  intent: "frontend.display_existing_api_field",
  entity: "Article",
  layers: ["frontend"],
  fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
  constraints: { backendChange: false, persistence: false, fakeDataAllowed: false }
});
```

with:

```ts
expect(dsl).toMatchObject({
  entity: "Article",
  fields: [{ name: "updatedAt", source: expect.stringContaining("updatedAt") }]
});
expect(dsl.constraints.backendChange).toBe(false);
expect(JSON.stringify(artifacts.json())).not.toContain("\"backend/**\"");
```

This records that DSL may still hold an initial guess, but it cannot produce a backend ban.

- [ ] **Step 2: Make raw requirement available to plan quality**

In `apps/api/src/index.ts`, update the `validateVelaPlanQuality()` call in workspace plan sync from:

```ts
  const planQuality = validateVelaPlanQuality({
    plan: deliveryPlan,
    dsl,
    contextManifest
  });
```

to:

```ts
  const planQuality = validateVelaPlanQuality({
    plan: deliveryPlan,
    dsl,
    contextManifest,
    rawRequirement
  });
```

- [ ] **Step 3: Rewrite execution prompt conflict rule**

In `packages/opencode-runner/src/prompt-packet.ts`, replace:

```ts
"If the delivery plan conflicts with the DSL, skill policy, or context manifest, stop and report the conflict in Chinese. Do not implement through the conflict.",
"You must satisfy every acceptance criterion in the DSL and delivery plan before stopping.",
"Do not run the final verifier commands yourself. Vela will run the verifier after you stop; use the plan's verify commands as acceptance context, not as shell commands to execute.",
```

with:

```ts
"The accepted delivery plan is the implementation boundary. If repository evidence shows the plan is wrong or missing files, stop and explain the required plan revision in Chinese instead of silently narrowing scope.",
"Task understanding and matched methodology are advisory context. Do not treat them as business file allow/deny rules.",
"You must satisfy every acceptance criterion in the raw requirement and accepted delivery plan before stopping.",
"Run the relevant local tests or verifier commands when the repository supports them, record the results in the session, and then stop. Vela will independently re-run verifier commands after you stop.",
```

- [ ] **Step 4: Remove raw JSON prompt leakage**

In the execution prompt text array, replace:

```ts
`Execution contract: ${JSON.stringify(input.executionContract)}`,
`Context manifest: ${JSON.stringify(input.contextManifest ?? null)}`,
`Delivery plan: ${JSON.stringify(input.deliveryPlan ?? null)}`,
`DSL: ${JSON.stringify(input.dsl)}`,
```

with:

```ts
`Accepted plan goal: ${input.deliveryPlan?.goal ?? "missing"}`,
`Accepted plan files: ${(input.deliveryPlan?.files ?? []).join(", ")}`,
`Accepted plan verification: ${(input.deliveryPlan?.verifyCommands ?? []).map(commandText).join(", ")}`,
`Methodology hint: ${input.executionContract.skillContract.id}`,
```

Add this helper below `buildVelaExecutionPrompt()`:

```ts
function commandText(command: DeliveryPlan["verifyCommands"][number]): string {
  return typeof command === "string" ? command : command.command;
}
```

- [ ] **Step 5: Update prompt packet tests**

In `packages/opencode-runner/tests/opencode-runner.test.ts`, update the execution prompt test:

```ts
expect(prompt.parts[0]?.text).not.toContain("Execution contract:");
expect(prompt.parts[0]?.text).not.toContain("Context manifest:");
expect(prompt.parts[0]?.text).not.toContain("DSL:");
expect(prompt.parts[0]?.text).toContain("Accepted plan goal:");
expect(prompt.parts[0]?.text).toContain("Task understanding and matched methodology are advisory context");
expect(prompt.parts[0]?.text).toContain("Run the relevant local tests");
```

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm --filter @vela/opencode-runner test -- opencode-runner.test.ts
pnpm --filter @vela/api test -- api.test.ts
```

Expected: prompt packet tests pass and API tests no longer expect DSL to control backend permissions.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/index.ts apps/api/tests/api.test.ts packages/opencode-runner/src/prompt-packet.ts packages/opencode-runner/tests/opencode-runner.test.ts
git commit -m "refactor: demote DSL to advisory task understanding"
```

## Task 5: Strengthen Plan Quality Around Requirement Evidence

**Files:**
- Modify: `packages/orchestrator/src/plan-quality.ts`
- Create: `packages/orchestrator/tests/plan-quality.test.ts`
- Modify: `apps/api/src/index.ts`

- [ ] **Step 1: Extend the plan-quality input type**

In `packages/orchestrator/src/plan-quality.ts`, update:

```ts
export type ValidateVelaPlanQualityInput = {
  plan?: DeliveryPlan | null;
  dsl?: RequirementDsl | null;
  contextManifest?: ContextManifest | null;
};
```

to:

```ts
export type ValidateVelaPlanQualityInput = {
  plan?: DeliveryPlan | null;
  dsl?: RequirementDsl | null;
  contextManifest?: ContextManifest | null;
  rawRequirement?: string;
};
```

Add issue codes:

```ts
  | "missing_requirement_boundary_evidence"
  | "missing_test_file_in_plan";
```

- [ ] **Step 2: Add backend/API guarantee detection**

In `packages/orchestrator/src/plan-quality.ts`, add:

```ts
function mentionsBackendGuarantee(text: string): boolean {
  return /(后端|接口|API|数据库|db|server|backend|controller|model|sequelize|持久化|刷新|保存|更新)/i.test(text);
}

function hasBackendOrApiEvidence(plan: DeliveryPlan, contextManifest?: ContextManifest | null): boolean {
  const files = new Set([...(contextManifest?.files.map((file) => file.path) ?? []), ...plan.files]);
  return [...files].some((file) => /^(backend|server|api|controllers|models|routes|migrations|db)\//i.test(file));
}

function hasTestTargetInPlan(plan: DeliveryPlan): boolean {
  return plan.files.some((file) => /\b(test|spec)\.[A-Za-z0-9]+$/.test(file) || file.includes("/tests/") || file.includes("__tests__/"));
}
```

- [ ] **Step 3: Enforce boundary evidence and test file planning**

In `validateVelaPlanQuality()`, after context evidence validation, add:

```ts
  const rawRequirement = input.rawRequirement ?? "";
  if (mentionsBackendGuarantee(rawRequirement) && !hasBackendOrApiEvidence(plan, input.contextManifest)) {
    issues.push({
      code: "missing_requirement_boundary_evidence",
      message:
        "The user requested a backend/API/data guarantee, so the plan must include backend/API context evidence or an explicit code-backed exemption."
    });
  }

  if (touchesProductionCode(plan.files) && hasBehaviorTestContract(plan.verifyCommands.map(commandText)) && !hasTestTargetInPlan(plan)) {
    issues.push({
      code: "missing_test_file_in_plan",
      message:
        "Production behavior plans must name the behavior test file they will add or update, or record an explicit test-infrastructure exemption."
    });
  }
```

- [ ] **Step 4: Add plan-quality tests**

Create `packages/orchestrator/tests/plan-quality.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { validateVelaPlanQuality } from "../src/plan-quality.js";

const baseDsl = {
  schemaVersion: "vela.dsl.v1" as const,
  intent: "frontend.display_existing_api_field",
  entity: "Article",
  layers: ["frontend" as const],
  surfaces: [{ kind: "article_detail", componentHint: "Article" }],
  fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
  constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
  acceptanceCriteria: ["展示最后编辑时间"],
  verify: { commands: [{ command: "npm run test", required: true }] }
};

describe("validateVelaPlanQuality", () => {
  it("rejects a frontend-only plan when the user asks for a backend update guarantee", () => {
    const result = validateVelaPlanQuality({
      rawRequirement: "利用 updatedAt 展示最后编辑时间，同时后端保证 update 会刷新该字段，并补充测试。",
      dsl: baseDsl,
      contextManifest: {
        schemaVersion: "vela.context.v1",
        repo: "conduit",
        baseSha: "base",
        files: [
          {
            path: "frontend/src/routes/Article/Article.jsx",
            role: "article_detail",
            reason: "frontend only",
            sha: "sha",
            selectedBy: "test",
            confidence: 0.9
          }
        ],
        rejectedCandidates: [],
        missingEvidence: [],
        unknowns: []
      },
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["展示 updatedAt", "新增或更新行为测试覆盖展示"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      }
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "missing_requirement_boundary_evidence" })])
    );
  });

  it("passes when backend evidence and a behavior test file are in the plan", () => {
    const result = validateVelaPlanQuality({
      rawRequirement: "利用 updatedAt 展示最后编辑时间，同时后端保证 update 会刷新该字段，并补充测试。",
      dsl: baseDsl,
      contextManifest: {
        schemaVersion: "vela.context.v1",
        repo: "conduit",
        baseSha: "base",
        files: [
          {
            path: "frontend/src/routes/Article/Article.jsx",
            role: "article_detail",
            reason: "frontend display",
            sha: "sha",
            selectedBy: "test",
            confidence: 0.9
          },
          {
            path: "backend/controllers/articles.js",
            role: "article_update_controller",
            reason: "backend update guarantee evidence",
            sha: "sha",
            selectedBy: "test",
            confidence: 0.9
          },
          {
            path: "backend/tests/articles.test.js",
            role: "behavior_test",
            reason: "updatedAt update behavior",
            sha: "missing:test",
            selectedBy: "test",
            confidence: 0.8
          }
        ],
        rejectedCandidates: [],
        missingEvidence: [],
        unknowns: []
      },
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间并验证后端刷新 updatedAt",
        files: ["frontend/src/routes/Article/Article.jsx", "backend/controllers/articles.js", "backend/tests/articles.test.js"],
        steps: ["验证 update controller 的保存路径", "新增后端行为测试", "展示 updatedAt"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      }
    });

    expect(result.issues).toEqual([]);
    expect(result.status).toBe("passed");
  });
});
```

- [ ] **Step 5: Wire API validation**

In `apps/api/src/index.ts`, pass `rawRequirement` into every `validateVelaPlanQuality()` call.

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm --filter @vela/orchestrator test -- plan-quality.test.ts
pnpm --filter @vela/api test -- api.test.ts
```

Expected: plan-quality tests pass and API plan sync rejects frontend-only plans for backend/API guarantees.

- [ ] **Step 7: Commit**

```bash
git add packages/orchestrator/src/plan-quality.ts packages/orchestrator/tests/plan-quality.test.ts apps/api/src/index.ts
git commit -m "feat: require plan evidence for stated implementation boundaries"
```

## Task 6: Add Completion Evidence Gate Before `pr_ready`

**Files:**
- Create: `packages/orchestrator/src/delivery-evidence.ts`
- Modify: `packages/orchestrator/src/index.ts`
- Create: `packages/orchestrator/tests/delivery-evidence.test.ts`
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`

- [ ] **Step 1: Create delivery evidence validator**

Create `packages/orchestrator/src/delivery-evidence.ts`:

```ts
import type { ChangeArtifact, DeliveryPlan, VerifyReport } from "@vela/core";

export type DeliveryEvidenceIssueCode =
  | "missing_change_artifact"
  | "missing_verify_report"
  | "missing_behavior_test_change"
  | "required_verifier_failed";

export type DeliveryEvidenceIssue = {
  code: DeliveryEvidenceIssueCode;
  message: string;
};

export type ValidateDeliveryEvidenceInput = {
  plan?: DeliveryPlan | null;
  change?: ChangeArtifact | null;
  verify?: VerifyReport | null;
};

export function validateDeliveryEvidence(input: ValidateDeliveryEvidenceInput): { status: "passed" | "failed"; issues: DeliveryEvidenceIssue[] } {
  const issues: DeliveryEvidenceIssue[] = [];
  if (!input.change) {
    issues.push({ code: "missing_change_artifact", message: "Execution must produce a change artifact." });
  }
  if (!input.verify) {
    issues.push({ code: "missing_verify_report", message: "Execution must produce a verify report." });
  }
  if (input.verify?.commands.some((command) => command.required !== false && command.status !== "passed")) {
    issues.push({ code: "required_verifier_failed", message: "Every required verifier command must pass." });
  }
  if (input.plan && input.change && touchesProductionCode(input.change.filesChanged.map((file) => file.path)) && !hasTestChange(input.change)) {
    const text = [input.plan.goal, ...input.plan.steps, ...input.plan.risks].join("\n");
    if (!hasExplicitTestExemption(text)) {
      issues.push({
        code: "missing_behavior_test_change",
        message: "Production behavior changes must include a test file change or an explicit test-infrastructure exemption in the accepted plan."
      });
    }
  }
  return { status: issues.length === 0 ? "passed" : "failed", issues };
}

function touchesProductionCode(files: string[]): boolean {
  return files.some((file) => {
    return (
      !file.startsWith(".vela/") &&
      !/\b(test|spec)\.[A-Za-z0-9]+$/.test(file) &&
      !file.includes("/tests/") &&
      !file.includes("__tests__/")
    );
  });
}

function hasTestChange(change: ChangeArtifact): boolean {
  return change.filesChanged.some((file) => /\b(test|spec)\.[A-Za-z0-9]+$/.test(file.path) || file.path.includes("/tests/") || file.path.includes("__tests__/"));
}

function hasExplicitTestExemption(text: string): boolean {
  return /测试基础设施豁免[:：].*(?:检查|尝试|入口|package\.json|npm|pnpm|vitest|jest|playwright)/i.test(text);
}
```

- [ ] **Step 2: Export validator**

In `packages/orchestrator/src/index.ts`, add:

```ts
export * from "./delivery-evidence.js";
```

- [ ] **Step 3: Add validator tests**

Create `packages/orchestrator/tests/delivery-evidence.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { validateDeliveryEvidence } from "../src/delivery-evidence.js";

describe("validateDeliveryEvidence", () => {
  it("fails production changes without test changes or exemption", () => {
    const result = validateDeliveryEvidence({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["展示 updatedAt"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      change: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
        diffSummary: "changed Article",
        patch: "diff",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verify: {
        schemaVersion: "vela.verify.v1",
        commands: [{ command: "npm run test", cwd: "/repo", required: true, exitCode: 0, durationMs: 1, status: "passed" }],
        status: "passed"
      }
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "missing_behavior_test_change" })]));
  });

  it("passes production changes with test changes and verifier evidence", () => {
    const result = validateDeliveryEvidence({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间",
        files: ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"],
        steps: ["展示 updatedAt", "新增行为测试"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      change: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [
          { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
          { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
        ],
        diffSummary: "changed Article and test",
        patch: "diff",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verify: {
        schemaVersion: "vela.verify.v1",
        commands: [{ command: "npm run test", cwd: "/repo", required: true, exitCode: 0, durationMs: 1, status: "passed" }],
        status: "passed"
      }
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });
});
```

- [ ] **Step 4: Apply gate before `pr_ready`**

In `apps/api/src/index.ts`, import `validateDeliveryEvidence`.

In the execution completion path, after `changeRecord` and `verifyRecord` are saved and before the task moves to `pr_ready`, add:

```ts
  const deliveryEvidence = validateDeliveryEvidence({
    plan: latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan"),
    change: result.changeArtifact,
    verify: result.verifyReport
  });
  if (deliveryEvidence.status === "failed") {
    appendEvent(storage, task.id, "runtime_event", "failed", {
      subtype: "delivery_evidence_failed",
      issues: deliveryEvidence.issues
    });
    throw new Error(`delivery_evidence_failed: ${deliveryEvidence.issues.map((issue) => issue.code).join(",")}`);
  }
```

- [ ] **Step 5: Add API regression**

In `apps/api/tests/api.test.ts`, add a test that returns a production frontend diff without a test file and expects the task to fail with `delivery_evidence_failed`.

Use this runTask result:

```ts
return {
  logs: ["changed production only"],
  changeArtifact: {
    schemaVersion: "vela.change.v1",
    baseSha: binding.worktree.baseSha,
    headSha: "head",
    filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
    diffSummary: "changed Article only",
    patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+production only",
    forbiddenFilesTouched: [],
    riskFlags: [],
    auditStatus: "passed"
  },
  verifyReport: {
    schemaVersion: "vela.verify.v1",
    commands: [{ command: "npm run test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
    status: "passed"
  }
};
```

Assert:

```ts
await waitForTaskStage(app, taskId, "failed");
expect(JSON.stringify((await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` })).json())).toContain("delivery_evidence_failed");
```

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm --filter @vela/orchestrator test -- delivery-evidence.test.ts
pnpm --filter @vela/api test -- api.test.ts
```

Expected: completion without test evidence fails; completion with test changes passes.

- [ ] **Step 7: Commit**

```bash
git add packages/orchestrator/src/delivery-evidence.ts packages/orchestrator/src/index.ts packages/orchestrator/tests/delivery-evidence.test.ts apps/api/src/index.ts apps/api/tests/api.test.ts
git commit -m "feat: require delivery evidence before completion"
```

## Task 7: Clean the Visible Trace Metadata Contract

**Files:**
- Modify: `apps/opencode-shell/src/vela/vela-metadata.ts`
- Modify: `apps/opencode-shell/src/vela/vela-metadata.test.ts`
- Modify: `apps/opencode-shell/e2e/visual.spec.ts`

- [ ] **Step 1: Change the visible label**

In `apps/opencode-shell/src/vela/vela-metadata.ts`, replace:

```ts
export function formatVelaTraceLabel(anchor: VelaTraceAnchor | undefined): string {
  if (!anchor) return ""
  const task = shortId(anchor.taskId)
  const session = anchor.sessionId ? shortSessionId(anchor.sessionId) : undefined
  return session ? `task ${task} · ses ${session}` : `task ${task}`
}
```

with:

```ts
export function formatVelaTraceLabel(anchor: VelaTraceAnchor | undefined): string {
  if (!anchor) return ""
  return `trace ${shortId(anchor.taskId)}`
}
```

Remove `shortSessionId()` if no test or production code uses it.

- [ ] **Step 2: Update metadata tests**

In `apps/opencode-shell/src/vela/vela-metadata.test.ts`, assert:

```ts
expect(formatVelaTraceLabel(anchor)).toBe("trace 2dafb260");
expect(formatVelaTraceClipboard(anchor)).toBe(
  "vela_trace=2dafb260-8696-45e7-a08a-59f5468be268:ses_182a5f59effeiTeA09ii8jXa2o"
);
```

- [ ] **Step 3: Update visual e2e**

In `apps/opencode-shell/e2e/visual.spec.ts`, replace:

```ts
await expect(page.locator("[data-vela-task-metadata]")).toHaveText("task task-1")
```

with:

```ts
await expect(page.locator("[data-vela-task-metadata]")).toHaveText("trace task-1")
await expect(page.locator("[data-vela-task-metadata]")).not.toContainText("ses")
```

- [ ] **Step 4: Run tests**

Run:

```bash
pnpm --filter @vela/opencode-shell test
pnpm --filter @vela/opencode-shell e2e -- visual.spec.ts
```

Expected: one visible metadata badge, no separate task/session label, full trace still copies.

- [ ] **Step 5: Commit**

```bash
git add apps/opencode-shell/src/vela/vela-metadata.ts apps/opencode-shell/src/vela/vela-metadata.test.ts apps/opencode-shell/e2e/visual.spec.ts
git commit -m "fix: show one opaque Vela trace badge"
```

## Task 8: Run Integrated Workflow Verification

**Files:**
- Modify only if a test reveals a defect in files from Tasks 1-7.

- [ ] **Step 1: Run focused package gates**

```bash
pnpm --filter @vela/core test
pnpm --filter @vela/skills test
pnpm --filter @vela/orchestrator test
pnpm --filter @vela/opencode-runner test
pnpm --filter @vela/api test -- api.test.ts server.test.ts
pnpm --filter @vela/opencode-shell test
pnpm --filter @vela/opencode-shell typecheck
```

Expected: all commands pass.

- [ ] **Step 2: Run shell visual regression**

```bash
pnpm --filter @vela/opencode-shell e2e -- visual.spec.ts
```

Expected: all visual tests pass.

- [ ] **Step 3: Run live smoke only after restarting dev runtime**

Restart the dev runtime so `dist/server.js` contains the new code:

```bash
pnpm run dev:runtime -- --web
```

In another terminal, run:

```bash
pnpm --filter @vela/api run smoke:p0-live -- --api http://127.0.0.1:8787
```

Expected: live smoke creates a task, enters the OpenCode task session, creates a grounded plan, executes only after plan acceptance, and fails instead of claiming completion if no behavior-test evidence exists.

- [ ] **Step 4: Verify the `a862...` regression manually**

Create a new task with this requirement:

```txt
利用 updatedAt 在文章详情页展示“最后编辑于 X 小时前”，同时后端保证 update 会刷新该字段，并补充测试。
```

Expected:

- Visible metadata shows one badge like `trace <task-prefix>`.
- The plan includes backend/API context evidence or an explicit code-backed exemption.
- The accepted execution policy is sourced from accepted plan files, not from `frontend-display-existing-api-field`.
- The agent is not told that `backend/**` is forbidden because of DSL.
- Completion fails unless a behavior-test file changes or an explicit test-infrastructure exemption is present.

- [ ] **Step 5: Commit any verification fixes**

If Step 1-4 required fixes:

```bash
git add <changed-files>
git commit -m "fix: stabilize OMO baseline workflow reset"
```

If no fixes were required, do not create an empty commit.

- [ ] **Step 6: Push**

```bash
git pull --rebase
git push
git status --short --branch
```

Expected: branch is up to date with origin and working tree is clean.

## Self-Review

- Spec coverage: The plan covers the user's requested abstraction reset: OMO single-session workflow, Superpowers methodology, demotion of DSL/skill business authority, removal of skill-derived file locks, plan/evidence gates, and opaque metadata.
- Placeholder scan: The plan has no unfinished-marker language, no vague "write tests for the above" step, and each code-changing task includes exact file paths and concrete snippets.
- Type consistency: `executionPolicy` is introduced in `@vela/core`, consumed by `@vela/orchestrator`, stored in `ExecutionContract`, and passed to the existing diff audit builder through the current `skillPolicy` parameter name for compatibility.
- Scope check: This is one coherent architectural reset. UI redesign, PR creation UX, and runtime event rendering remain outside this plan unless tests fail because of the workflow reset.
