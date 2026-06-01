import { expect, test } from "@playwright/test"
import { writeFile } from "node:fs/promises"

test("live user shell can request plan revision and refresh without manual reload", async ({ page }, testInfo) => {
  const taskId = process.env.VELA_PLAN_REVISION_TASK_ID
  const directUrl = process.env.VELA_PLAN_REVISION_URL
  test.skip(!taskId && !directUrl, "VELA_PLAN_REVISION_TASK_ID or VELA_PLAN_REVISION_URL is required")

  const directParams = directUrl ? new URL(directUrl).searchParams : new URLSearchParams()
  const observedTaskId = taskId ?? directParams.get("vela_task_id") ?? undefined
  const api = process.env.VELA_API_URL ?? directParams.get("vela_api_url") ?? "http://127.0.0.1:8787"
  const apiBase = api.replace(/\/+$/, "")
  const startUrl = directUrl ?? `${apiBase}/api/tasks/${encodeURIComponent(observedTaskId!)}/shell-open`
  const network: Array<{ method: string; url: string; status?: number; body?: string; failed?: string }> = []
  const samples: Array<{ text: string; reviseVisible: boolean; executeVisible: boolean; errorVisible: boolean }> = []
  let mode: "revision-requested" | "already-ready" | undefined
  let reviseStatus: number | undefined
  let reviseBody: string | undefined

  page.on("response", async (response) => {
    const url = response.url()
    if (!observedTaskId || !url.startsWith(`${apiBase}/api/tasks/${encodeURIComponent(observedTaskId)}`)) return
    const entry = { method: response.request().method(), url, status: response.status(), body: undefined as string | undefined }
    if (url.endsWith("/plan/revise")) {
      entry.body = (await response.text().catch(() => "")).slice(0, 500)
    }
    network.push(entry)
  })
  page.on("requestfailed", (request) => {
    const url = request.url()
    if (!observedTaskId || !url.startsWith(`${apiBase}/api/tasks/${encodeURIComponent(observedTaskId)}`)) return
    network.push({ method: request.method(), url, failed: request.failure()?.errorText })
  })

  await page.goto(startUrl, { waitUntil: "domcontentloaded" })
  await expect(page.locator('[data-component="session-prompt-dock"]')).toBeVisible()
  const reviseButton = page.getByRole("button", { name: "让 agent 修订计划" })
  const executeButton = page.getByRole("button", { name: "执行计划" })

  await expect
    .poll(
      async () => {
        const bodyText = await page.locator("body").innerText()
        return (
          (await reviseButton.isVisible().catch(() => false)) ||
          (await executeButton.isVisible().catch(() => false)) ||
          bodyText.includes("计划需要补充") ||
          bodyText.includes("计划质量未通过")
        )
      },
      { timeout: 20_000 },
    )
    .toBe(true)

  if (await reviseButton.isVisible().catch(() => false)) {
    mode = "revision-requested"
    const reviseResponsePromise = page.waitForResponse(
      (response) => response.url().includes(`/api/tasks/${observedTaskId}/plan/revise`) && response.request().method() === "POST",
      { timeout: 20_000 },
    )
    await reviseButton.click()
    const reviseResponse = await reviseResponsePromise
    reviseStatus = reviseResponse.status()
    reviseBody = await reviseResponse.text()
  } else {
    mode = "already-ready"
    await expect(executeButton).toBeVisible()
  }

  for (let i = 0; i < 6; i += 1) {
    samples.push(
      await page.evaluate(() => {
        const text = document.body.innerText
        return {
          text: text.slice(0, 800),
          reviseVisible: [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("让 agent 修订计划")),
          executeVisible: [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("执行计划")),
          errorVisible: text.includes("暂时无法请求agent修订计划") || text.includes("暂时无法请求 agent 修订计划"),
        }
      }),
    )
    await page.waitForTimeout(1000)
  }

  await page.reload({ waitUntil: "domcontentloaded" })
  await expect(page.locator('[data-component="session-prompt-dock"]')).toBeVisible()
  const afterReload = await page.evaluate(() => {
    const text = document.body.innerText
    return {
      text: text.slice(0, 800),
      reviseVisible: [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("让 agent 修订计划")),
      executeVisible: [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("执行计划")),
      errorVisible: text.includes("暂时无法请求agent修订计划") || text.includes("暂时无法请求 agent 修订计划"),
      dockVisible: document.querySelector('[data-component="session-prompt-dock"]') !== null,
    }
  })

  const evidencePath = testInfo.outputPath("live-plan-revision-evidence.json")
  await writeFile(
    evidencePath,
    JSON.stringify(
      { taskId: observedTaskId, startUrl, finalUrl: page.url(), mode, reviseStatus, reviseBody, network, samples, afterReload },
      null,
      2,
    ),
  )
  await testInfo.attach("live-plan-revision-evidence", { path: evidencePath, contentType: "application/json" })

  if (mode === "revision-requested") {
    expect(reviseStatus, reviseBody).toBe(202)
  }
  await expect(page.getByText("暂时无法请求 agent 修订计划")).toHaveCount(0)
  await expect(page.getByText("暂时无法请求agent修订计划")).toHaveCount(0)
  expect(samples.some((sample) => sample.errorVisible)).toBe(false)
  expect(afterReload.errorVisible).toBe(false)
  expect(afterReload.dockVisible).toBe(true)
  if (mode === "already-ready") {
    expect(afterReload.executeVisible).toBe(true)
  }
})
