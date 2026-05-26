import { expect, test, type Page } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const now = "2026-05-24T00:00:00.000Z";

function taskList(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `scroll-home-${index + 1}`,
    title: `Scroll boundary task ${index + 1}`,
    stage: index % 2 === 0 ? "executing" : "pr_ready",
    createdAt: now,
    updatedAt: now,
    archivedAt: null
  }));
}

function transcriptEvents(count: number, stage = "executing") {
  return Array.from({ length: count }, (_, index) => ({
    id: `event-${index + 1}`,
    type: "message_received",
    stage,
    payload: {
      role: index === 0 ? "user" : "assistant",
      message:
        index === 0
          ? "Audit split panel visual check"
          : `Implementation note ${index}: keep enough transcript content to force scrolling without changing task chrome.`
    }
  }));
}

async function installTaskSnapshotRoutes(page: Page, taskId: string, snapshot: Record<string, unknown>) {
  await page.route(`**/api/tasks/${taskId}/snapshot`, async (route) => {
    await route.fulfill({ json: snapshot });
  });

  await page.route(`**/api/tasks/${taskId}/stream?live=1`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": scroll boundary fixture\n\n"
    });
  });
}

test("home keeps the prompt shell fixed while the task list scrolls", async ({ page }) => {
  await page.route("**/api/tasks**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === "/api/tasks") {
      await route.fulfill({ json: { tasks: taskList(36), total: 36 } });
      return;
    }
    await route.fallback();
  });

  await page.goto(appBaseUrl);
  await page.setViewportSize({ width: 1440, height: 820 });
  await expect(page.getByRole("link", { name: /^Scroll boundary task 1\b/ })).toBeVisible();

  const topnav = page.locator(".home-topnav");
  const composer = page.locator(".home-composer-sticky");
  const firstTop = await topnav.boundingBox();
  const firstComposerTop = await composer.boundingBox();

  await page.evaluate(() => window.scrollTo(0, 700));
  await expect(page.getByRole("link", { name: /^Scroll boundary task 20\b/ })).toBeVisible();

  const scrolledTop = await topnav.boundingBox();
  const scrolledComposerTop = await composer.boundingBox();
  expect(Math.round(scrolledTop?.y ?? -1)).toBe(Math.round(firstTop?.y ?? -2));
  expect(Math.round(scrolledComposerTop?.y ?? -1)).toBeGreaterThanOrEqual(48);
  expect(Math.round(scrolledComposerTop?.y ?? -1)).toBeLessThanOrEqual(Math.round(firstComposerTop?.y ?? 200));
});

test("running single-pane task keeps the topbar and composer fixed while transcript content scrolls", async ({ page }) => {
  const taskId = "scroll-single-fixture";
  await installTaskSnapshotRoutes(page, taskId, {
    task: {
      id: taskId,
      title: "Single-pane scroll boundary visual check",
      stage: "executing",
      createdAt: now,
      updatedAt: now
    },
    artifacts: [],
    events: transcriptEvents(54),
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
      status: "running",
      worktree: { branch: "task/scroll-single-fixture" },
      controls: { canSteer: true, canStop: true, canCreatePr: false }
    }
  });

  await page.goto(`${appBaseUrl}/tasks/${taskId}`);
  await page.setViewportSize({ width: 1440, height: 820 });

  const topbar = page.locator(".task-topbar");
  const transcriptScroll = page.locator('[data-task-transcript-scroll="true"]');
  const liveLog = page.locator('[data-runtime-live-log="true"]');
  const composer = page.locator('[data-task-composer-dock="true"]');
  await expect(transcriptScroll).toBeVisible();
  await expect(liveLog).toBeVisible();
  await expect(page.locator('[data-review-panel="open"]')).toHaveCount(0);
  await expect(composer).toBeVisible();

  const topbarBefore = await topbar.boundingBox();
  const composerBefore = await composer.boundingBox();
  await transcriptScroll.evaluate((element) => {
    element.scrollTop = 900;
  });
  await expect(page.getByText("Implementation note 45")).toBeVisible();

  const topbarAfter = await topbar.boundingBox();
  const composerAfter = await composer.boundingBox();
  const scrollTop = await transcriptScroll.evaluate((element) => element.scrollTop);
  expect(scrollTop).toBeGreaterThan(300);
  expect(Math.round(topbarAfter?.y ?? -1)).toBe(Math.round(topbarBefore?.y ?? -2));
  expect(Math.round(composerAfter?.y ?? -1)).toBe(Math.round(composerBefore?.y ?? -2));
});

test("running task transcript starts pinned to the newest event", async ({ page }) => {
  const taskId = "scroll-newest-fixture";
  await installTaskSnapshotRoutes(page, taskId, {
    task: {
      id: taskId,
      title: "Newest event scroll check",
      stage: "executing",
      createdAt: now,
      updatedAt: now
    },
    artifacts: [],
    events: transcriptEvents(64),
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
      status: "running",
      worktree: { branch: "task/scroll-newest-fixture" },
      controls: { canSteer: true, canStop: true, canCreatePr: false }
    }
  });

  await page.goto(`${appBaseUrl}/tasks/${taskId}`);
  await page.setViewportSize({ width: 1440, height: 820 });

  const transcriptScroll = page.locator('[data-task-transcript-scroll="true"]');
  await expect(page.getByText("Implementation note 63")).toBeVisible();
  await expect
    .poll(() =>
      transcriptScroll.evaluate((element) => ({
        scrollTop: element.scrollTop,
        distanceFromBottom: element.scrollHeight - element.clientHeight - element.scrollTop
      }))
    )
    .toMatchObject({ scrollTop: expect.any(Number), distanceFromBottom: expect.any(Number) });
  const position = await transcriptScroll.evaluate((element) => ({
    scrollTop: element.scrollTop,
    distanceFromBottom: element.scrollHeight - element.clientHeight - element.scrollTop
  }));
  expect(position.scrollTop).toBeGreaterThan(200);
  expect(position.distanceFromBottom).toBeLessThan(8);
});

test("split task page gives the transcript and review panel independent scroll regions", async ({ page }) => {
  const taskId = "scroll-split-fixture";
  const diffLines = Array.from({ length: 90 }, (_, index) => `+export const line${index} = ${index};`).join("\n");
  await installTaskSnapshotRoutes(page, taskId, {
    task: {
      id: taskId,
      title: "Completed split panel visual check",
      stage: "pr_ready",
      createdAt: now,
      updatedAt: now
    },
    artifacts: [
      { id: "artifact-change-1", kind: "change_artifact", status: "approved", version: 1 },
      { id: "artifact-verify-1", kind: "verify_report", status: "approved", version: 1 }
    ],
    events: transcriptEvents(42),
    permissions: [],
    diff: {
      files: ["src/routes/article.tsx"],
      unifiedDiff: `diff --git a/src/routes/article.tsx b/src/routes/article.tsx\n${diffLines}`,
      source: "change_artifact"
    },
    logs: {
      lines: Array.from({ length: 80 }, (_, index) => `pnpm test line ${index}: passed`)
    },
    controls: {
      canAcceptPlan: false,
      canRun: false,
      canStop: false,
      canVerify: true,
      canRetry: false,
      canCreatePr: true
    },
    pr: { status: "ready", url: null },
    runtime: {
      status: "completed",
      worktree: { branch: "task/scroll-split-fixture" },
      controls: { canSteer: true, canStop: false, canCreatePr: true }
    }
  });

  await page.goto(`${appBaseUrl}/tasks/${taskId}`);
  await page.setViewportSize({ width: 1440, height: 820 });
  await expect(page.locator('[data-task-resizable-split="true"]')).toBeVisible();

  const transcriptScroll = page.locator('[data-task-transcript-scroll="true"]');
  const reviewPanel = page.locator('[data-review-panel="open"]');
  const reviewTabs = page.locator(".review-tabs");
  const tabsBefore = await reviewTabs.boundingBox();

  await transcriptScroll.evaluate((element) => {
    element.scrollTop = 700;
  });
  expect(await transcriptScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
  expect(await reviewPanel.evaluate((element) => element.scrollTop)).toBe(0);

  await reviewPanel.evaluate((element) => {
    element.scrollTop = 900;
  });
  expect(await reviewPanel.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
  expect(await transcriptScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);

  const tabsAfter = await reviewTabs.boundingBox();
  expect(Math.round(tabsAfter?.y ?? -1)).toBe(Math.round(tabsBefore?.y ?? -2));
});
