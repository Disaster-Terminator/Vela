import { afterEach, describe, expect, it, vi } from "vitest"
import { render } from "solid-js/web"
import { VelaArtifactPanel } from "./vela-artifact-panel"

vi.mock("@opencode-ai/ui/markdown", () => ({
  Markdown: (props: { text: string; class?: string }) => <div class={props.class}>{props.text}</div>,
}))

vi.mock("@opencode-ai/ui/scroll-view", () => ({
  ScrollView: (props: { class?: string; children: unknown }) => <div class={props.class}>{props.children}</div>,
}))

function workspaceResponse() {
  return {
    schemaVersion: "vela.artifact_workspace.v1",
    taskId: "task-1",
    sessionContinuity: "same_primary_session",
    root: ".vela",
    files: [],
  }
}

function skillLibraryResponse(custom: unknown[] = []) {
  return {
    schemaVersion: "vela.skill_library.v1",
    taskId: "task-1",
    roots: { custom: "/repo/delivery-skills" },
    builtIn: [
      {
        scope: "builtin",
        slug: "superpowers/brainstorming",
        title: "需求澄清",
        path: "skills/superpowers/brainstorming/SKILL.md",
        editable: false,
        content: "# 需求澄清",
      },
    ],
    custom,
  }
}

function installFetch(customSkills: () => unknown[]) {
  const calls: string[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    calls.push(url)
    if (url.includes("/api/skills")) {
      return new Response(JSON.stringify(skillLibraryResponse(customSkills())), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    if (url.includes("/artifact-workspace")) {
      return new Response(JSON.stringify(workspaceResponse()), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    return new Response("not found", { status: 404 })
  })
  vi.stubGlobal("fetch", fetchMock)
  return { calls, fetchMock }
}

async function waitFor(assertion: () => void) {
  let lastError: unknown
  for (let index = 0; index < 20; index += 1) {
    try {
      assertion()
      return
    } catch (error) {
      lastError = error
      await Promise.resolve()
    }
  }
  throw lastError
}

describe("VelaArtifactPanel skills", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.innerHTML = ""
  })

  function installResizeObserver() {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  }

  it("keeps the custom skill tab selectable when there are no custom skills", async () => {
    installResizeObserver()
    installFetch(() => [])
    const host = document.createElement("div")
    document.body.append(host)
    render(() => <VelaArtifactPanel apiUrl="http://vela.test" taskId="task-1" />, host)

    await waitFor(() => expect(host.textContent).toContain("Skills"))
    const skillsTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.textContent?.includes("Skills"))
    skillsTab?.click()
    await waitFor(() => expect(host.textContent).toContain("自定义 0"))

    const customTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.textContent?.includes("自定义"))
    customTab?.click()

    await waitFor(() => {
      expect(customTab?.getAttribute("aria-selected")).toBe("true")
      expect(host.textContent).toContain("当前分类暂无 skill")
      expect(host.textContent).not.toContain("需求澄清")
    })
  })

  it("refreshes visible custom skills while the skill tab is open", async () => {
    installResizeObserver()
    vi.useFakeTimers()
    let customSkills: unknown[] = []
    installFetch(() => customSkills)
    const host = document.createElement("div")
    document.body.append(host)
    render(() => <VelaArtifactPanel apiUrl="http://vela.test" taskId="task-1" />, host)

    await vi.runOnlyPendingTimersAsync()
    await waitFor(() => expect(host.textContent).toContain("Skills"))
    const skillsTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.textContent?.includes("Skills"))
    skillsTab?.click()
    await waitFor(() => expect(host.textContent).toContain("自定义 0"))

    customSkills = [
      {
        scope: "custom",
        slug: "new-skill",
        title: "New Skill",
        path: "/repo/delivery-skills/new-skill.md",
        editable: true,
        content: "# New Skill",
      },
    ]
    await vi.advanceTimersByTimeAsync(5_000)

    await waitFor(() => {
      expect(host.textContent).toContain("自定义 1")
      expect(host.textContent).toContain("New Skill")
    })
  })
})
