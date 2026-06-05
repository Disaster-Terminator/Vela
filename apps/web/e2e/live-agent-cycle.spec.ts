import { expect, test } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { execSync } from "node:child_process";

const shellBaseUrl = process.env.VELA_OPENCODE_SHELL_URL ?? "http://127.0.0.1:5174";

const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const apiBaseUrl = process.env.VELA_API_BASE_URL ?? "http://127.0.0.1:8787";
const worktreeRoot = process.env.VELA_WORKTREE_ROOT ?? resolve(import.meta.dirname, "../../../.vela/tasks");
const evidenceDir = process.env.VELA_EVIDENCE_DIR ?? resolve(import.meta.dirname, "../../../.vela/evidence");
const stageStuckMs = Number.parseInt(process.env.VELA_E2E_STAGE_STUCK_MS ?? "360000", 10);
const composerIdleMs = Number.parseInt(process.env.VELA_E2E_COMPOSER_IDLE_MS ?? "180000", 10);
const wizardCloseMs = Number.parseInt(process.env.VELA_E2E_WIZARD_CLOSE_MS ?? "30000", 10);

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

// Health check: which Vela services are reachable right now?
async function checkHealth(): Promise<Record<string, { ok: boolean; latencyMs: number; status?: number; error?: string }>> {
  const endpoints = [
    { name: "web", url: webBaseUrl },
    { name: "api", url: apiBaseUrl },
    { name: "opencode_shell", url: shellBaseUrl }
  ];
  const results: Record<string, { ok: boolean; latencyMs: number; status?: number; error?: string }> = {};
  await Promise.all(
    endpoints.map(async ({ name, url }) => {
      const start = Date.now();
      try {
        const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(2000) });
        results[name] = {
          ok: res.ok,
          latencyMs: Date.now() - start,
          status: res.status
        };
      } catch (error) {
        results[name] = {
          ok: false,
          latencyMs: Date.now() - start,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    })
  );
  return results;
}

// Process snapshot: what is currently running? Helps diagnose who died.
// Use +etime (ascending) so the newest processes (dev-runtime, playwright) come first.
function snapshotProcesses(): string {
  try {
    return execSync(
      "ps -eo pid,ppid,etime,stat,cmd --sort=+etime 2>/dev/null | grep -E 'dev-runtime|vite|playwright|chromium|@vela/api' | head -30 || echo 'no matching processes'",
      { encoding: "utf8", timeout: 3000 }
    );
  } catch (error) {
    return `ps snapshot failed: ${error instanceof Error ? error.message : String(error)}`;
  }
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

test("legacy plan/build E2E agent cycle with state machine", async ({ page }) => {
  const rec = new Recorder();
  rec.push("test_started", { requirement });
  lastRecorder = rec;
  let taskId = "";
  lastTaskId = taskId;
  let lastStage = "unknown";
  let pageLost = false;
  async function isPageAlive(): Promise<boolean> {
    if (pageLost) return false;
    try {
      await page.evaluate(() => 1, { timeout: 1500 });
      return true;
    } catch (probeError) {
      pageLost = true;
      rec.push("page_lost", {
        error: probeError instanceof Error ? probeError.message : String(probeError),
        url: page.url()
      });
      return false;
    }
  }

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
    lastTaskId = taskId;
    rec.push("task_id_captured", { taskId });
    console.log(`[E2E] taskId=${taskId}`);

    // 3. Question wizard in OpenCode Shell
    // Multi-tab wizard: walk through each tab, click first option, click Next/Submit.
    // Returns true only after the wizard actually closes (i.e., the reply was processed).
    // Returns false if the wizard is stuck — caller should fail-fast.
    async function handleQuestionWizard(): Promise<boolean> {
      if (!(await isPageAlive())) return false;
      const hasQ = await page.locator('[data-slot="question-option"]').first().isVisible({ timeout: 2000 }).catch(() => false);
      if (!hasQ) return false;
      rec.push("question_wizard_detected");

      const overallDeadline = Date.now() + 20_000;
      while (Date.now() < overallDeadline) {
        // Pick the first option in the current tab
        const opt = page.locator('[data-slot="question-option"]').first();
        const optVisible = await opt.isVisible({ timeout: 1000 }).catch(() => false);
        if (!optVisible) {
          // Wizard disappeared between checks
          rec.push("question_dismissed");
          return true;
        }
        await opt.click();
        rec.push("question_option_clicked");

        // The wizard uses ONE button that is "Next" on intermediate tabs and
        // "Submit" on the last tab (aria-keyshortcuts="Meta+Enter Control+Enter").
        // We cannot tell which it is from aria alone, so we click it and then
        // observe what happens: if the wizard closes within 5s it was Submit;
        // if it stays open it was Next and we must loop back to pick the next tab.
        const actionBtn = page.locator('button[aria-keyshortcuts*="Enter"]').last();
        const actionVisible = await actionBtn.isVisible({ timeout: 2000 }).catch(() => false);
        if (!actionVisible) {
          rec.push("question_no_action_button");
          return false;
        }
        await actionBtn.click();
        rec.push("question_action_clicked");

        // Brief pause then check if wizard closed (Submit) or still open (Next).
        try {
          await page.waitForTimeout(3000);
        } catch (sleepError) {
          await isPageAlive();
          return false;
        }
        const stillThere = await page.locator('[data-slot="question-option"]').first().isVisible({ timeout: 500 }).catch(() => false);
        if (!stillThere) {
          rec.push("question_wizard_closed");
          return true;
        }

        // Wizard still open → action was Next, not Submit. Loop to pick next tab's option.
        rec.push("question_next_tab");
        continue;
      }

      rec.push("question_wizard_overall_timeout");
      return false;
    }

    // 4. Send /build-plan through the OpenCode Shell composer.
    // The composer is a contenteditable <div data-component="prompt-input" role="textbox">,
    // NOT a <textarea>. Use role="textbox" with the placeholder name to find it reliably.
    async function sendBuildPlanInShell(): Promise<boolean> {
      if (!(await isPageAlive())) return false;

      const editor = page.locator('[data-component="prompt-input"][role="textbox"]').last();
      const editorVisible = await editor.isVisible({ timeout: 3000 }).catch(() => false);
      if (!editorVisible) {
        rec.push("build_plan_no_composer");
        return false;
      }

      await editor.click();
      await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
      await page.keyboard.press("Backspace");
      await page.keyboard.type("/build-plan");
      rec.push("typed_slash_command", { command: "/build-plan" });

      const buildPlanCommand = page.locator('[data-slash-id="custom.build-plan"]').first();
      const commandVisible = await buildPlanCommand.isVisible({ timeout: 5000 }).catch(() => false);
      if (!commandVisible) {
        const composerText = await editor.textContent().catch(() => "");
        rec.push("build_plan_command_not_loaded", { composerText });
        return false;
      }
      rec.push("build_plan_command_available");

      await page.keyboard.press("Enter");
      await page.waitForTimeout(250);
      await page.keyboard.press("Enter");
      rec.push("slash_command_submitted_via_composer");
      return true;
    }

    // 4b. The main loop calls handleQuestionWizard() + sendBuildPlanInShell().

    // 5. State machine: poll stage and react appropriately
    let buildPlanSent = false;
    let planReadySince: number | undefined;
    let lastStageChange = Date.now();
    let lastVisibleActivity = Date.now(); // timestamp of last agent message change
    let lastActiveMessageCount = 0;
    let lastHealthCheck = 0;
    let apiConsecutiveFailures = 0;
    const terminal = new Set(["failed", "cancelled"]);
    const done = new Set(["pr_ready", "pr_created"]);

    while (Date.now() - rec.start < 840_000) {
      // 5a. Handle any visible question wizard (clarifying during planning, OR post-plan).
      // This must run on EVERY iteration, regardless of stage — clarifying questions
      // arrive while the agent is still in the "planning" stage.
      await handleQuestionWizard();

      // 5b. Periodic health check (every 30s) — pin down WHEN the API went down
      if (Date.now() - lastHealthCheck > 30_000) {
        rec.push("health_check", await checkHealth());
        lastHealthCheck = Date.now();
      }

      // 5b. Poll current stage; classify failure (network vs HTTP error)
      let snap: Snapshot | undefined;
      try {
        const res = await fetch(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          snap = (await res.json()) as Snapshot;
          apiConsecutiveFailures = 0;
        } else {
          apiConsecutiveFailures += 1;
          rec.push("snapshot_http_error", { status: res.status, consecutive: apiConsecutiveFailures });
        }
      } catch (error) {
        apiConsecutiveFailures += 1;
        rec.push("snapshot_network_error", {
          consecutive: apiConsecutiveFailures,
          error: error instanceof Error ? error.message : String(error)
        });
      }
      if (!snap) {
        // Fail-fast if the API has been unreachable for 3 consecutive polls (≈6s)
        if (apiConsecutiveFailures >= 3) {
          const health = await checkHealth();
          rec.push("api_dead", { consecutive: apiConsecutiveFailures, health });
          throw new Error(
            `Vela API at ${apiBaseUrl} unreachable for ${apiConsecutiveFailures} consecutive polls. ` +
            `dev-runtime may have killed all processes when the API child exited. ` +
            `Inspect dev-runtime logs and .vela/opencode/xdg/data/opencode/log/ for the root cause.`
          );
        }
        await page.waitForTimeout(2000);
        continue;
      }
      const stage = snap.task?.stage ?? "unknown";
      if (stage !== lastStage) {
        rec.push("stage_changed", { from: lastStage, to: stage });
        lastStage = stage;
        lastStageChange = Date.now();
      } else if (Date.now() - lastStageChange > stageStuckMs) {
        // Stage didn't change, but check if the agent is still making visible progress
        // (typing new content into the timeline). If so, reset the stuck timer.
        // If the page is already lost, skip the DOM probe — the API snapshot is the
        // only signal we have, and the stage itself is unchanged so we'd be stuck.
        let currentMessageCount = 0;
        let lastMessageText = "";
        if (await isPageAlive()) {
          try {
            const messages = await page.locator('main [data-message-content], main p').allTextContents();
            currentMessageCount = messages.length;
            lastMessageText = messages.slice(-1)[0] ?? "";
          } catch {
            // ignore
          }
        }
        if (currentMessageCount !== lastActiveMessageCount) {
          lastActiveMessageCount = currentMessageCount;
          lastVisibleActivity = Date.now();
          lastStageChange = Date.now(); // reset stuck timer because agent is still active
          rec.push("agent_active", { stage, messageCount: currentMessageCount });
        } else if (Date.now() - lastVisibleActivity > stageStuckMs) {
          // Truly no activity: stage unchanged AND no new messages
          const health = await checkHealth();
          rec.push("stage_stuck", {
            stage,
            stuckMs: Date.now() - lastStageChange,
            noActivityMs: Date.now() - lastVisibleActivity,
            health,
            lastMessage: lastMessageText.slice(0, 500)
          });
          throw new Error(
            `Stage ${stage} unchanged AND no new agent messages for >${stageStuckMs / 1000}s. ` +
            `Last visible message: "${lastMessageText.slice(0, 200)}". ` +
            `Inspect .vela/opencode/xdg/data/opencode/log/ for runtime logs.`
          );
        }
      }

      if (terminal.has(stage)) throw new Error(`Terminal: ${stage}`);
      if (done.has(stage)) break;

      // 5c. Plan is ready — handle post-plan question, then send /build-plan directly.
      //     No intermediate wait loops (regression source). If it doesn't work now,
      //     the next loop iteration will retry after 2s.
      if (stage === "plan_ready" || stage === "waiting_user") {
        if (planReadySince === undefined) {
          planReadySince = Date.now();
          rec.push("plan_ready_observed");
        }

        if (!buildPlanSent) {
          // Handle any visible question wizard (post-plan confirmation)
          await handleQuestionWizard();

          // Try to send the slash command directly
          const sent = await sendBuildPlanInShell();
          if (sent) {
            buildPlanSent = true;
            rec.push("build_plan_sent");
            continue;
          }

          // Failed to send — fail-fast if stuck too long
          if (Date.now() - planReadySince > composerIdleMs) {
            const waitedMs = Date.now() - planReadySince;
            let lastMessage = "";
            if (await isPageAlive()) {
              try {
                const messages = await page.locator('main [data-message-content], main p').allTextContents();
                lastMessage = messages.slice(-3).join(" | ").slice(0, 500);
              } catch (diagError) { /* ignore */ }
            }
            rec.push("composer_stuck", { waitedMs, lastMessage });
            throw new Error(
              `Could not send /build-plan ${composerIdleMs / 1000}s after plan_ready. ` +
              `Last visible message: "${lastMessage}". ` +
              `Send returned false (composer not ready). ` +
              `Inspect .vela/opencode/xdg/data/opencode/log/ for runtime logs.`
            );
          }
        }
      } else {
        planReadySince = undefined;
      }

      // Plain sleep — guard the page call so a dead renderer doesn't crash the loop.
      try {
        await page.waitForTimeout(2000);
      } catch (sleepError) {
        await isPageAlive();
      }
    }

    // 6. Verify final stage
    const final = await fetchJson<Snapshot>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`);
    rec.push("task_completed", { stage: final.task?.stage });
    expect(final.task?.stage).toMatch(/^pr_/);

    // 7. Navigate to Vela Web delivery report (skip if page died mid-loop)
    if (await isPageAlive()) {
      await page.goto(`${webBaseUrl}/tasks/${taskId}`);
      await expect(page.locator("[data-delivery-report]")).toBeVisible({ timeout: 15_000 });
      rec.push("delivery_report_visible");
    } else {
      rec.push("delivery_report_skipped", { reason: "page lost" });
    }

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
    // Health check + process snapshot help diagnose "browser closed" / "service down" failures
    try {
      rec.push("health_at_failure", await checkHealth());
    } catch (healthError) {
      rec.push("health_check_failed", {
        error: healthError instanceof Error ? healthError.message : String(healthError)
      });
    }
    rec.push("process_snapshot", { output: snapshotProcesses() });
    try {
      const screenshotPath = resolve(evidenceDir, `e2e-failure-${Date.now()}.png`);
      if (!pageLost) {
        await page.screenshot({ path: screenshotPath, fullPage: true });
        rec.push("failure_snapshot", { path: screenshotPath });
      } else {
        rec.push("failure_snapshot_skipped", { reason: "page already lost" });
      }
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

// Persist whatever we've observed so far when the user aborts the run
// (Ctrl+C, Playwright stop, etc.) so we don't have to wait for the
// 15-minute test timeout to find out what was happening. The Recorder
// is captured by closure; this module-level handler runs as long as
// the process is alive.
let lastRecorder: Recorder | undefined;
let lastTaskId = "";
const persistOnInterrupt = (signal: string) => {
  if (!lastRecorder) return;
  lastRecorder.push("interrupted", { signal });
  try {
    lastRecorder.save(lastTaskId || "unknown");
    console.log(`[E2E] Saved observation timeline on ${signal} to ${evidenceDir}/e2e-${lastTaskId || "unknown"}.json`);
  } catch (err) {
    console.error(`[E2E] Failed to save on ${signal}:`, err);
  }
};
process.on("SIGINT", () => {
  persistOnInterrupt("SIGINT");
  process.exit(130);
});
process.on("SIGTERM", () => {
  persistOnInterrupt("SIGTERM");
  process.exit(143);
});
