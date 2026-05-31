import { describe, expect, it } from "vitest"
import { buildVelaMetadataEntries, formatVelaMetadataClipboard } from "./vela-metadata"

describe("Vela task metadata", () => {
  it("builds copyable metadata entries from task shell launch context", () => {
    const entries = buildVelaMetadataEntries({
      taskId: "e8e8ef24-92ad-4519-8be9-574dce279a46",
      sessionId: "ses_184c16331ffe6xdKK1q2hmm5rk",
      routeDir: "L2hvbWUvcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZThlOGVmMjQtOTJhZC00NTE5LThiZTktNTc0ZGNlMjc5YTQ2",
      apiUrl: "http://127.0.0.1:8789",
      homeUrl: "http://127.0.0.1:5173",
      serverUrl: "http://127.0.0.1:4096",
      debugChrome: "1",
    })

    expect(entries).toEqual([
      { key: "task", label: "task", value: "e8e8ef24-92ad-4519-8be9-574dce279a46" },
      { key: "session", label: "session", value: "ses_184c16331ffe6xdKK1q2hmm5rk" },
      {
        key: "routeDir",
        label: "route",
        value: "L2hvbWUvcHJvamVjdHMvVmVsYS8udmVsYS93b3JrdHJlZXMvZThlOGVmMjQtOTJhZC00NTE5LThiZTktNTc0ZGNlMjc5YTQ2",
      },
      { key: "api", label: "api", value: "http://127.0.0.1:8789" },
      { key: "server", label: "server", value: "http://127.0.0.1:4096" },
      { key: "home", label: "home", value: "http://127.0.0.1:5173" },
      { key: "debugChrome", label: "debug", value: "chrome" },
    ])
  })

  it("omits empty metadata and formats clipboard text", () => {
    const entries = buildVelaMetadataEntries({
      taskId: "task-1",
      sessionId: "",
      routeDir: undefined,
      apiUrl: "http://127.0.0.1:8787",
      debugChrome: "false",
    })

    expect(entries).toEqual([
      { key: "task", label: "task", value: "task-1" },
      { key: "api", label: "api", value: "http://127.0.0.1:8787" },
    ])
    expect(formatVelaMetadataClipboard(entries)).toBe("task=task-1\napi=http://127.0.0.1:8787")
  })
})
