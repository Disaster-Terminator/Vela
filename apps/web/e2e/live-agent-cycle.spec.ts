import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const apiBaseUrl = process.env.VELA_API_BASE_URL ?? "http://127.0.0.1:8787";
const worktreeRoot = process.env.VELA_WORKTREE_ROOT ?? resolve(import.meta.dirname, "../../../.vela/worktrees");
const evidenceDir = process.env.VELA_EVIDENCE_DIR ?? resolve(import.meta.dirname, "../../../.vela/evidence");

const requirement =
  `Article 增加 status 枚举（draft/published），编辑器新增"保存草稿"，列表默认过滤 draft，个人主页增加 Drafts Tab`;

type Snapshot = { task?: { id: string; stage: string; title?: string } };

type Observation = {
  at: string;
  elapsedMs: number;
  event: string;
  data?: Record<string, unknown>;
};

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} ${url}`);
  return res.json();
}

class Recorder {
  observations: Observation[] = [];
  start = Date.now();
  push(event: string, data?: Record<string, unknown>) {
    this.observations.push({
      at: new Date().toISOString(),
      elapsedMs: Date.now() - this.start,
      event,
      data
    });
  }
  save(taskId: string) {
    mkdirSync(evidenceDir, { recursive: true });
    const path = resolve(evidenceDir, `e2e-${taskId}.json`);
    writeFileSync(path, JSON.stringify({ taskId, observations: this.observations }, null, 2));
    console.log(`[E2E] Saved observation timeline to ${path}`);
  }
}

test.setTimeout(900_000);
test.slow();

test.skip(!process.env.VELA_E2E, "set VELA_E2E=1 to run. Requires pnpm dev.");

test("full E2E agent cycle with state machine", async ({ page }) => {
  const rec = new Recorder();
  rec.push("test_started", { requirement });
  let taskId = "";
  let lastStage = "unknown";

  try {
    // 1. Submit task via Vela Web home
    await page.goto(webBaseUrl);
    await expect(page.locator("[data-home-composer]")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("textbox", { name: "描述任务" }).fill(requirement);
    await page.getByRole("textbox", { name: "描述任务" }).press("Enter");
    rec.push("task_submitted");

    // 2. Get taskId
    await page.waitForURL(/\/tasks\/([a-f0-9-]+)/, { timeout: 15_000 });
    taskId = page.url().match(/\/tasks\/([a-f0-9-]+)/)?.[1] ?? "";
    if (!taskId) throw new Error("Could not extract taskId");
    rec.push("task_id_captured", { taskId });
    console.log(`[E2E] taskId=${taskId}`);

    // 3. Question wizard in OpenCode Shell
    async function handleQuestionWizard(): Promise<boolean> {
      const hasQ = await page.locator('[data-slot="question-option"]').first().isVisible({ timeout: 2000 }).catch(() => false);
      if (!hasQ) return false;
      rec.push("question_wizard_detected");
      for (let q = 0; q < 20; q++) {
        const opts = page.locator('[data-slot="question-option"]');
        const count = await opts.count();
        if (count === 0) break;
        await opts.first().click();
        const submitBtn = page.getByText(/submit|确认|继续/i).last();
        if (await submitBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await submitBtn.click();
          rec.push("question_submitted");
          return true;
        }
        const nextBtn = page.getByText(/next|下一步/i).last();
        if (await nextBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await nextBtn.click();
        }
      }
      return true;
    }

    // 4. Send /build-plan in OpenCode Shell (NOT via API — must trigger OpenCode command hook)
    async function sendBuildPlanInShell(): Promise<boolean> {
      const textarea = page.locator("textarea").first();
      const visible = await textarea.isVisible({ timeout: 3000 }).catch(() => false);
      if (!visible) return false;
      const enabled = await textarea.isEnabled({ timeout: 1000 }).catch(() => false);
      if (!enabled) return false;
      await textarea.fill("/build-plan");
      rec.push("typed_slash_command", { command: "/build-plan" });
      // Try send button, fall back to Enter key
      const sendBtn = page.getByRole("button", { name: /send|发送/i }).last();
      if (await sendBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await sendBtn.click();
      } else {
        await textarea.press("Enter");
      }
      rec.push("slash_command_sent_via_shell");
      return true;
    }

    // 4b. Wait for the OpenCode Shell composer to become truly idle and ready for input.
    // A "ready" composer satisfies ALL of: no in-flight request (no Cancel button),
    // no open question wizard, textarea visible + enabled, AND Send button enabled.
    // This handles the agent's "still responding" window after a question is answered.
    async function waitForIdleComposer(): Promise<boolean> {
      const deadline = Date.now() + 60_000;
      let lastState: string | undefined;
      while (Date.now() < deadline) {
        // 1. In-flight request: Cancel button means the agent is still working
        const cancelBtn = page.getByRole("button", { name: /^cancel$/i }).first();
        const hasCancel = await cancelBtn.isVisible({ timeout: 500 }).catch(() => false);
        if (hasCancel) {
          if (lastState !== "inflight") rec.push("composer_state", { state: "inflight" });
          lastState = "inflight";
          await page.waitForTimeout(1000);
          continue;
        }

        // 2. Question wizard: if present, answer it (clarifying or post-plan)
        const hasQ = await page.locator('[data-slot="question-option"]').first().isVisible({ timeout: 500 }).catch(() => false);
        if (hasQ) {
          if (lastState !== "question") rec.push("composer_state", { state: "question" });
          lastState = "question";
          const handled = await handleQuestionWizard();
          if (handled) {
            // Give the agent a moment to start delivering its response, then re-check from top
            await page.waitForTimeout(1500);
            continue;
          }
        }

        // 3. Composer check: textarea visible + enabled, Send button enabled
        const textarea = page.locator("textarea").first();
        const visible = await textarea.isVisible({ timeout: 500 }).catch(() => false);
        const taEnabled = await textarea.isEnabled({ timeout: 500 }).catch(() => false);
        const sendBtn = page.getByRole("button", { name: /send|发送/i }).last();
        const sendEnabled = await sendBtn.isEnabled({ timeout: 500 }).catch(() => false);

        if (visible && taEnabled && sendEnabled) {
          if (lastState !== "ready") rec.push("composer_state", { state: "ready" });
          return true;
        }
        if (lastState !== "blocked") {
          rec.push("composer_state", { state: "blocked", visible, taEnabled, sendEnabled });
        }
        lastState = "blocked";
        await page.waitForTimeout(1000);
      }
      return false;
    }

    // 5. State machine: poll stage and react appropriately
    let buildPlanSent = false;
    let planReadySince: number | undefined;
    const terminal = new Set(["failed", "cancelled"]);
    const done = new Set(["pr_ready", "pr_created"]);

    while (Date.now() - rec.start < 600_000) {
      // 5b. Poll current stage
      const snap = await fetchJson<Snapshot>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`).catch(() => undefined);
      if (!snap) { await page.waitForTimeout(2000); continue; }
      const stage = snap.task?.stage ?? "unknown";
      if (stage !== lastStage) {
        rec.push("stage_changed", { from: lastStage, to: stage });
        lastStage = stage;
      }

      if (terminal.has(stage)) throw new Error(`Terminal: ${stage}`);
      if (done.has(stage)) break;

      // 5c. Plan is ready, waiting for post-plan question and command
      if (stage === "plan_ready" || stage === "waiting_user") {
        if (planReadySince === undefined) {
          planReadySince = Date.now();
          rec.push("plan_ready_observed");
        }

        if (!buildPlanSent) {
          // Wait for composer to be truly idle (no in-flight, no wizard, all enabled)
          const composerReady = await waitForIdleComposer();
          if (composerReady) {
            const sent = await sendBuildPlanInShell();
            if (sent) {
              buildPlanSent = true;
              rec.push("build_plan_sent");
            } else {
              rec.push("send_build_plan_failed", { stage });
            }
          } else {
            const waitedMs = Date.now() - planReadySince;
            rec.push("composer_stuck", { waitedMs });
            throw new Error(
              `OpenCode Shell composer not idle 60s after plan_ready; agent may be stuck mid-response. ` +
              `Inspect .vela/opencode/xdg/data/opencode/log/ for runtime logs.`
            );
          }
        }
      } else {
        // Reset the timer when we leave plan_ready/waiting_user
        planReadySince = undefined;
      }

      await page.waitForTimeout(2000);
    }

    // 6. Verify final stage
    const final = await fetchJson<Snapshot>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`);
    rec.push("task_completed", { stage: final.task?.stage });
    expect(final.task?.stage).toMatch(/^pr_/);

    // 7. Navigate to Vela Web delivery report
    await page.goto(`${webBaseUrl}/tasks/${taskId}`);
    await expect(page.locator("[data-delivery-report]")).toBeVisible({ timeout: 15_000 });
    rec.push("delivery_report_visible");

    // 8. Post-mortem transcript analysis
    const worktreeDir = resolve(worktreeRoot, taskId);
    const planPath = resolve(worktreeDir, ".vela/tasks", taskId, "plan.md");
    expect(existsSync(planPath)).toBe(true);
    rec.push("plan_file_exists", { path: planPath });

    const interactionsPath = resolve(worktreeDir, ".vela/tasks", taskId, "interactions.jsonl");
    if (existsSync(interactionsPath)) {
      const text = readFileSync(interactionsPath, "utf8");
      const lines = text.trim().split("\n").filter(Boolean);
      const questions = lines.filter((l) => l.includes('"question"') || l.includes('"tool":"question"'));
      const verifications = lines.filter((l) => /(test|build|typecheck|vitest)/i.test(l));
      rec.push("transcript_analyzed", { lines: lines.length, questions: questions.length, verifications: verifications.length });
      expect(questions.length).toBeGreaterThanOrEqual(1);
      expect(verifications.length).toBeGreaterThanOrEqual(1);
    }
  } catch (error) {
    // Capture failure context: URL, last known stage, error message, screenshot
    const message = error instanceof Error ? error.message : String(error);
    rec.push("test_failed", { error: message, url: page.url(), stage: lastStage });
    try {
      const screenshotPath = resolve(evidenceDir, `e2e-failure-${Date.now()}.png`);
      await page.screenshot({ path: screenshotPath, fullPage: true });
      rec.push("failure_snapshot", { path: screenshotPath });
    } catch (snapshotError) {
      rec.push("failure_snapshot_failed", {
        error: snapshotError instanceof Error ? snapshotError.message : String(snapshotError)
      });
    }
    throw error;
  } finally {
    // Always persist the observation timeline, even on failure
    rec.save(taskId || "unknown");
  }
});