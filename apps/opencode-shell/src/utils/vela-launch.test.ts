import { describe, expect, it } from "vitest"
import { resolveVelaLaunch, resolveVelaShell } from "./vela-launch"

describe("resolveVelaLaunch", () => {
  it("uses task-bound OpenCode server URL from launch params", () => {
    const launch = resolveVelaLaunch({
      fallbackServerUrl: "http://localhost:4096",
      params: new URLSearchParams(
        "server_url=http%3A%2F%2F127.0.0.1%3A4097&vela_task_id=task-1&vela_api_url=http%3A%2F%2F127.0.0.1%3A8787&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173"
      ),
      storedDefaultServerUrl: null,
    })

    expect(launch.serverUrl).toBe("http://127.0.0.1:4097")
    expect(launch.defaultServerUrl).toBe("http://127.0.0.1:4097")
    expect(launch.velaTaskId).toBe("task-1")
    expect(launch.velaApiUrl).toBe("http://127.0.0.1:8787")
    expect(launch.velaHomeUrl).toBe("http://127.0.0.1:5173")
    expect(launch.activeVelaShell).toBe(true)
    expect(launch.paramsToClear).toEqual(["auth_token", "server_url"])
  })

  it("accepts the older task launch param as a Vela task id", () => {
    const launch = resolveVelaLaunch({
      fallbackServerUrl: "http://localhost:4096",
      params: new URLSearchParams("task=task-legacy"),
      storedDefaultServerUrl: null,
    })

    expect(launch.velaTaskId).toBe("task-legacy")
  })

  it("keeps existing default server behavior when no Vela launch server is provided", () => {
    const launch = resolveVelaLaunch({
      fallbackServerUrl: "http://localhost:4096",
      params: new URLSearchParams(),
      storedDefaultServerUrl: "http://127.0.0.1:4100",
    })

    expect(launch.serverUrl).toBe("http://localhost:4096")
    expect(launch.defaultServerUrl).toBe("http://127.0.0.1:4100")
  })

  it("hides OpenCode project chrome in Vela shell mode unless explicitly debugging", () => {
    const shell = resolveVelaShell({
      params: new URLSearchParams("vela_task_id=task-1&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173"),
    })

    expect(shell.active).toBe(true)
    expect(shell.showOpenCodeChrome).toBe(false)
    expect(shell.velaHomeUrl).toBe("http://127.0.0.1:5173")

    expect(
      resolveVelaShell({
        params: new URLSearchParams("vela_task_id=task-1&vela_debug_chrome=1"),
      }).showOpenCodeChrome,
    ).toBe(true)
    expect(resolveVelaShell({ params: new URLSearchParams() }).showOpenCodeChrome).toBe(true)
  })
})
