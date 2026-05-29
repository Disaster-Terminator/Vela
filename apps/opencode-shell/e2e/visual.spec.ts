import { expect, test } from "@playwright/test"

test("OpenCode shell keeps generated Tailwind layout utilities", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1152 })
  await page.goto("/", { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => /项目|Projects/.test(document.body.innerText))

  const metrics = await page.evaluate(() => {
    const root = document.querySelector("body > div")
    const titlebar = document.querySelector("header")
    const projectText = [...document.querySelectorAll("body *")].find((element) => /^(项目|Projects)$/.test(element.textContent?.trim() ?? ""))
    const newSessionText = [...document.querySelectorAll("body *")].find((element) =>
      /^(新建会话|New session)$/.test(element.textContent?.trim() ?? ""),
    )

    return {
      bodyText: document.body.innerText,
      rootRect: root?.getBoundingClientRect().toJSON() ?? null,
      titlebarRect: titlebar?.getBoundingClientRect().toJSON() ?? null,
      projectRect: projectText?.getBoundingClientRect().toJSON() ?? null,
      newSessionRect: newSessionText?.getBoundingClientRect().toJSON() ?? null,
      debugBarCount: document.querySelectorAll("[aria-label='开发性能诊断'], [aria-label='Development performance diagnostics']").length,
      rootClass: root?.className ?? "",
      titlebarClass: titlebar?.className ?? "",
    }
  })
  const cssModule = await page.evaluate(async () => fetch("/src/index.css").then((response) => response.text()))

  expect(metrics.bodyText).toMatch(/项目|Projects/)
  expect(cssModule).toContain(".h-dvh")
  expect(cssModule).toContain(".bg-v2-background-bg-deep")
  expect(metrics.rootClass).toContain("h-dvh")
  expect(metrics.rootRect?.height).toBeGreaterThan(1000)
  expect(metrics.titlebarClass).toContain("h-11")
  expect(metrics.titlebarRect?.height).toBeGreaterThan(40)
  expect(metrics.bodyText).not.toMatch(/\bFPS\b|\bFRAME\b|\bJANK\b|\bLONG\b|\bINP\b|\bCLS\b|\bMEM\b/)
  expect(metrics.debugBarCount).toBe(0)
  expect(metrics.projectRect?.x).toBeGreaterThan(200)
  expect(metrics.projectRect?.y).toBeGreaterThan(60)
  expect(metrics.newSessionRect?.x).toBeGreaterThan(1000)
})
