import { expect, test } from "@playwright/test"

test("OpenCode shell shows a static loading fallback before entry script renders", async ({ page }) => {
  await page.route("**/src/entry.tsx**", async (route) => {
    await route.fulfill({ contentType: "application/javascript", body: "" })
  })

  await page.goto("/", { waitUntil: "domcontentloaded" })

  const loading = page.locator('[data-opencode-initial-loading="true"]')
  await expect(loading).toBeVisible()
  await expect(loading).toHaveAttribute("aria-label", "Opening OpenCode")
  await expect(loading.locator("[data-opencode-initial-loading-spinner]")).toBeVisible()

  const backgroundColor = await loading.evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(backgroundColor).toBe("rgb(15, 15, 16)")
})

test("OpenCode shell keeps generated Tailwind layout utilities", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })
  await page.goto("/", { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => /项目|Projects|Recent projects/.test(document.body.innerText))

  const metrics = await page.evaluate(() => {
    const root = document.querySelector("body > div")
    const titlebar = document.querySelector("header")
    const projectText = [...document.querySelectorAll("body *")].find((element) => /^(项目|Projects|Recent projects)$/.test(element.textContent?.trim() ?? ""))
    const primaryActionText = [...document.querySelectorAll("body *")].find((element) =>
      /^(新建会话|New session|Open project)$/.test(element.textContent?.trim() ?? ""),
    )

    return {
      bodyText: document.body.innerText,
      rootRect: root?.getBoundingClientRect().toJSON() ?? null,
      titlebarRect: titlebar?.getBoundingClientRect().toJSON() ?? null,
      projectRect: projectText?.getBoundingClientRect().toJSON() ?? null,
      primaryActionRect: primaryActionText?.getBoundingClientRect().toJSON() ?? null,
      debugBarCount: document.querySelectorAll("[aria-label='开发性能诊断'], [aria-label='Development performance diagnostics']").length,
      rootClass: root?.className ?? "",
      titlebarClass: titlebar?.className ?? "",
    }
  })
  const cssModule = await page.evaluate(async () => fetch("/src/index.css").then((response) => response.text()))

  expect(metrics.bodyText).toMatch(/项目|Projects|Recent projects/)
  expect(cssModule).toContain(".h-dvh")
  expect(cssModule).toContain(".bg-v2-background-bg-deep")
  expect(metrics.rootClass).toContain("h-dvh")
  expect(metrics.rootRect?.height).toBeGreaterThan(1000)
  expect(metrics.titlebarClass).toContain("h-10")
  expect(metrics.titlebarRect?.height).toBeGreaterThan(36)
  expect(metrics.bodyText).not.toMatch(/\bFPS\b|\bFRAME\b|\bJANK\b|\bLONG\b|\bINP\b|\bCLS\b|\bMEM\b/)
  expect(metrics.debugBarCount).toBe(0)
  await expect(page.locator('[data-opencode-initial-loading="true"]')).toHaveCount(0)
  expect(metrics.projectRect?.x).toBeGreaterThan(200)
  expect(metrics.projectRect?.y).toBeGreaterThan(60)
  expect(metrics.primaryActionRect?.x).toBeGreaterThan(1000)
})

test("Vela task shell hides OpenCode project chrome and keeps a Vela return link", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })
  await page.addInitScript(() => {
    const state = { text: "" }
    Object.defineProperty(window, "__velaClipboard", { value: state })
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          state.text = String(text)
        },
      },
      configurable: true,
    })
  })
  let mainFrameNavigations = 0
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) mainFrameNavigations += 1
  })
  await page.route("http://vela.test/api/tasks/task-1/artifact-gates**", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*" },
        json: { schemaVersion: "vela.artifact_gates_sync.v1", taskId: "task-1", synced: true },
      })
      return
    }
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion: "vela.artifact_gates.v1",
        taskId: "task-1",
        sessionContinuity: "same_primary_session",
        artifactWorkspace: {
          root: ".vela",
          files: {
            plan: ".vela/plan.md",
          },
        },
        gates: [{ kind: "plan", label: "计划", status: "pending", ready: false, required: true }],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-1/artifact-workspace", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion: "vela.artifact_workspace.v1",
        taskId: "task-1",
        sessionContinuity: "same_primary_session",
        root: ".vela",
        files: [
          {
            key: "plan",
            label: "计划",
            path: ".vela/plan.md",
            content: "# 实施计划\n\n- 实现字数统计\n- 运行测试",
          },
        ],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-1/snapshot", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        task: { id: "task-1", stage: "waiting_user" },
        plan: { files: ["frontend/src/routes/Article/Article.jsx"], steps: ["实现字数统计"] },
        blockingInteraction: null,
      },
    })
  })
  await page.goto(
    "/L2hvbWUvcmF5c3Rvcm0vcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZXhhbXBsZQ==/session?vela_task_id=task-1&vela_api_url=http%3A%2F%2Fvela.test&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173",
    {
      waitUntil: "domcontentloaded",
    },
  )

  await expect(page.getByRole("link", { name: "返回 Vela" })).toBeVisible()
  await expect(page.locator("[data-component='sidebar-nav-desktop']")).toHaveCount(0)
  await expect(page.locator("[data-component='sidebar-nav-mobile']")).toHaveCount(0)
  await expect(page.locator("a[href='/'] use[href='#opencode-v2-icon-grid-plus']")).toHaveCount(0)
  await expect(page.locator("a[href='http://127.0.0.1:5173']")).toHaveCount(1)
  await expect(page.locator("[data-vela-trace-id]")).toHaveCount(0)
  await expect(page.locator("[data-vela-task-topbar]")).toBeVisible()
  await expect(page.locator("[data-vela-task-topbar] [data-vela-task-id]")).toHaveText("task-1")
  await expect(page.locator("[data-vela-task-metadata]")).toHaveAttribute("data-vela-task-id", "task-1")
  await expect(page.locator("[data-vela-task-metadata]")).toHaveText("trace task-1")
  await expect(page.locator("[data-vela-task-metadata]")).not.toContainText("ses")
  await expect(page.locator("[data-vela-task-metadata]")).not.toContainText("127.0.0.1")
  await page.locator("[data-vela-task-metadata]").click()
  await expect.poll(() => page.evaluate(() => (window as Window & { __velaClipboard: { text: string } }).__velaClipboard.text)).toBe(
    "vela_trace=task-1",
  )
  await expect(page.locator("[data-vela-task-metadata]")).toHaveText("已复制")
  await expect(page.locator("[data-vela-metadata]")).toHaveCount(0)
  const stableNavigationCount = mainFrameNavigations
  const promptDock = page.locator('[data-component="session-prompt-dock"]')
  await expect(promptDock).toBeVisible()
  const before = await promptDock.boundingBox()
  await page.waitForTimeout(3200)
  const after = await promptDock.boundingBox()
  expect(mainFrameNavigations).toBe(stableNavigationCount)
  expect(after?.x).toBeCloseTo(before?.x ?? 0, 1)
  expect(after?.y).toBeCloseTo(before?.y ?? 0, 1)
  await expect(page.getByRole("button", { name: "执行计划" })).toHaveCount(0)
  await expect(page.locator("[data-vela-gate-rail]")).toHaveCount(0)
})

test("Vela task topbar shows create and view PR actions from task snapshot", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })
  let prCreated = false

  await page.route("http://vela.test/api/tasks/task-pr/artifact-gates**", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion: route.request().method() === "POST" ? "vela.artifact_gates_sync.v1" : "vela.artifact_gates.v1",
        taskId: "task-pr",
        sessionContinuity: "same_primary_session",
        gates: [],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-pr/artifact-workspace", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion: "vela.artifact_workspace.v1",
        taskId: "task-pr",
        sessionContinuity: "same_primary_session",
        root: ".vela",
        files: [],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-pr/snapshot", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        task: { id: "task-pr", stage: prCreated ? "pr_created" : "pr_ready" },
        controls: { canCreatePr: !prCreated },
        prReadyGate: { ready: true, reasons: [] },
        pr: prCreated
          ? { status: "created", url: "https://github.com/example/repo/pull/1", title: "feat: 测试 PR" }
          : { status: "ready", url: null, title: "feat: 测试 PR" },
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-pr/pr", async (route) => {
    prCreated = true
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        pr: { status: "created", url: "https://github.com/example/repo/pull/1", title: "feat: 测试 PR" },
      },
    })
  })

  await page.goto(
    "/L2hvbWUvcmF5c3Rvcm0vcHJvamVjdHMvVmVsYS8udmVsYS13b3JrdHJlZXMvdGFzay1wcg==/session?server_url=http%3A%2F%2F127.0.0.1%3A5174&vela_task_id=task-pr&vela_api_url=http%3A%2F%2Fvela.test&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173",
    { waitUntil: "domcontentloaded" },
  )

  await expect(page.locator("[data-vela-task-topbar] [data-vela-task-id]")).toHaveText("task-pr")
  await expect(page.locator("[data-vela-create-pr]")).toBeVisible()
  await page.locator("[data-vela-create-pr]").click()
  await expect(page.locator("[data-vela-view-pr]")).toBeVisible()
})

test("Vela task shell preserves launch URL and root mount while idle and after execution", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })
  const stabilityWindowMs = 9000
  const mainFrameNavigations: string[] = []
  const lifecycleEvents: string[] = []
  await page.addInitScript(() => {
    const state = {
      replaces: [] as string[],
      pushes: [] as string[],
    }
    Object.defineProperty(window, "__velaNavigationProbe", { value: state })
    const originalReplace = history.replaceState.bind(history)
    history.replaceState = (data, unused, url) => {
      state.replaces.push(typeof url === "string" ? url : String(url ?? ""))
      return originalReplace(data, unused, url)
    }
    const originalPush = history.pushState.bind(history)
    history.pushState = (data, unused, url) => {
      state.pushes.push(typeof url === "string" ? url : String(url ?? ""))
      return originalPush(data, unused, url)
    }
  })
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) mainFrameNavigations.push(frame.url())
  })
  page.on("domcontentloaded", () => lifecycleEvents.push("domcontentloaded"))
  page.on("load", () => lifecycleEvents.push("load"))

  await page.route("http://vela.test/api/tasks/task-stable/artifact-gates**", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*" },
        json: { schemaVersion: "vela.artifact_gates_sync.v1", taskId: "task-stable", synced: false },
      })
      return
    }
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion: "vela.artifact_gates.v1",
        taskId: "task-stable",
        sessionContinuity: "same_primary_session",
        artifactWorkspace: { root: ".vela", files: { plan: ".vela/plan.md" } },
        gates: [{ kind: "plan", label: "计划", status: "ready", ready: true, required: true }],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-stable/snapshot", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        task: { id: "task-stable", stage: "waiting_user" },
        plan: { files: ["frontend/src/routes/Article/Article.jsx"], steps: ["实现字数统计"] },
        blockingInteraction: null,
      },
    })
  })

  const launchPath =
    "/L2hvbWUvcmF5c3Rvcm0vcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZXhhbXBsZQ==/session?server_url=http%3A%2F%2F127.0.0.1%3A5174&vela_task_id=task-stable&vela_api_url=http%3A%2F%2Fvela.test&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173"
  await page.goto(launchPath, { waitUntil: "domcontentloaded" })
  await expect(page.getByRole("link", { name: "返回 Vela" })).toBeVisible()
  const stableUrl = page.url()
  expect(new URL(stableUrl).searchParams.get("server_url")).toBe("http://127.0.0.1:5174")
  const readyNavigationCount = mainFrameNavigations.length
  const readyDomLoadedCount = lifecycleEvents.filter((event) => event === "domcontentloaded").length
  const readyLoadCount = lifecycleEvents.filter((event) => event === "load").length
  const readyProbe = await page.evaluate(() => window.__velaNavigationProbe)
  const readyReplaceCount = readyProbe.replaces.length
  const readyPushCount = readyProbe.pushes.length
  const promptDock = page.locator('[data-component="session-prompt-dock"]')
  await expect(promptDock).toBeVisible()
  await expect(page.locator("[data-vela-task-topbar]")).toBeVisible()
  await expect(page.locator("[data-vela-task-topbar] [data-vela-task-id]")).toHaveText("task-sta")
  const promptDockHandle = await promptDock.evaluateHandle((node) => node)

  await page.waitForTimeout(stabilityWindowMs)
  await expect(page.getByRole("button", { name: "执行计划" })).toHaveCount(0)

  const probe = await page.evaluate(() => window.__velaNavigationProbe)
  expect(page.url()).toBe(stableUrl)
  expect(mainFrameNavigations).toHaveLength(readyNavigationCount)
  expect(lifecycleEvents.filter((event) => event === "domcontentloaded")).toHaveLength(readyDomLoadedCount)
  expect(lifecycleEvents.filter((event) => event === "load")).toHaveLength(readyLoadCount)
  expect(probe.replaces).toHaveLength(readyReplaceCount)
  expect(probe.pushes).toHaveLength(readyPushCount)
  expect(await promptDockHandle.evaluate((node) => node.isConnected)).toBe(true)
  expect(await promptDock.evaluate((node, stableNode) => node === stableNode, promptDockHandle)).toBe(true)
})

test("Vela PR-ready gate notice does not resize the prompt dock when it appears", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })
  let snapshotRequests = 0

  await page.route("http://vela.test/api/tasks/task-delayed-gate/artifact-gates**", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion:
          route.request().method() === "POST" ? "vela.artifact_gates_sync.v1" : "vela.artifact_gates.v1",
        taskId: "task-delayed-gate",
        sessionContinuity: "same_primary_session",
        gates: [{ kind: "pr", label: "PR 草稿", status: "pending", ready: false, required: true }],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-delayed-gate/snapshot", async (route) => {
    snapshotRequests += 1
    const ready = snapshotRequests >= 2
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        task: { id: "task-delayed-gate", stage: "executing" },
        prReadyGate: ready ? { ready: false, reasons: ["missing_pr_handoff"] } : undefined,
        controls: { canCreatePr: false },
      },
    })
  })

  await page.goto(
    "/L2hvbWUvcmF5c3Rvcm0vcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZXhhbXBsZQ==/session?server_url=http%3A%2F%2F127.0.0.1%3A5174&vela_task_id=task-delayed-gate&vela_api_url=http%3A%2F%2Fvela.test&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173",
    { waitUntil: "domcontentloaded" },
  )

  const promptDock = page.locator('[data-component="session-prompt-dock"]')
  await expect(promptDock).toBeVisible()
  await expect(page.locator("[data-vela-pr-ready-gate]")).toHaveCount(0)
  const stableHeight = (await promptDock.boundingBox())?.height ?? 0

  await expect(page.locator("[data-vela-pr-ready-gate]")).toContainText("PR 未就绪", { timeout: 7000 })
  const afterHeight = (await promptDock.boundingBox())?.height ?? 0
  expect(afterHeight).toBeCloseTo(stableHeight, 1)
})

test("Vela snapshot loading does not blank the OpenCode shell", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })

  await page.route("http://vela.test/api/tasks/task-slow-decision/artifact-gates**", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion:
          route.request().method() === "POST" ? "vela.artifact_gates_sync.v1" : "vela.artifact_gates.v1",
        taskId: "task-slow-decision",
        sessionContinuity: "same_primary_session",
        gates: [{ kind: "plan", label: "计划", status: "pending", ready: false, required: true }],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-slow-decision/snapshot", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        task: { id: "task-slow-decision", stage: "plan_ready" },
        plan: null,
        blockingInteraction: null,
      },
    })
  })

  await page.goto(
    "/L2hvbWUvcmF5c3Rvcm0vcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZXhhbXBsZQ==/session?server_url=http%3A%2F%2F127.0.0.1%3A5174&vela_task_id=task-slow-decision&vela_api_url=http%3A%2F%2Fvela.test&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173",
    { waitUntil: "domcontentloaded" },
  )

  await expect(page.locator('[data-component="session-prompt-dock"]')).toBeVisible({ timeout: 1000 })
  await expect(page.locator(".h-dvh.w-screen.flex.flex-col.items-center.justify-center.bg-background-base")).toHaveCount(0)
})

test("Vela artifact gate loading does not blank the OpenCode shell", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })

  await page.route("http://vela.test/api/tasks/task-slow-gates/artifact-gates**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        schemaVersion:
          route.request().method() === "POST" ? "vela.artifact_gates_sync.v1" : "vela.artifact_gates.v1",
        taskId: "task-slow-gates",
        sessionContinuity: "same_primary_session",
        gates: [{ kind: "plan", label: "计划", status: "pending", ready: false, required: true }],
      },
    })
  })
  await page.route("http://vela.test/api/tasks/task-slow-gates/snapshot", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      json: {
        task: { id: "task-slow-gates", stage: "plan_ready" },
        plan: null,
        blockingInteraction: null,
      },
    })
  })

  await page.goto(
    "/L2hvbWUvcmF5c3Rvcm0vcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZXhhbXBsZQ==/session?server_url=http%3A%2F%2F127.0.0.1%3A5174&vela_task_id=task-slow-gates&vela_api_url=http%3A%2F%2Fvela.test&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173",
    { waitUntil: "domcontentloaded" },
  )

  await expect(page.locator('[data-component="session-prompt-dock"]')).toBeVisible({ timeout: 1000 })
  await expect(page.locator(".h-dvh.w-screen.flex.flex-col.items-center.justify-center.bg-background-base")).toHaveCount(0)
})
