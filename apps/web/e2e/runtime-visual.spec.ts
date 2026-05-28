import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const now = "2026-05-28T00:00:00.000Z";
const evidenceDir = resolve(process.cwd(), "../../.omo/evidence/visual");

async function installTaskSnapshotRoutes(page: Page, taskId: string, snapshot: Record<string, unknown>) {
  await page.route(`**/api/tasks/${taskId}/snapshot`, async (route) => {
    await route.fulfill({ json: snapshot });
  });

  await page.route(`**/api/tasks/${taskId}/stream?live=1`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": runtime visual fixture\n\n"
    });
  });
}

test("running task presents readable tool activity with command details", async ({ page }) => {
  const taskId = "runtime-visual-running";
  await installTaskSnapshotRoutes(page, taskId, {
    task: {
      id: taskId,
      title: "把 Popular Tags 侧边栏前 5 个标签加上高亮标记。",
      stage: "executing",
      createdAt: now,
      updatedAt: now
    },
    artifacts: [],
    events: [
      {
        id: "event-user",
        taskId,
        type: "message_received",
        stage: "created",
        createdAt: now,
        payload: { role: "user", message: "把 Popular Tags 侧边栏前 5 个标签加上高亮标记。" }
      },
      {
        id: "event-thinking",
        taskId,
        type: "runtime_event",
        stage: "executing",
        createdAt: now,
        payload: {
          subtype: "transcript.thinking",
          message: "Let me understand the current code and list implementation steps."
        }
      },
      {
        id: "event-read",
        taskId,
        type: "runtime_event",
        stage: "executing",
        createdAt: now,
        payload: {
          subtype: "runtime.tool.completed",
          tool: "read",
          command: "sed -n '1,160p' frontend/src/components/PopularTags/PopularTags.jsx",
          filePath: "frontend/src/components/PopularTags/PopularTags.jsx",
          status: "completed"
        }
      },
      {
        id: "event-shell",
        taskId,
        type: "runtime_event",
        stage: "executing",
        createdAt: now,
        payload: {
          subtype: "runtime.tool.started",
          tool: "shell",
          command: "npm run build -w frontend",
          status: "running"
        }
      }
    ],
    permissions: [],
    controls: {
      canAcceptPlan: false,
      canRun: false,
      canStop: true,
      canVerify: false,
      canRetry: false,
      canCreatePr: false
    },
    pr: { status: "not_ready", url: null },
    runtime: {
      status: "executing",
      worktree: { branch: "task/runtime-visual-running" },
      controls: { canSteer: true, canStop: true, canCreatePr: false }
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${appBaseUrl}/tasks/${taskId}`);

  await expect(page.locator('[data-ai-event-card="tool"]').first()).toBeVisible();
  await expect(page.getByText("读取", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("终端", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Read")).toHaveCount(0);
  await expect(page.getByText("Shell")).toHaveCount(0);
  await expect(page.getByText("frontend/src/components/PopularTags/PopularTags.jsx")).toBeVisible();
  await expect(page.getByText("npm run build -w frontend")).toBeVisible();
  await expect(page.getByText("Let me understand the current code")).toHaveCount(0);

  mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: resolve(evidenceDir, "runtime-running.png"), fullPage: true });
});

test("completed logs render as an activity feed instead of raw log cards", async ({ page }) => {
  const taskId = "runtime-visual-logs";
  await installTaskSnapshotRoutes(page, taskId, {
    task: {
      id: taskId,
      title: "把 Popular Tags 侧边栏前 5 个标签加上高亮标记。",
      stage: "failed",
      createdAt: now,
      updatedAt: now
    },
    artifacts: [],
    events: [],
    permissions: [],
    controls: {
      canAcceptPlan: false,
      canRun: false,
      canStop: false,
      canVerify: false,
      canRetry: true,
      canCreatePr: false
    },
    pr: { status: "not_ready", url: null },
    diff: { unified: "", files: [] },
    logs: { lines: ["runtime.tool.completed read sed -n '1,160p' frontend/src/components/PopularTags/PopularTags.jsx"] },
    runtimeTimeline: [
      {
        id: "timeline-read",
        kind: "tool",
        title: "sed -n '1,160p' frontend/src/components/PopularTags/PopularTags.jsx",
        operationKey: "tool-read",
        tool: "read",
        filePath: "frontend/src/components/PopularTags/PopularTags.jsx",
        status: "completed",
        stage: "executing",
        createdAt: now
      },
      {
        id: "timeline-shell-started",
        kind: "tool",
        title: "npm run build -w frontend",
        operationKey: "tool-shell",
        tool: "bash",
        command: "npm run build -w frontend",
        status: "running",
        stage: "executing",
        createdAt: now
      },
      {
        id: "timeline-shell-completed",
        kind: "tool",
        title: "npm run build -w frontend",
        operationKey: "tool-shell",
        tool: "bash",
        command: "npm run build -w frontend",
        structured: { exitCode: 0 },
        content: [{ type: "text", text: "Build succeeded" }],
        status: "completed",
        stage: "executing",
        createdAt: now
      },
      {
        id: "timeline-edit",
        kind: "tool",
        title: "TagButton.jsx",
        operationKey: "tool-edit",
        tool: "edit",
        filePath: "frontend/src/components/PopularTags/TagButton.jsx",
        structured: {
          diff: "@@ -1,3 +1,3 @@\n-<button>\n+<button className=\"tag-highlight\">"
        },
        status: "completed",
        stage: "executing",
        createdAt: now
      },
      {
        id: "timeline-thinking",
        kind: "thinking",
        title: "Thinking",
        body: "Let me understand the current code before editing.",
        stage: "executing",
        createdAt: now
      },
      {
        id: "timeline-error",
        kind: "error",
        title: "构建失败",
        body: "CSS duplicate selectors were reported by the build.",
        stage: "failed",
        createdAt: now
      }
    ]
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${appBaseUrl}/tasks/${taskId}`);

  await expect(page.locator(".runtime-operation").first()).toBeVisible();
  await expect(page.getByText("失败", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("读取", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("终端", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Build succeeded")).toBeVisible();
  await expect(page.getByText("编辑", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Read")).toHaveCount(0);
  await expect(page.getByText("Shell")).toHaveCount(0);
  await expect(page.getByText("Edit")).toHaveCount(0);
  await expect(page.getByText("+<button className=\"tag-highlight\">")).toBeVisible();
  await expect(page.getByText("frontend/src/components/PopularTags/PopularTags.jsx")).toBeVisible();
  await expect(page.getByText("sed -n")).toHaveCount(0);
  await expect(page.getByText("已执行")).toHaveCount(0);
  await expect(page.getByText("Thinking")).toHaveCount(0);
  await expect(page.getByText("Let me understand the current code")).toHaveCount(0);
  await expect(page.getByText("Build failed")).toHaveCount(0);

  mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: resolve(evidenceDir, "runtime-logs.png"), fullPage: true });
});
