import { expect, test } from "@playwright/test"
import { writeFile } from "node:fs/promises"

test("live Vela task shell does not navigate or remount after it is ready", async ({ page }, testInfo) => {
  const taskId = process.env.VELA_OBSERVE_TASK_ID
  const directUrl = process.env.VELA_OBSERVE_URL
  test.skip(!taskId && !directUrl, "VELA_OBSERVE_TASK_ID or VELA_OBSERVE_URL is required")
  const directParams = directUrl ? new URL(directUrl).searchParams : new URLSearchParams()
  const observedTaskId = taskId ?? directParams.get("vela_task_id") ?? undefined
  const api = process.env.VELA_API_URL ?? directParams.get("vela_api_url") ?? "http://127.0.0.1:8787"
  const idleMs = Number(process.env.VELA_OBSERVE_IDLE_MS ?? "9000")
  const executePlan = process.env.VELA_OBSERVE_EXECUTE_PLAN === "1"
  const events: Array<{ kind: string; value: string }> = []
  const lifecycleEvents: string[] = []
  const network: Array<{ at: number; method: string; url: string; status?: number; failed?: string }> = []
  const samples: Array<{
    at: number
    url: string
    body: string
    rootChildren: number
    loading: boolean
    splashVisible: boolean
    executeVisible: boolean
    traceId?: string
  }> = []
  const startedWall = Date.now()
  const apiBase = api.replace(/\/+$/, "")
  let runtimeBase = directParams.get("server_url")?.replace(/\/+$/, "")
  const relevantUrl = (url: string) => {
    if (url.startsWith(`${apiBase}/api/tasks/`)) return true
    if (!runtimeBase || !url.startsWith(`${runtimeBase}/`)) return false
    try {
      return /^\/(event|session|global)(\/|$)/.test(new URL(url).pathname)
    } catch {
      return false
    }
  }

  async function fetchTaskDiagnostic(path: string) {
    if (!observedTaskId) return undefined
    try {
      const response = await fetch(`${apiBase}/api/tasks/${encodeURIComponent(observedTaskId)}${path}`, {
        redirect: "manual",
      })
      const text = await response.text()
      let body: unknown = text
      try {
        body = JSON.parse(text)
      } catch {
        // Keep non-JSON diagnostic responses as text.
      }
      return {
        path,
        status: response.status,
        location: response.headers.get("location") ?? undefined,
        body,
      }
    } catch (error) {
      return {
        path,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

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
  page.on("request", (request) => {
    const url = request.url()
    if (!relevantUrl(url)) return
    network.push({ at: Date.now() - startedWall, method: request.method(), url })
  })
  page.on("response", (response) => {
    const url = response.url()
    if (!relevantUrl(url)) return
    network.push({ at: Date.now() - startedWall, method: response.request().method(), url, status: response.status() })
  })
  page.on("requestfailed", (request) => {
    const url = request.url()
    if (!relevantUrl(url)) return
    network.push({ at: Date.now() - startedWall, method: request.method(), url, failed: request.failure()?.errorText })
  })

  await page.goto(directUrl ?? `${api}/api/tasks/${encodeURIComponent(taskId!)}/shell-open`, { waitUntil: "domcontentloaded" })
  runtimeBase ??= new URL(page.url()).searchParams.get("server_url")?.replace(/\/+$/, "") ?? undefined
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
          splashVisible: document.querySelector(".h-dvh.w-screen.flex.flex-col.items-center.justify-center.bg-background-base") !== null,
          executeVisible: [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("执行计划")),
          traceId: document.querySelector("[data-vela-trace-id]")?.getAttribute("data-vela-trace-id") ?? undefined,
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
    task: {
      id: observedTaskId,
      api,
      traceId: samples.find((sample) => sample.traceId)?.traceId,
    },
    readyUrl,
    finalUrl: page.url(),
    events,
    lifecycleEvents,
    network,
    samples,
    backend: {
      snapshot: await fetchTaskDiagnostic("/snapshot"),
      artifactGates: await fetchTaskDiagnostic("/artifact-gates"),
      artifactWorkspace: await fetchTaskDiagnostic("/artifact-workspace"),
      shellOpen: await fetchTaskDiagnostic("/shell-open"),
    },
    readyReplaceCount,
    finalReplaces: finalProbe.replaces,
    readyPushCount,
    finalPushes: finalProbe.pushes,
    rootChildCounts: finalProbe.rootChildCounts,
  }
  const finalScreenshotPath = testInfo.outputPath("live-observe-final.png")
  await page.screenshot({ path: finalScreenshotPath, fullPage: true })
  const evidencePath = testInfo.outputPath("live-observe-evidence.json")
  await writeFile(evidencePath, JSON.stringify(diagnostics, null, 2))
  await testInfo.attach("live-observe-evidence", { path: evidencePath, contentType: "application/json" })
  await testInfo.attach("live-observe-final", { path: finalScreenshotPath, contentType: "image/png" })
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
