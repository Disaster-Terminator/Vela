import { expect, test, type Page } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const activeTask = {
  id: "active-task-fixture",
  title: "Active task fixture",
  stage: "created",
  createdAt: "2026-05-24T00:00:00.000Z",
  updatedAt: "2026-05-24T00:00:00.000Z",
  archivedAt: null
};
const archivedTask = {
  id: "archived-task-fixture",
  title: "Archived task fixture",
  stage: "pr_created",
  createdAt: "2026-05-23T00:00:00.000Z",
  updatedAt: "2026-05-24T00:00:00.000Z",
  archivedAt: "2026-05-24T00:00:00.000Z"
};

async function installTaskListRoutes(page: Page) {
  const requestedTaskListUrls: string[] = [];
  const archiveRequests: string[] = [];
  const unarchiveRequests: string[] = [];
  const deleteRequests: string[] = [];
  let archived = false;
  let deleted = false;

  await page.route("**/api/tasks**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() !== "GET" || url.pathname !== "/api/tasks") {
      await route.fallback();
      return;
    }

    requestedTaskListUrls.push(`${url.pathname}${url.search}`);
    if (url.searchParams.get("view") === "archived") {
      await route.fulfill({ json: { tasks: archived && !deleted ? [archivedTask] : [] } });
      return;
    }

    await route.fulfill({ json: { tasks: archived || deleted ? [] : [activeTask] } });
  });

  await page.route(`**/api/tasks/${activeTask.id}/archive`, async (route) => {
    archiveRequests.push(route.request().url());
    await new Promise((resolve) => setTimeout(resolve, 150));
    archived = true;
    await route.fulfill({ json: { task: archivedTask } });
  });

  await page.route(`**/api/tasks/${archivedTask.id}/unarchive`, async (route) => {
    unarchiveRequests.push(route.request().url());
    archived = false;
    await route.fulfill({ json: { task: activeTask } });
  });

  await page.route(`**/api/tasks/${archivedTask.id}`, async (route) => {
    if (route.request().method() !== "DELETE") {
      await route.fallback();
      return;
    }
    deleteRequests.push(route.request().url());
    deleted = true;
    archived = false;
    await route.fulfill({ status: 204, body: "" });
  });

  return { archiveRequests, deleteRequests, requestedTaskListUrls, unarchiveRequests };
}

test("home task and archive tabs request and render separate task views", async ({ page }) => {
  const routes = await installTaskListRoutes(page);

  await page.goto(appBaseUrl);
  await expect(page.getByText(activeTask.title)).toBeVisible();
  await expect(page.getByText(archivedTask.title)).toHaveCount(0);

  const archiveButton = page.getByRole("button", { name: "归档任务" });
  await archiveButton.dblclick();
  await expect(page.getByText(activeTask.title)).toHaveCount(0);
  expect(routes.archiveRequests).toHaveLength(1);

  await page.getByRole("button", { name: "归档" }).click();
  await expect(page.getByText(archivedTask.title)).toBeVisible();
  await expect(page.getByText(activeTask.title)).toHaveCount(0);

  await page.getByRole("button", { name: "取消归档" }).click();
  await expect(page.getByText(archivedTask.title)).toHaveCount(0);
  expect(routes.unarchiveRequests).toHaveLength(1);

  await page.getByRole("button", { name: "任务", exact: true }).click();
  await expect(page.getByText(activeTask.title)).toBeVisible();
  await expect(page.getByText(archivedTask.title)).toHaveCount(0);

  expect(routes.requestedTaskListUrls).toContain("/api/tasks?view=active");
  expect(routes.requestedTaskListUrls).toContain("/api/tasks?view=archived");
});

test("archive view can delete an archived task after confirmation", async ({ page }) => {
  const routes = await installTaskListRoutes(page);
  page.on("dialog", async (dialog) => {
    expect(dialog.message()).toContain("删除这个归档任务");
    await dialog.accept();
  });

  await page.goto(appBaseUrl);
  await page.getByRole("button", { name: "归档任务" }).dblclick();
  await expect(page.getByText(activeTask.title)).toHaveCount(0);
  await page.getByRole("button", { name: "归档", exact: true }).click();
  await expect(page.getByText(archivedTask.title)).toBeVisible();

  await page.getByRole("button", { name: "删除归档任务" }).click();
  await expect(page.getByText(archivedTask.title)).toHaveCount(0);
  expect(routes.deleteRequests).toHaveLength(1);
});

test("home task and archive tab state is addressable from the URL", async ({ page }) => {
  const routes = await installTaskListRoutes(page);

  await page.goto(`${appBaseUrl}/?view=archived`);
  await expect(page.getByRole("button", { name: "归档", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("暂无归档任务")).toBeVisible();
  expect(routes.requestedTaskListUrls).toContain("/api/tasks?view=archived");

  await page.getByRole("button", { name: "任务", exact: true }).click();
  await expect(page).toHaveURL(`${appBaseUrl}/`);
  await expect(page.getByRole("button", { name: "任务", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(activeTask.title)).toBeVisible();

  await page.getByRole("button", { name: "归档", exact: true }).click();
  await expect(page).toHaveURL(`${appBaseUrl}/?view=archived`);
});
