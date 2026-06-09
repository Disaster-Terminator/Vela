import { expect, test } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { execSync } from "node:child_process";
import {
  answerVisibleQuestionWithFirstOption,
  approveVisiblePermissionOnce,
  createPrFromVisibleButton,
  submitPrefilledOpenCodePrompt
} from "./live-pr-harness";

const shellBaseUrl = process.env.VELA_OPENCODE_SHELL_URL ?? "http://127.0.0.1:5174";

const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const apiBaseUrl = process.env.VELA_API_BASE_URL ?? "http://127.0.0.1:8787";
const worktreeRoot = process.env.VELA_WORKTREE_ROOT ?? resolve(import.meta.dirname, "../../../.vela-worktrees");
const evidenceDir = process.env.VELA_EVIDENCE_DIR ?? resolve(import.meta.dirname, "../../../.vela-live-runs/current/evidence");
const liveRunStatusPath = process.env.VELA_LIVE_RUN_ROOT ? resolve(process.env.VELA_LIVE_RUN_ROOT, "status.json") : undefined;
const taskTimeoutMs = Number.parseInt(process.env.VELA_E2E_TASK_TIMEOUT_MS ?? "2700000", 10);
const stageStuckMs = Number.parseInt(process.env.VELA_E2E_STAGE_STUCK_MS ?? "360000", 10);
const composerIdleMs = Number.parseInt(process.env.VELA_E2E_COMPOSER_IDLE_MS ?? "180000", 10);
const wizardCloseMs = Number.parseInt(process.env.VELA_E2E_WIZARD_CLOSE_MS ?? "30000", 10);

const requirement =
  `Article 增加 status 枚举（draft/published），编辑器新增"保存草稿"，列表默认过滤 draft，个人主页增加 Drafts Tab`;

type Snapshot = {
  task?: { id: string; stage: string; title?: string };
  repair?: { reason?: string; message?: string };
  pr?: { status?: string; url?: string | null };
  shellTarget?: { href?: string; sessionBound?: boolean };
};

type OpenCodeSessionActivity = {
  sessionId: string;
  provider?: string;
  model?: string;
  updatedAt?: string;
  tokens?: { input?: number; output?: number; reasoning?: number };
  cost?: number;
  active: boolean;
};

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
    { name: "api", url: `${apiBaseUrl.replace(/\/+$/, "")}/api/runtime/status` },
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

function readTextIfExists(path: string): string | undefined {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  } catch {
    return undefined;
  }
}

function patchLiveRunStatus(patch: Record<string, unknown>) {
  if (!liveRunStatusPath || !existsSync(liveRunStatusPath)) return;
  try {
    const current = JSON.parse(readFileSync(liveRunStatusPath, "utf8"));
    const liveResult = current.liveResult && typeof current.liveResult === "object" ? current.liveResult : {};
    writeFileSync(
      liveRunStatusPath,
      JSON.stringify(
        {
          ...current,
          liveResult: {
            ...liveResult,
            ...patch
          },
          updatedAt: new Date().toISOString()
        },
        null,
        2
      ) + "\n"
    );
  } catch {
    // The recorder still persists evidence even if the optional live manifest is unavailable.
  }
}

async function bringHeadedWindowToFront(page: import("@playwright/test").Page, rec: Recorder, context: string) {
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.bringToFront();
    rec.push("headed_window_fronted", { context, url: page.url() });
  } catch (error) {
    rec.push("headed_window_front_failed", {
      context,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

async function openCodeSessionActivity(snapshot: Snapshot): Promise<OpenCodeSessionActivity | undefined> {
  const target = snapshot.shellTarget?.href;
  if (!target || !snapshot.shellTarget?.sessionBound) return undefined;
  const url = new URL(target, shellBaseUrl);
  const sessionId = url.pathname.match(/\/session\/([^/?#]+)/)?.[1];
  const serverUrl = url.searchParams.get("server_url");
  if (!sessionId || !serverUrl) return undefined;

  try {
    const session = await fetchJson<{
      id?: string;
      model?: { id?: string; providerID?: string };
      cost?: number;
      tokens?: { input?: number; output?: number; reasoning?: number };
      time?: { updated?: number };
    }>(`${serverUrl.replace(/\/+$/, "")}/session/${encodeURIComponent(sessionId)}`, { signal: AbortSignal.timeout(2500) });
    const updatedAt = typeof session.time?.updated === "number" ? new Date(session.time.updated).toISOString() : undefined;
    const active =
      typeof session.time?.updated === "number"
        ? Date.now() - session.time.updated < stageStuckMs
        : Boolean(session.tokens && Object.values(session.tokens).some((value) => typeof value === "number" && value > 0));
    return {
      sessionId: session.id ?? sessionId,
      provider: session.model?.providerID,
      model: session.model?.id,
      updatedAt,
      tokens: session.tokens,
      cost: session.cost,
      active
    };
  } catch (error) {
    return {
      sessionId,
      active: false,
      updatedAt: undefined,
      model: undefined,
      provider: undefined
    };
  }
}

function openCodeActivityKey(activity: OpenCodeSessionActivity | undefined): string {
  if (!activity) return "";
  return [
    activity.sessionId,
    activity.updatedAt ?? "",
    activity.tokens?.input ?? 0,
    activity.tokens?.output ?? 0,
    activity.tokens?.reasoning ?? 0,
    activity.cost ?? 0
  ].join(":");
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

test.setTimeout(taskTimeoutMs + 60_000);
test.slow();

test.skip(!process.env.VELA_E2E, "set VELA_E2E=1 to run. Requires pnpm dev.");

test("Live PR acceptance creates a PR through visible Vela controls", async ({ page }) => {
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
    await bringHeadedWindowToFront(page, rec, "home_loaded");
    await expect(page.locator("[data-home-composer]")).toBeVisible({ timeout: 10_000 });
    const requirementInput = page.getByRole("textbox", { name: "描述任务" });
    await requirementInput.fill(requirement);
    const submitTask = page.getByRole("button", { name: /开始任务|发送/ }).first();
    if (await submitTask.isVisible({ timeout: 1000 }).catch(() => false)) {
      await submitTask.click();
    } else {
      await requirementInput.press("Enter");
    }
    rec.push("task_submitted");

    // 2. Get taskId
    await page.waitForURL(/\/tasks\/([a-f0-9-]+)/, { timeout: 15_000 });
    taskId = page.url().match(/\/tasks\/([a-f0-9-]+)/)?.[1] ?? "";
    if (!taskId) throw new Error("Could not extract taskId");
    lastTaskId = taskId;
    rec.push("task_id_captured", { taskId });
    patchLiveRunStatus({
      taskId,
      stage: "submitted",
      browserUrl: page.url(),
      evidenceTimelinePath: resolve(evidenceDir, `e2e-${taskId}.json`)
    });
    console.log(`[E2E] taskId=${taskId}`);

    await page.waitForURL((url) => url.origin === new URL(shellBaseUrl).origin, { timeout: 60_000 });
    await bringHeadedWindowToFront(page, rec, "opencode_shell_loaded");
    await expect(page.locator('[data-action="vela-home"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("[data-vela-task-metadata]")).toContainText(`trace ${taskId.slice(0, 8)}`);
    await expect(page.locator("[data-vela-task-metadata]")).toHaveAttribute("title", new RegExp(taskId));
    await expect(page.getByText("产物").first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('button[aria-label="Go back"], button[aria-label="Go forward"], button[aria-label="后退"], button[aria-label="前进"]')).toHaveCount(0);
    rec.push("opencode_shell_chrome_verified", { taskId, url: page.url() });
    const promptSubmitted = await submitPrefilledOpenCodePrompt(page, rec);
    expect(promptSubmitted).toBe(true);

    // 3. Question/permission automation in OpenCode Shell or Vela Web.
    async function handleQuestionWizard(mode: "clarifying" | "plan-ready" = "plan-ready"): Promise<boolean> {
      if (!(await isPageAlive())) return false;
      return answerVisibleQuestionWithFirstOption(page, rec, mode);
    }

    async function handlePermissionRequest(): Promise<boolean> {
      if (!(await isPageAlive())) return false;
      return approveVisiblePermissionOnce(page, rec);
    }

    // 4b. The main loop answers the native Vela post-plan question.

    // 5. State machine: poll stage and react appropriately
    let planQuestionAnswered = false;
    let planReadySince: number | undefined;
    let lastStageChange = Date.now();
    let lastVisibleActivity = Date.now(); // timestamp of last agent message change
    let lastActiveMessageCount = 0;
    let lastOpenCodeActivityKey = "";
    let lastHealthCheck = 0;
    let apiConsecutiveFailures = 0;
    const terminal = new Set(["failed", "cancelled"]);
    const done = new Set(["pr_ready", "pr_created"]);

    while (Date.now() - rec.start < taskTimeoutMs) {
      // 5a. Handle visible clarifying questions on every iteration. Vela plan
      // decision questions are answered only after the API has projected plan_ready.
      await handleQuestionWizard("clarifying");
      await handlePermissionRequest();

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
            `Inspect dev-runtime logs and .opencode/vela/xdg/data/opencode/log/ for the root cause.`
          );
        }
        await page.waitForTimeout(2000);
        continue;
      }
      const sessionActivity = await openCodeSessionActivity(snap);
      if (sessionActivity) {
        patchLiveRunStatus({ opencodeSession: sessionActivity });
        const activityKey = openCodeActivityKey(sessionActivity);
        if (activityKey && activityKey !== lastOpenCodeActivityKey) {
          lastOpenCodeActivityKey = activityKey;
          lastVisibleActivity = Date.now();
          lastStageChange = Date.now();
          rec.push("opencode_session_active", {
            sessionId: sessionActivity.sessionId,
            model: sessionActivity.model,
            provider: sessionActivity.provider,
            updatedAt: sessionActivity.updatedAt,
            tokens: sessionActivity.tokens,
            active: sessionActivity.active
          });
        }
      }
      const stage = snap.task?.stage ?? "unknown";
      if (stage !== lastStage) {
        rec.push("stage_changed", { from: lastStage, to: stage });
        patchLiveRunStatus({ taskId, stage, browserUrl: page.url(), ...(sessionActivity ? { opencodeSession: sessionActivity } : {}) });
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
            opencodeSession: sessionActivity,
            lastMessage: lastMessageText.slice(0, 500)
          });
          throw new Error(
            `Stage ${stage} unchanged AND no new agent messages for >${stageStuckMs / 1000}s. ` +
            `Last visible message: "${lastMessageText.slice(0, 200)}". ` +
            `Inspect .opencode/vela/xdg/data/opencode/log/ for runtime logs.`
          );
        }
      }

      if (terminal.has(stage)) throw new Error(`Terminal: ${stage}`);
      if (done.has(stage)) break;

      // 5c. Plan is ready — answer the native post-plan question. Vela observes
      //     the question reply and projects the same Pilot session into execution.
      if (stage === "plan_ready" || stage === "waiting_user") {
        if (planReadySince === undefined) {
          planReadySince = Date.now();
          rec.push("plan_ready_observed");
        }

        if (!planQuestionAnswered) {
          planQuestionAnswered = await handleQuestionWizard("plan-ready");
          if (planQuestionAnswered) {
            rec.push("plan_question_answered");
            continue;
          }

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
              `Could not answer Vela plan question ${composerIdleMs / 1000}s after plan_ready. ` +
              `Last visible message: "${lastMessage}". ` +
              `Question wizard did not complete. ` +
              `Inspect .opencode/vela/xdg/data/opencode/log/ for runtime logs.`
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
    let final = await fetchJson<Snapshot>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`);
    rec.push("task_completed", { stage: final.task?.stage });
    patchLiveRunStatus({ taskId, stage: final.task?.stage ?? "unknown", prUrl: final.pr?.url ?? null });
    if (final.task?.stage !== "pr_ready" && final.task?.stage !== "pr_created") {
      const worktreeDir = resolve(worktreeRoot, taskId);
      const verificationStatusPath = resolve(worktreeDir, ".vela/verification-status.json");
      const prHandoffPath = resolve(worktreeDir, ".vela/pr.md");
      const finalSessionActivity = await openCodeSessionActivity(final);
      const event = finalSessionActivity?.active ? "agent_still_active_timeout" : "terminal_stage_not_pr_ready";
      rec.push(event, {
        stage: final.task?.stage,
        repair: final.repair,
        opencodeSession: finalSessionActivity,
        taskTimeoutMs,
        verificationStatus: readTextIfExists(verificationStatusPath)?.slice(0, 2000),
        prHandoffExists: existsSync(prHandoffPath),
        prHandoffPath
      });
      if (finalSessionActivity?.active) {
        throw new Error(
          `Live PR acceptance reached ${taskTimeoutMs / 1000}s while OpenCode session is still active; ` +
          `current stage is ${final.task?.stage ?? "unknown"}. This is not a terminal Vela delivery failure. ` +
          `Increase VELA_E2E_TASK_TIMEOUT_MS or inspect the headed browser/status view for current agent progress.`
        );
      }
    }
    expect(final.task?.stage).toMatch(/^(pr_ready|pr_created)$/);

    // 7. Navigate to Vela Web delivery report and create the PR from the visible button.
    if (await isPageAlive()) {
      await page.goto(`${webBaseUrl}/tasks/${taskId}`);
      await bringHeadedWindowToFront(page, rec, "delivery_report_loaded");
      await expect(page.locator("[data-delivery-report]")).toBeVisible({ timeout: 15_000 });
      rec.push("delivery_report_visible");
      if (final.task?.stage === "pr_ready") {
        const clicked = await createPrFromVisibleButton(page, rec);
        expect(clicked).toBe(true);
        final = await fetchJson<Snapshot>(`${apiBaseUrl}/api/tasks/${taskId}/snapshot`);
        rec.push("pr_created_observed", { stage: final.task?.stage });
        patchLiveRunStatus({ taskId, stage: final.task?.stage ?? "unknown", prUrl: final.pr?.url ?? null, browserUrl: page.url() });
        expect(final.task?.stage).toBe("pr_created");
        await expect(page.locator('[data-action="view-pr"]')).toBeVisible({ timeout: 30_000 });
      }
    } else {
      rec.push("delivery_report_skipped", { reason: "page lost" });
    }

    // 8. Post-mortem transcript analysis
    const worktreeDir = resolve(worktreeRoot, taskId);
    const planPath = resolve(worktreeDir, ".vela/plan.md");
    expect(existsSync(planPath)).toBe(true);
    rec.push("plan_file_exists", { path: planPath });

    const interactionsPath = resolve(worktreeDir, ".vela/interactions.jsonl");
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
    patchLiveRunStatus({ taskId: taskId || undefined, stage: lastStage, error: message, browserUrl: page.url() });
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
