import { describe, expect, it } from "vitest"
import { buildVelaTraceAnchor, formatVelaTraceClipboard, formatVelaTraceLabel } from "./vela-metadata"

describe("Vela task metadata", () => {
  it("builds a low-intrusion trace anchor from task shell launch context", () => {
    const anchor = buildVelaTraceAnchor({
      taskId: "e8e8ef24-92ad-4519-8be9-574dce279a46",
      sessionId: "ses_184c16331ffe6xdKK1q2hmm5rk",
      routeDir: "L2hvbWUvcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZThlOGVmMjQtOTJhZC00NTE5LThiZTktNTc0ZGNlMjc5YTQ2",
      apiUrl: "http://127.0.0.1:8789",
      homeUrl: "http://127.0.0.1:5173",
      serverUrl: "http://127.0.0.1:4096",
      debugChrome: "1",
    })

    expect(anchor).toEqual({
      id: "e8e8ef24-92ad-4519-8be9-574dce279a46:ses_184c16331ffe6xdKK1q2hmm5rk",
      taskId: "e8e8ef24-92ad-4519-8be9-574dce279a46",
      sessionId: "ses_184c16331ffe6xdKK1q2hmm5rk",
    })
  })

  it("uses the task id as the anchor when a route has no bound session", () => {
    const anchor = buildVelaTraceAnchor({
      taskId: "task-1",
      sessionId: "",
      routeDir: undefined,
      apiUrl: "http://127.0.0.1:8787",
      debugChrome: "false",
    })

    expect(anchor).toEqual({ id: "task-1", taskId: "task-1", sessionId: undefined })
    expect(formatVelaTraceClipboard(anchor)).toBe("vela_trace=task-1")
  })

  it("formats a compact visible label without runtime URLs", () => {
    const anchor = buildVelaTraceAnchor({
      taskId: "2dafb260-8696-45e7-a08a-59f5468be268",
      sessionId: "ses_182a5f59effeiTeA09ii8jXa2o",
      apiUrl: "http://127.0.0.1:8787",
      serverUrl: "http://127.0.0.1:4096",
    })

    expect(formatVelaTraceLabel(anchor)).toBe("task 2dafb260 · ses 182a5f59")
  })
})
