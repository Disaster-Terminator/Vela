import { describe, expect, it } from "vitest"
import { resolveVelaLaunch } from "./vela-launch"

describe("resolveVelaLaunch", () => {
  it("uses task-bound OpenCode server URL from launch params", () => {
    const launch = resolveVelaLaunch({
      fallbackServerUrl: "http://localhost:4096",
      params: new URLSearchParams("server_url=http%3A%2F%2F127.0.0.1%3A4097"),
      storedDefaultServerUrl: null,
    })

    expect(launch.serverUrl).toBe("http://127.0.0.1:4097")
    expect(launch.defaultServerUrl).toBe("http://127.0.0.1:4097")
    expect(launch.paramsToClear).toEqual(["auth_token", "server_url"])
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
})
