# OpenCode App Shell Vendor Adoption Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Vela's handcrafted runtime frontend path with a product-grade OpenCode app shell baseline while keeping Vela as the PM-to-PR workflow owner around one OpenCode primary session per task.

**Architecture:** A Vela task binds one worktree and one OpenCode primary session lineage. That same session handles intent understanding, clarification, planning, execution, tool calls, file edits, and user steering; Vela must not create a separate planner chat/runtime before execution. Vela owns the delivery protocol around the session: task lifecycle, skill/workflow packet injection, artifact projection, gates, verifier, PR handoff, and OpenCode server/session lifecycle rules. A vendored or forked OpenCode app shell owns the session UI: transcript, tool events, shell output, diff/review, files, questions, permissions, and steering.

**Tech Stack:** Vela pnpm monorepo, Fastify API, React Vela home/task navigation, OpenCode app Solid/Vite/Bun shell, OpenCode HTTP server, Playwright, Vitest, beads.

---

## Cross-Check Summary

Retinue was used to cross-check four dimensions:

- Product/workflow review completed and agreed the direction is strategically consistent: OpenCode app can own the runtime shell, while Vela must still own task creation, workflow gates, artifact projection, verifier, audit, PR, and the task state machine. The corrected abstraction is one OpenCode primary session per Vela task, not a Vela planner context followed by a separate OpenCode execution context.
- Vela lifecycle narrow review completed and confirmed attach-first semantics, dev fallback startup, managed ownership guards, task binding, and dev-only shell route are already partially implemented.
- Vendor feasibility review completed conservatively but did not read every required manifest; local inspection fills the decisive gaps: OpenCode root and app package are MIT, OpenCode app is `@opencode-ai/app`, and it is Solid/Vite with Bun-managed tests/build scripts.
- Frontend integration review repeatedly stalled on external-directory reads; its output is treated as non-evidence. Local source inspection and the existing POC remain the integration evidence.

Current decisive local evidence:

- `/home/raystorm/projects/opencode/LICENSE` is MIT.
- `/home/raystorm/projects/opencode/package.json` uses `bun@1.3.14`, workspaces, and MIT.
- `/home/raystorm/projects/opencode/packages/app/package.json` is `@opencode-ai/app`, MIT, Solid/Vite, exporting app entrypoints.
- `/home/raystorm/projects/opencode/packages/app/src/app.tsx` exports `AppBaseProviders` and `AppInterface`; routes include `/:dir/session/:id?`.
- `docs/spikes/opencode-app-frontend-adoption.md` records the dev-only shell POC and route mapping.
- `apps/api/src/index.ts` exposes `/api/tasks/:id/opencode-shell` behind `VELA_EXPOSE_OPENCODE_SHELL=1`.
- `scripts/dev-runtime.mjs` can attach to an existing OpenCode server or start a loopback local/bundled server for dev.

## Decisions To Lock Before Implementation

Decision D1: integration topology.

Recommended decision: vendor/fork OpenCode app as a sibling app shell, not as imported React components.

Rejected paths:

- Do not keep manually porting OpenCode runtime UI into `apps/web`; this repeats the plastic frontend failure and duplicates OpenCode's event model.
- Do not directly merge Solid components into `apps/web`; React/Solid bundling and context boundaries make this a high-risk path.

Decision D2: UI ownership.

Recommended decision:

- Vela React shell owns `/`, task list, final PR/archive navigation, and inactive task summary surfaces.
- The OpenCode app shell owns the active task route from the start of the run: clarification, planning, execution, review, and steering all happen inside the bound primary session.
- Vela-specific artifact gates are projected into the OpenCode app shell through a small Vela adapter layer; they pause, annotate, or release the same session rather than creating a second agent context.

Decision D3: raw OpenCode identifiers.

Recommended decision:

- Raw OpenCode server/session/directory refs remain hidden from normal Vela public DTOs.
- Raw refs are allowed inside the OpenCode-native shell route because that shell speaks OpenCode protocol.
- The only Vela public entrypoint is `taskId -> shell target`.

Decision D4: fork/sync strategy.

Recommended decision:

- Start with vendored copy or git subtree under `vendor/opencode-app` or `apps/opencode-shell`.
- Record upstream remote, commit SHA, copied package list, and local patches in `docs/architecture/opencode-app-vendor.md`.
- Keep upstream changes isolated from Vela adapter changes.

Decision D5: P0 artifact gate placement and session continuity.

Recommended decision:

- P0 enters the Vela-mode OpenCode shell immediately for an active task.
- Clarification and planning happen in the same OpenCode primary session that will later execute.
- Vela gates appear as a slim Vela-owned header/rail in the shell first; later work can inject selected gate milestones into the transcript.
- Vela verification, audit, and PR results are projected back into this same session shell.

---

### Task 1: Record The Architecture Decision

**Files:**
- Create: `docs/architecture/opencode-app-shell-decision.md`
- Modify: `docs/spikes/opencode-app-frontend-adoption.md`
- Modify: `.beads/issues.jsonl` through `bd update`

- [ ] **Step 1: Write the decision document**

Create or update `docs/architecture/opencode-app-shell-decision.md` with this content:

```markdown
# OpenCode App Shell Adoption Decision

Date: 2026-05-29

## Decision

Vela will adopt a forked or vendored OpenCode app shell as the product runtime frontend baseline.

One Vela task binds one worktree and one OpenCode primary session lineage. That same session handles clarification, planning, execution, tool calls, file edits, and user steering. Vela remains the PM-to-PR delivery protocol owner around the session.

## Why

The current handcrafted Vela runtime frontend duplicates OpenCode app responsibilities and has poor event mapping, weak diff/log presentation, and high UI polish cost. OpenCode app already contains the mature agent runtime shell Vela needs.

## Boundary

Normal Vela frontend APIs continue to use Vela task ids and Vela artifacts. Raw OpenCode ids are allowed only inside the OpenCode-native app shell and backend runtime bindings. Vela must not create a separate planner chat/runtime before handing off to execution.

## Selected Topology

Vela React shell owns the product home, task list, final PR/archive navigation, and inactive task summaries. The active task route is a same-origin Vela-mode OpenCode shell, not iframe-first embedding.

## Follow-Up

Implementation follows `docs/superpowers/plans/2026-05-28-opencode-app-shell-vendor-adoption.md`.
```

- [ ] **Step 2: Update the spike decision section**

Append this to `docs/spikes/opencode-app-frontend-adoption.md` under its `## Decision` heading:

```markdown

Accepted direction: fork/vendor OpenCode app shell as the Vela runtime frontend baseline.

The direct dev-only shell POC remains useful as evidence, but the product route should not rely on a separate ad hoc local checkout. Product work should create a maintained Vela-owned shell package with an explicit upstream sync record and a narrow Vela adapter boundary. The product route is same-origin full-page shell; iframe is only a dev POC or emergency fallback.
```

- [ ] **Step 3: Record the decision in beads**

Run:

```bash
bd update Vela-550 --notes "Decision selected: fork/vendor OpenCode app shell as Vela runtime frontend baseline. One Vela task binds one OpenCode primary session; clarification, planning, execution, and steering happen in that same session. Vela owns delivery protocol, gates, artifacts, verifier, and PR handoff around the session. Implementation plan: docs/superpowers/plans/2026-05-28-opencode-app-shell-vendor-adoption.md"
```

Expected: `Vela-550` shows updated notes.

- [ ] **Step 4: Verify docs**

Run:

```bash
rg -n "fork/vendor OpenCode app shell|OpenCode App Shell Adoption Decision" docs/spikes/opencode-app-frontend-adoption.md docs/architecture/opencode-app-shell-decision.md
```

Expected: both files contain the decision.

- [ ] **Step 5: Commit**

Run:

```bash
git add docs/architecture/opencode-app-shell-decision.md docs/spikes/opencode-app-frontend-adoption.md .beads/issues.jsonl .beads/interactions.jsonl
git commit -m "Record OpenCode app shell adoption decision"
```

Expected: commit succeeds.

---

### Task 2: Create A Vela-Owned OpenCode Shell Package Skeleton

**Files:**
- Create: `apps/opencode-shell/package.json`
- Create: `apps/opencode-shell/README.md`
- Create: `apps/opencode-shell/VENDOR.md`
- Modify: `pnpm-workspace.yaml`
- Modify: `package.json`

- [ ] **Step 1: Add workspace entry**

Modify `pnpm-workspace.yaml` so `apps/*` includes `apps/opencode-shell`. If `apps/*` is already present, do not add a duplicate.

- [ ] **Step 2: Create package manifest**

Create `apps/opencode-shell/package.json`:

```json
{
  "name": "@vela/opencode-shell",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "dependencies": {},
  "devDependencies": {}
}
```

This manifest is intentionally empty until the vendor copy is introduced in Task 3.

- [ ] **Step 3: Create shell README**

Create `apps/opencode-shell/README.md`:

```markdown
# Vela OpenCode Shell

This package is the Vela-owned runtime shell based on OpenCode app.

Vela owns task workflow, artifact gates, verification, PR handoff, and task navigation. This package owns the Vela-mode OpenCode primary session UI by reusing OpenCode app behavior and adding a narrow Vela adapter.
```

- [ ] **Step 4: Create vendor record**

Create `apps/opencode-shell/VENDOR.md`:

```markdown
# OpenCode App Vendor Record

Source: /home/raystorm/projects/opencode
Package: packages/app
License: MIT

## Baseline

The first implementation task must replace this local-path note with:

- upstream repository URL;
- upstream commit SHA;
- copied package list;
- local patch list;
- update command;
- license notice location.
```

- [ ] **Step 5: Add root script**

Modify root `package.json` scripts:

```json
"dev:opencode-shell": "pnpm --filter @vela/opencode-shell dev",
"build:opencode-shell": "pnpm --filter @vela/opencode-shell build",
"typecheck:opencode-shell": "pnpm --filter @vela/opencode-shell typecheck"
```

- [ ] **Step 6: Verify workspace package resolution**

Run:

```bash
pnpm --filter @vela/opencode-shell typecheck
```

Expected at this step: failure is acceptable only if `tsconfig.json` is not yet created; if package resolution fails, fix workspace/manifest before continuing.

- [ ] **Step 7: Commit**

Run:

```bash
git add apps/opencode-shell pnpm-workspace.yaml package.json
git commit -m "Add Vela OpenCode shell package skeleton"
```

Expected: commit succeeds.

---

### Task 3: Vendor The Minimum OpenCode App Source

**Files:**
- Modify: `apps/opencode-shell/package.json`
- Create/modify: `apps/opencode-shell/src/**`
- Create/modify: `apps/opencode-shell/vite.config.ts`
- Create/modify: `apps/opencode-shell/tsconfig.json`
- Modify: `apps/opencode-shell/VENDOR.md`
- Create: `apps/opencode-shell/LICENSE-opencode`

- [ ] **Step 1: Record upstream commit**

Run:

```bash
git -C /home/raystorm/projects/opencode rev-parse HEAD
```

Expected: prints a commit SHA. Save it for `VENDOR.md`.

- [ ] **Step 2: Copy MIT license notice**

Copy `/home/raystorm/projects/opencode/LICENSE` to `apps/opencode-shell/LICENSE-opencode`.

Expected: `apps/opencode-shell/LICENSE-opencode` starts with `MIT License`.

- [ ] **Step 3: Copy OpenCode app source**

Copy these directories/files from `/home/raystorm/projects/opencode/packages/app` into `apps/opencode-shell`:

```txt
src/
public/
index.html
vite.config.ts
tsconfig.json
package.json
```

If a path does not exist, record it in `VENDOR.md` and continue only when the app still builds.

- [ ] **Step 4: Rename package and preserve scripts**

Edit `apps/opencode-shell/package.json`:

```json
{
  "name": "@vela/opencode-shell",
  "version": "0.1.0",
  "private": true
}
```

Keep OpenCode app dependencies and Vite scripts unless they conflict with Vela workspace policy.

- [ ] **Step 5: Replace workspace dependency references deliberately**

Inspect copied dependencies that use `workspace:*`, especially:

```txt
@opencode-ai/core
@opencode-ai/sdk
@opencode-ai/ui
```

For each dependency, choose one:

- vendor the corresponding OpenCode package into `apps/opencode-shell/vendor/opencode/package-name`;
- keep it as a package dependency if it is published and versioned;
- postpone with a documented blocking issue if neither is possible.

Do not stub these packages for P0; a stub would recreate the wrong abstraction.

- [ ] **Step 6: Update `VENDOR.md`**

Replace the baseline section with:

```markdown
## Baseline

Upstream source: /home/raystorm/projects/opencode
Upstream commit: paste the exact 40-character SHA printed by `git -C /home/raystorm/projects/opencode rev-parse HEAD`
Copied packages:
- packages/app

License notices:
- apps/opencode-shell/LICENSE-opencode

Local patches:
- package name changed to @vela/opencode-shell
- Vela adapter patches will be listed here as they are added
```

- [ ] **Step 7: Build the shell**

Run:

```bash
pnpm --filter @vela/opencode-shell build
```

Expected: either build passes, or the error identifies the next package that must be vendored. Do not paper over missing OpenCode packages with empty mocks.

- [ ] **Step 8: Commit**

Run:

```bash
git add apps/opencode-shell
git commit -m "Vendor OpenCode app shell baseline"
```

Expected: commit succeeds if the package either builds or has a documented blocking issue.

---

### Task 4: Add A Vela Shell Target Contract

**Files:**
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/src/server.ts`
- Modify: `apps/api/tests/api.test.ts`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: Add a product shell target type**

In `packages/core/src/index.ts`, add a public DTO that does not expose raw OpenCode ids to generic Vela pages:

```ts
export const TaskShellTargetSchema = z.object({
  schemaVersion: z.literal("vela.task_shell_target.v1"),
  taskId: z.string().min(1),
  mode: z.enum(["vela_shell", "opencode_app"]),
  href: z.string().min(1),
  runtimeStatus: z.string().min(1),
  sessionBound: z.boolean()
});

export type TaskShellTarget = z.infer<typeof TaskShellTargetSchema>;
```

- [ ] **Step 2: Write failing API test**

Add a test in `apps/api/tests/api.test.ts`:

```ts
it("returns a product shell target without raw OpenCode refs", async () => {
  const app = await buildTestApp({
    exposeOpenCodeShell: true,
    opencodeAppUrl: "http://127.0.0.1:5174"
  });
  const taskId = await createRuntimeBoundTask(app, {
    sessionId: "ses_secret",
    worktreePath: "/tmp/vela-task"
  });

  const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });

  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body).toMatchObject({
    schemaVersion: "vela.task_shell_target.v1",
    taskId,
    mode: "opencode_app",
    sessionBound: true
  });
  expect(JSON.stringify(body)).not.toContain("ses_secret");
  expect(JSON.stringify(body)).not.toContain("/tmp/vela-task");
});
```

Use existing test helpers for creating runtime-bound tasks; if no helper exists, extract one from the existing `/opencode-shell` tests.

- [ ] **Step 3: Run failing test**

Run:

```bash
pnpm --filter @vela/api test -- api.test.ts
```

Expected: fails because `/api/tasks/:id/shell-target` is missing.

- [ ] **Step 4: Implement route**

In `apps/api/src/index.ts`, add:

```ts
app.get<{ Params: { id: string } }>("/api/tasks/:id/shell-target", async (request, reply) => {
  const task = storage.getTask(request.params.id);
  if (!task) {
    return taskNotFound(reply);
  }
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding) {
    return reply.code(409).send({ error: "task runtime is not bound", code: "TASK_RUNTIME_NOT_BOUND" });
  }
  const target = buildTaskShellTarget(task.id, binding, options);
  return reply.send(target);
});
```

Implement `buildTaskShellTarget` by reusing the current dev-only `opencode-shell` route logic internally, but return only the public `TaskShellTarget` fields.

- [ ] **Step 5: Keep dev-only detailed endpoint**

Do not remove `/api/tasks/:id/opencode-shell` yet. Keep it as an internal spike/debug endpoint until the product shell target is proven.

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm --filter @vela/api test -- api.test.ts
pnpm --filter @vela/api test -- server.test.ts dev-runtime.test.mjs
```

Expected: tests pass.

- [ ] **Step 7: Commit**

Run:

```bash
git add packages/core/src/index.ts apps/api/src/index.ts apps/api/src/server.ts apps/api/tests/api.test.ts
git commit -m "Add Vela task shell target contract"
```

Expected: commit succeeds.

---

### Task 5: Route Active Vela Tasks Into Same-Origin OpenCode Shell

**Files:**
- Modify: `apps/web/src/main.tsx`
- Modify: `apps/web/src/runConsole.tsx`
- Create: `apps/web/src/services/taskShellTarget.ts`
- Modify: `apps/web/e2e/opencode-shell.spec.ts`
- Modify: `apps/opencode-shell/src/**`

- [ ] **Step 1: Add shell target client**

Create `apps/web/src/services/taskShellTarget.ts`:

```ts
export type TaskShellTarget = {
  schemaVersion: "vela.task_shell_target.v1";
  taskId: string;
  mode: "vela_shell" | "opencode_app";
  href: string;
  runtimeStatus: string;
  sessionBound: boolean;
};

export async function fetchTaskShellTarget(taskId: string): Promise<TaskShellTarget> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/shell-target`);
  if (!response.ok) {
    throw new Error(`Failed to load task shell target: ${response.status}`);
  }
  return response.json() as Promise<TaskShellTarget>;
}
```

- [ ] **Step 2: Change active task navigation**

In the current Vela task route implementation (`apps/web/src/main.tsx` and `apps/web/src/runConsole.tsx`), route active tasks to:

```txt
/tasks/:taskId/run
```

The route must not render an iframe by default. It must enter the same-origin Vela-mode OpenCode shell. Iframe is allowed only behind a dev-only fallback flag named `VELA_SHELL_IFRAME_FALLBACK=1`.

- [ ] **Step 3: Initialize Vela-mode shell**

In `apps/opencode-shell`, add a Vela shell entry that reads:

```txt
taskId from /tasks/:taskId/run
shell target from /api/tasks/:taskId/shell-target
VITE_VELA_SHELL_MODE=1
```

Then initialize OpenCode app against the guarded shell target. The implementation must route into the bound OpenCode primary session for the task. It must not create a new generic OpenCode session when `taskId` is present.

- [ ] **Step 4: Add Vela shell allowlist**

In the vendored shell, define:

```ts
export const velaShellMode = import.meta.env.VITE_VELA_SHELL_MODE === "1";

export const velaShellFeatureAllowlist = {
  transcript: true,
  toolEvents: true,
  terminal: true,
  files: true,
  review: true,
  questions: true,
  permissions: true,
  stop: true,
  steering: true,
  runtimeStatus: true,
  home: false,
  sessionList: false,
  newSession: false,
  directoryPicker: false,
  serverSelector: false,
  providerManagement: false,
  modelManagement: false,
  share: false,
  fork: false,
  revert: false,
  detachedSessionNavigation: false
};
```

Use this allowlist in routes, commands, menus, dialogs, and visible navigation. Do not hide forbidden functionality with CSS only.

- [ ] **Step 5: Write Playwright smoke**

Add a smoke test that:

1. creates or opens a task with a shell target;
2. navigates to `/tasks/:taskId/run`;
3. verifies the page is not an iframe wrapper;
4. verifies the OpenCode shell is in Vela mode;
5. verifies generic OpenCode home/new-session/provider/session-list controls are absent;
6. verifies the bound task id is visible in Vela chrome or gate rail.

- [ ] **Step 6: Run web checks**

Run:

```bash
pnpm --filter @vela/web typecheck
pnpm --filter @vela/web e2e -- opencode-shell.spec.ts
```

Expected: typecheck passes and the shell smoke passes.

- [ ] **Step 7: Commit**

Run:

```bash
git add apps/web/src apps/web/e2e apps/opencode-shell/src
git commit -m "Route active Vela tasks into same-session OpenCode shell"
```

Expected: commit succeeds.

---

### Task 6: Add Vela Gate Projection For The Same Primary Session

**Files:**
- Create: `apps/opencode-shell/src/vela/vela-api.ts`
- Create: `apps/opencode-shell/src/vela/vela-gate-rail.tsx`
- Modify: `apps/opencode-shell/src/pages/session.tsx` or the copied session layout entrypoint
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/tests/api.test.ts`

- [ ] **Step 1: Add Vela artifact summary endpoint test**

In `apps/api/tests/api.test.ts`, add a test:

```ts
it("returns gate summaries for the bound task shell session", async () => {
  const app = await buildTestApp();
  const taskId = await createTaskWithArtifacts(app, ["requirement", "delivery_plan", "verify_report"]);

  const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifact-gates` });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    schemaVersion: "vela.session_gates.v1",
    taskId,
    sessionContinuity: "same_primary_session",
    gates: [
      { kind: "requirement", status: "ready" },
      { kind: "delivery_plan", status: "ready" },
      { kind: "verify_report", status: "ready" }
    ]
  });
});
```

- [ ] **Step 2: Implement artifact gate endpoint**

In `apps/api/src/index.ts`, add:

```ts
app.get<{ Params: { id: string } }>("/api/tasks/:id/artifact-gates", async (request, reply) => {
  const task = storage.getTask(request.params.id);
  if (!task) {
    return taskNotFound(reply);
  }
  const artifacts = storage.listArtifacts(task.id);
  return reply.send({
    schemaVersion: "vela.session_gates.v1",
    taskId: task.id,
    sessionContinuity: "same_primary_session",
    gates: artifacts.map((artifact) => ({
      kind: artifact.kind,
      status: "ready",
      artifactId: artifact.id
    }))
  });
});
```

- [ ] **Step 3: Create shell API client**

Create `apps/opencode-shell/src/vela/vela-api.ts`:

```ts
export async function fetchVelaSessionGates(taskId: string) {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/artifact-gates`);
  if (!response.ok) return null;
  return response.json();
}
```

- [ ] **Step 4: Create Solid gate rail component**

Create `apps/opencode-shell/src/vela/vela-gate-rail.tsx`:

```tsx
import { createResource, For, Show } from "solid-js";
import { fetchVelaSessionGates } from "./vela-api";

export function VelaGateRail(props: { taskId?: string }) {
  const [gates] = createResource(() => props.taskId, fetchVelaSessionGates);
  return (
    <Show when={gates()}>
      <section data-vela-gate-rail data-session-continuity={gates()?.sessionContinuity}>
        <For each={gates()?.gates ?? []}>
          {(gate) => <div data-vela-gate-kind={gate.kind}>{gate.kind}</div>}
        </For>
      </section>
    </Show>
  );
}
```

- [ ] **Step 5: Mount gates in the same-session shell**

In the copied session layout, mount `VelaGateRail` in a slim Vela-owned header/side rail. Derive `taskId` from `/tasks/:taskId/run` or a query parameter named `vela_task_id`. The component must not send user prompts or maintain its own chat state; it only projects Vela gate state for the same OpenCode primary session.

- [ ] **Step 6: Run checks**

Run:

```bash
pnpm --filter @vela/api test -- api.test.ts
pnpm --filter @vela/opencode-shell typecheck
pnpm --filter @vela/opencode-shell build
```

Expected: all pass.

- [ ] **Step 7: Commit**

Run:

```bash
git add apps/api/src/index.ts apps/api/tests/api.test.ts apps/opencode-shell/src
git commit -m "Project Vela gates into OpenCode shell"
```

Expected: commit succeeds.

---

### Task 7: Productize OpenCode Server Lifecycle Tests

**Files:**
- Modify: `apps/api/tests/api.test.ts`
- Modify: `apps/api/tests/dev-runtime.test.mjs`
- Modify: `packages/core/src/index.ts`
- Modify: `scripts/dev-runtime.mjs`

- [ ] **Step 1: Add schema refinement test**

Add a core/API test that asserts managed runtime bindings require `serverProcessRef`:

```ts
expect(() =>
  TaskRuntimeBindingSchema.parse({
    id: "binding-1",
    taskId: "task-1",
    worktree: { path: "/tmp/worktree", branch: "branch", baseSha: "abc" },
    runtime: {
      kind: "opencode",
      status: "ready",
      ownership: "managed",
      primarySessionRef: { kind: "opencode_session", rawId: "ses_1" }
    }
  })
).toThrow();
```

- [ ] **Step 2: Add attached kill guard test**

Add or keep a test that abort fallback does not call `kill` when `ownership === "attached"`.

Expected runtime call order:

```ts
expect(runtimeCalls).toEqual(["abort"]);
```

- [ ] **Step 3: Add dev-runtime shell env flow test**

In `apps/api/tests/dev-runtime.test.mjs`, assert:

```js
const env = buildRuntimeDevEnv({
  repo: repoPath,
  opencodeApp: "/home/raystorm/projects/opencode",
  opencodeAppPort: "5174"
}, baseEnv, root);

assert.equal(env.VELA_EXPOSE_OPENCODE_SHELL, "1");
assert.equal(env.VELA_OPENCODE_APP_URL, "http://127.0.0.1:5174");
```

- [ ] **Step 4: Run checks**

Run:

```bash
pnpm --filter @vela/api test -- api.test.ts dev-runtime.test.mjs
```

Expected: tests pass.

- [ ] **Step 5: Commit**

Run:

```bash
git add apps/api/tests apps/api/src packages/core/src scripts/dev-runtime.mjs
git commit -m "Harden OpenCode shell lifecycle contracts"
```

Expected: commit succeeds.

---

### Task 8: End-To-End Visual And Runtime Acceptance

**Files:**
- Create: `apps/web/e2e/opencode-shell.spec.ts` or equivalent
- Create: `apps/opencode-shell/e2e/vela-shell.spec.ts` if the shell package owns its own E2E
- Modify: `docs/spikes/opencode-app-frontend-adoption.md`

- [ ] **Step 1: Start the dev runtime**

Run:

```bash
pnpm run dev:runtime -- \
  --repo /home/raystorm/projects/conduit-realworld-example-app \
  --web \
  --opencode-app /home/raystorm/projects/opencode \
  --opencode-app-port 5174
```

Expected:

```txt
Vela API: the exact loopback URL printed by `dev-runtime`, usually `http://127.0.0.1:8787`
Vela web: the exact loopback URL printed by `dev-runtime`, usually `http://127.0.0.1:5173`
OpenCode app: http://127.0.0.1:5174
```

- [ ] **Step 2: Create a real task**

Use the Vela homepage to create an L2 task against Conduit. The active task route must enter the Vela-mode OpenCode shell immediately after task creation or when reopening an active task; it must not wait for a separate Vela-side planner flow and must not block on homepage cards.

- [ ] **Step 3: Validate runtime UI**

Acceptance:

- user prompt appears in the shell;
- assistant text appears in the shell;
- tool events are readable by tool name and target file/path;
- shell command output is visible when OpenCode runs shell;
- file edits appear in review/diff;
- questions and permissions appear as blocking controls;
- stop/steering composer works;
- Vela artifact gates are visible without raw prompt leakage;
- Vela PR action remains available after verification.

- [ ] **Step 4: Capture screenshots**

Capture:

```txt
/tmp/vela-opencode-shell-home.png
/tmp/vela-opencode-shell-running.png
/tmp/vela-opencode-shell-review.png
/tmp/vela-opencode-shell-pr.png
```

- [ ] **Step 5: Update spike with acceptance evidence**

Append links/paths and task id to `docs/spikes/opencode-app-frontend-adoption.md`.

- [ ] **Step 6: Run final checks**

Run:

```bash
pnpm --filter @vela/api test -- api.test.ts server.test.ts dev-runtime.test.mjs
pnpm --filter @vela/web typecheck
pnpm --filter @vela/opencode-shell build
git diff --check
```

Expected: all pass.

- [ ] **Step 7: Close beads and push**

Run:

```bash
bd close Vela-270 --reason "OpenCode app shell vendor adoption plan written, cross-checked, and ready for implementation."
git add .
git commit -m "Plan OpenCode app shell vendor adoption"
git pull --rebase
git push
git status --short --branch
```

Expected: branch is clean and up to date with origin.

---

## Go / No-Go Gates

Go if:

- OpenCode app package can build as a Vela-owned shell without rewriting its runtime UI.
- Vela can route `taskId` to shell target without exposing raw OpenCode refs in normal Vela DTOs.
- One real Conduit task can show prompt, tool events, shell output, diff/review, verification, and PR handoff.
- Vela-specific gates can be injected with a small adapter layer.

No-go if:

- OpenCode app requires rewriting most session/diff/terminal/question components to fit Vela.
- Workspace dependency conflicts require stubbing OpenCode core/sdk/ui packages.
- The shell cannot attach to Vela-managed or Vela-reused OpenCode server sessions.
- Vela workflow gates disappear and the product becomes only an OpenCode launcher.
- Clarification/planning require a separate Vela planner runtime instead of staying in the bound OpenCode primary session.

## Known Risks

- OpenCode app uses Bun for its upstream workflow. Vela uses pnpm. The product shell package may still need Bun for upstream sync/tests unless the Vite build works under pnpm.
- OpenCode app depends on other OpenCode workspace packages. Vendoring only `packages/app` may be insufficient.
- Iframe integration is not the product default. If it is used as a dev fallback, it may still hit browser focus, shortcut, terminal, dialog, and routing issues.
- Vela artifact gates do not exist in OpenCode app and require a deliberate Solid adapter.
- Existing `plan.md` still says the Vela frontend must not directly connect to OpenCode. This needs a scoped exception for the OpenCode-native shell after D1-D3 are locked.
