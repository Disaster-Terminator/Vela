import { beforeEach, describe, expect, it } from "vitest"
import {
  consumeVelaLaunchPromptOnce,
  rememberVelaLaunch,
  resolveVelaArtifactContext,
  resolveVelaLaunch,
  resolveVelaShell,
} from "./vela-launch"

function installSessionStorage() {
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear(),
    },
  })
}

function setLocationPath(pathname: string, hostname = "127.0.0.1") {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: {
      hostname,
      pathname,
      protocol: "http:",
      search: "",
      hash: "",
    },
  })
}

describe("resolveVelaLaunch", () => {
  beforeEach(() => {
    installSessionStorage()
    setLocationPath("/")
  })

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
    expect(launch.paramsToClear).toEqual(["auth_token"])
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

  it("keeps OpenCode project chrome visible in Vela shell mode", () => {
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

  it("keeps Vela shell context across internal OpenCode navigation without query params", () => {
    const launch = resolveVelaLaunch({
      fallbackServerUrl: "http://localhost:4096",
      params: new URLSearchParams(
        "server_url=http%3A%2F%2F127.0.0.1%3A4097&vela_task_id=task-1&vela_api_url=http%3A%2F%2F127.0.0.1%3A8787&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173"
      ),
      storedDefaultServerUrl: null,
    })

    rememberVelaLaunch(launch)
    const shell = resolveVelaShell({ params: new URLSearchParams() })

    expect(shell.active).toBe(true)
    expect(shell.velaTaskId).toBe("task-1")
    expect(shell.velaApiUrl).toBe("http://127.0.0.1:8787")
    expect(shell.velaHomeUrl).toBe("http://127.0.0.1:5173")
    expect(shell.showOpenCodeChrome).toBe(false)
  })

  it("keeps Vela artifact context across internal OpenCode navigation without query params", () => {
    const launch = resolveVelaLaunch({
      fallbackServerUrl: "http://localhost:4096",
      params: new URLSearchParams(
        "server_url=http%3A%2F%2F127.0.0.1%3A4097&vela_task_id=task-1&vela_api_url=http%3A%2F%2F127.0.0.1%3A8787&vela_home_url=http%3A%2F%2F127.0.0.1%3A5173"
      ),
      storedDefaultServerUrl: null,
    })

    rememberVelaLaunch(launch)

    expect(resolveVelaArtifactContext({ params: new URLSearchParams() })).toEqual({
      taskId: "task-1",
      apiUrl: "http://127.0.0.1:8787",
    })
  })

  it("lets launch params disable a cached debug chrome flag", () => {
    rememberVelaLaunch({
      activeVelaShell: true,
      velaApiUrl: "http://127.0.0.1:8787",
      velaTaskId: "task-1",
      velaHomeUrl: "http://127.0.0.1:5173",
      debugChrome: true,
    })

    const shell = resolveVelaShell({ params: new URLSearchParams("vela_debug_chrome=0") })

    expect(shell.active).toBe(true)
    expect(shell.showOpenCodeChrome).toBe(false)
  })

  it("infers Vela shell context from a bare flat task worktree session URL", () => {
    const worktree = "/home/raystorm/projects/Vela/.vela-worktrees/547cfcdc-bfd6-4e47-85db-7b03997b4d9b"
    const slug = Buffer.from(worktree, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
    setLocationPath(`/${slug}/session/ses_123`)

    const shell = resolveVelaShell({ params: new URLSearchParams() })

    expect(shell.active).toBe(true)
    expect(shell.velaTaskId).toBe("547cfcdc-bfd6-4e47-85db-7b03997b4d9b")
    expect(shell.velaApiUrl).toBe("http://127.0.0.1:8787")
    expect(shell.velaHomeUrl).toBe("http://127.0.0.1:5173")
    expect(shell.showOpenCodeChrome).toBe(false)
  })

  it("keeps legacy nested task worktree session URLs recoverable", () => {
    const worktree = "/home/raystorm/projects/Vela/.vela/tasks/547cfcdc-bfd6-4e47-85db-7b03997b4d9b/worktree"
    const slug = Buffer.from(worktree, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
    setLocationPath(`/${slug}/session/ses_123`)

    const shell = resolveVelaShell({ params: new URLSearchParams() })

    expect(shell.active).toBe(true)
    expect(shell.velaTaskId).toBe("547cfcdc-bfd6-4e47-85db-7b03997b4d9b")
  })

  it("consumes a Vela launch prompt once per task and session", () => {
    const first = consumeVelaLaunchPromptOnce({
      prompt: "vela: 给文章增加状态",
      sessionKey: "/tmp/repo/session/ses_1",
      velaTaskId: "task-1",
    })
    const repeated = consumeVelaLaunchPromptOnce({
      prompt: "vela: 给文章增加状态",
      sessionKey: "/tmp/repo/session/ses_1",
      velaTaskId: "task-1",
    })
    const nextSession = consumeVelaLaunchPromptOnce({
      prompt: "vela: 给文章增加状态",
      sessionKey: "/tmp/repo/session/ses_2",
      velaTaskId: "task-1",
    })

    expect(first).toMatchObject({ text: "vela: 给文章增加状态" })
    expect(first?.key).toContain("task-1")
    expect(repeated).toBeUndefined()
    expect(nextSession).toMatchObject({ text: "vela: 给文章增加状态" })
  })

  it("ignores blank launch prompts", () => {
    expect(consumeVelaLaunchPromptOnce({ prompt: "  ", sessionKey: "session", velaTaskId: "task" })).toBeUndefined()
  })
})
