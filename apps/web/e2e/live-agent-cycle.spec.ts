import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const apiBaseUrl = process.env.VELA_API_BASE_URL ?? "http://127.0.0.1:8787";
const worktreeRoot = process.env.VELA_WORKTREE_ROOT ?? resolve(import.meta.dirname, "../../../.vela/worktrees");

const defaultRequirement =
  `Article 增加 status 枚举（draft/published），编辑器新增"保存草稿"，列表默认过滤 draft，个人主页增加 Drafts Tab`;

type Snapshot = {
  task?: { id: string; stage: string; title?: string };
  controls?: Record<string, boolean>;
  runtime?: { status: string } | null;
};

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} GET ${url}`);
  return res.json();
}

async function waitForStage(
  baseUrl: string,
  taskId: string,
  acceptStages: Set<string>,
  terminalStages: Set<string>,
  timeoutMs = 600_000,
  intervalMs = 2_000
): Promise<Snapshot> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snap = await fetchJson<Snapshot>(`${baseUrl}/api/tasks/${taskId}/snapshot`).catch(() => undefined);
    if (!snap) {
      await new Promise((r) => setTimeout(r, intervalMs));
      continue;
    }
    const stage = snap.task?.stage ?? "unknown";
    if (terminalStages.has(stage)) {
      throw new Error(`Task reached terminal stage "${stage}" before expected completion`);
    }
    if (acceptStages.has(stage)) return snap;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timeout after ${timeoutMs}ms waiting for stages: ${[...acceptStages].join(", ")}`);
}

test.skip(
  !process.env.VELA_E2E,
  "set VELA_E2E=1 to run the full live agent cycle test. Requires pnpm dev running."
);

test.describe("Live full-stack agent cycle", () => {
  test("submits task, handles clarifying question, accepts plan, and reaches pr_ready", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // 1. Pre-check: API is reachable
    const probe = await fetch(`${apiBaseUrl}/api/tasks`).catch(() => null);
    expect(probe, `API at ${apiBaseUrl} must be reachable. Run 'pnpm dev'`).not.toBeNull();

    // 2. Navigate home and submit a task
    await page.goto(webBaseUrl);
    await expect(page.locator("[data-home-composer]")).toBeVisible({ timeout: 10_000 });

    const composer = page.getByRole("textbox", { name: "描述任务" });
    await composer.fill(defaultRequirement);
    await composer.press("Enter");

    // 3. Wait for task creation - URL should change to /tasks/:id or /opencode-*
    await expect(
      page.locator("[data-task-page], [data-delivery-report]")
    ).toBeVisible({ timeout: 30_000 });
    const currentUrl = page.url();
    const urlMatch = currentUrl.match(/[?&]task=([a-f0-9-]+)/);
    if (!urlMatch) throw new Error(`Could not extract taskId from URL: ${currentUrl}`);
    const taskId = urlMatch[1];

    // 4. Poll snapshot: wait for clarifying or waiting_user stage
    const snap = await waitForStage(
      apiBaseUrl,
      taskId,
      new Set(["clarifying", "waiting_user", "executing", "pr_ready", "pr_created"]),
      new Set(["failed", "cancelled"]),
      120_000
    );

    const stage = snap.task?.stage ?? "unknown";

    // 5. Handle clarifying questions if present
    if (stage === "clarifying") {
      const questionSnap = await fetchJson<{
        events?: Array<{ id: string; type: string; payload?: { question?: string } }>;
      }>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`);
      const clarificationEvent = questionSnap.events?.find(
        (e) => e.type === "clarification_required"
      );
      if (clarificationEvent) {
        await fetch(`${apiBaseUrl}/api/tasks/${taskId}/clarifications`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ answers: ["确认，请按计划推进"] })
        });
      }
      // Wait for plan to be ready
      await waitForStage(
        apiBaseUrl,
        taskId,
        new Set(["waiting_user", "executing", "pr_ready", "pr_created"]),
        new Set(["failed", "cancelled"]),
        120_000
      );
    }

    // 6. If plan is ready (waiting_user), send /build-plan via shell message
    const afterClarify = await fetchJson<Snapshot>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`);
    if (afterClarify.task?.stage === "waiting_user") {
      // Send /build-plan through the task messages API
      await fetch(`${apiBaseUrl}/api/tasks/${taskId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "/build-plan", role: "user" })
      });
    }

    // 7. Wait for execution to complete
    const finalSnap = await waitForStage(
      apiBaseUrl,
      taskId,
      new Set(["pr_ready", "pr_created"]),
      new Set(["failed", "cancelled"]),
      600_000
    );

    // 8. Verify the delivery report is visible in the web UI
    await page.goto(`${webBaseUrl}/tasks/${taskId}`);
    await expect(page.locator("[data-delivery-report]")).toBeVisible({ timeout: 15_000 });
    expect(finalSnap.task?.stage).toMatch(/^pr_/);
    expect(consoleErrors).toEqual([]);

    // 9. POST-MORTEM: read worktree transcript to verify agent compliance
    const worktreeDir = resolve(worktreeRoot, taskId);
    const interactionsPath = resolve(worktreeDir, ".vela/tasks", taskId, "interactions.jsonl");

    if (existsSync(interactionsPath)) {
      const transcript = readFileSync(interactionsPath, "utf8");
      const lines = transcript.trim().split("\n").filter(Boolean);

      // Verify planner asked at least one question
      const questionCalls = lines.filter((l) => l.includes('"question"') || l.includes('"tool":"question"'));
      expect(questionCalls.length).toBeGreaterThanOrEqual(1);

      // Verify builder ran verification (test/build/typecheck commands)
      const verificationCommands = lines.filter(
        (l) => /(test|build|typecheck|vitest|jest|mocha)/i.test(l)
      );
      expect(verificationCommands.length).toBeGreaterThanOrEqual(1);
    } else {
      // Fallback: check the worktree diff exists
      const planPath = resolve(worktreeDir, ".vela/tasks", taskId, "plan.md");
      expect(existsSync(planPath), `Plan file expected at ${planPath}`).toBe(true);
    }

    // Verify verification-status.json is absent or marked verified
    const verificationStatusPath = resolve(worktreeDir, ".vela", "verification-status.json");
    if (existsSync(verificationStatusPath)) {
      const status = JSON.parse(readFileSync(verificationStatusPath, "utf8"));
      expect(status.verified).not.toBe(false);
    }
  });
});
