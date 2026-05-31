import { expect, test } from "@playwright/test"

test("live Vela task shell does not navigate or remount after it is ready", async ({ page }) => {
  const taskId = process.env.VELA_OBSERVE_TASK_ID
  const directUrl = process.env.VELA_OBSERVE_URL
  test.skip(!taskId && !directUrl, "VELA_OBSERVE_TASK_ID or VELA_OBSERVE_URL is required")
  const api = process.env.VELA_API_URL ?? "http://127.0.0.1:8787"
  const idleMs = Number(process.env.VELA_OBSERVE_IDLE_MS ?? "9000")
  const executePlan = process.env.VELA_OBSERVE_EXECUTE_PLAN === "1"
  const events: Array<{ kind: string; value: string }> = []
  const lifecycleEvents: string[] = []
  const samples: Array<{ at: number; url: string; body: string; rootChildren: number; loading: boolean }> = []

  await page.addInitScript(() => {
    const state = {
      replaces: [] as string[],
      pushes: [] as string[],
      rootChildCounts: [] as number[],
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
    const sampleRoot = () => {
      state.rootChildCounts.push(document.getElementById("root")?.childElementCount ?? -1)
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sampleRoot, { once: true })
    else sampleRoot()
  })
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) events.push({ kind: "nav", value: frame.url() })
  })
  page.on("domcontentloaded", () => lifecycleEvents.push("domcontentloaded"))
  page.on("load", () => lifecycleEvents.push("load"))
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      events.push({ kind: message.type(), value: message.text().slice(0, 200) })
    }
  })

  await page.goto(directUrl ?? `${api}/api/tasks/${encodeURIComponent(taskId!)}/shell-open`, { waitUntil: "domcontentloaded" })
  await expect(page.locator("body")).not.toContainText("Something went wrong")
  await expect(page.locator('[data-component="session-prompt-dock"]')).toBeVisible()

  const readyUrl = page.url()
  const readyNavCount = events.filter((event) => event.kind === "nav").length
  const readyDomLoadedCount = lifecycleEvents.filter((event) => event === "domcontentloaded").length
  const readyLoadCount = lifecycleEvents.filter((event) => event === "load").length
  const readyProbe = await page.evaluate(
    () =>
      (
        window as unknown as {
          __velaNavigationProbe: { replaces: string[]; pushes: string[]; rootChildCounts: number[] }
        }
      ).__velaNavigationProbe,
  )
  const readyReplaceCount = readyProbe.replaces.length
  const readyPushCount = readyProbe.pushes.length
  const promptDock = page.locator('[data-component="session-prompt-dock"]')
  const promptDockHandle = await promptDock.evaluateHandle((node) => node)

  const startedAt = Date.now()
  while (Date.now() - startedAt < idleMs) {
    samples.push(
      await page.evaluate((at) => {
        const body = document.body.innerText
        return {
          at,
          url: location.href,
          body: body.slice(0, 500),
          rootChildren: document.getElementById("root")?.childElementCount ?? -1,
          loading: /loading|加载|正在|OpenCode/i.test(body),
        }
      }, Date.now() - startedAt),
    )
    await page.waitForTimeout(1000)
  }
  if (executePlan) {
    const executeButton = page.getByRole("button", { name: "执行计划" })
    if (await executeButton.isVisible().catch(() => false)) {
      await executeButton.click()
      await page.waitForTimeout(idleMs)
    }
  }

  const finalProbe = await page.evaluate(
    () =>
      (
        window as unknown as {
          __velaNavigationProbe: { replaces: string[]; pushes: string[]; rootChildCounts: number[] }
        }
      ).__velaNavigationProbe,
  )
  const diagnostics = {
    readyUrl,
    finalUrl: page.url(),
    events,
    lifecycleEvents,
    samples,
    readyReplaceCount,
    finalReplaces: finalProbe.replaces,
    readyPushCount,
    finalPushes: finalProbe.pushes,
    rootChildCounts: finalProbe.rootChildCounts,
  }
  console.log(JSON.stringify(diagnostics, null, 2))

  expect(page.url()).toBe(readyUrl)
  expect(events.filter((event) => event.kind === "nav")).toHaveLength(readyNavCount)
  expect(lifecycleEvents.filter((event) => event === "domcontentloaded")).toHaveLength(readyDomLoadedCount)
  expect(lifecycleEvents.filter((event) => event === "load")).toHaveLength(readyLoadCount)
  expect(finalProbe.replaces).toHaveLength(readyReplaceCount)
  expect(finalProbe.pushes).toHaveLength(readyPushCount)
  expect(await promptDockHandle.evaluate((node) => node.isConnected)).toBe(true)
  expect(await promptDock.evaluate((node, stableNode) => node === stableNode, promptDockHandle)).toBe(true)
})
