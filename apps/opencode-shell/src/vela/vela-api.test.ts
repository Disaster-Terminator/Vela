import { describe, expect, it } from "vitest"
import {
  artifactGateSummary,
  artifactWorkspaceEntries,
  executeVelaPlan,
  fetchVelaArtifactGates,
  fetchVelaArtifactWorkspace,
  fetchVelaPlanDecision,
} from "./vela-api"

describe("Vela artifact gate API", () => {
  it("fetches artifact gates from the task-bound Vela API base URL", async () => {
    const calls: string[] = []
    const result = await fetchVelaArtifactGates("http://vela.test/", "task/1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      if (init?.method === "POST") {
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({
          schemaVersion: "vela.artifact_gates.v1",
          taskId: "task/1",
          sessionContinuity: "same_primary_session",
          gates: [{ kind: "delivery_plan", label: "交付计划", status: "ready", ready: true, required: true }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual([
      "POST http://vela.test/api/tasks/task%2F1/artifact-gates/sync",
      "GET http://vela.test/api/tasks/task%2F1/artifact-gates",
    ])
    expect(result?.gates).toHaveLength(1)
  })

  it("treats missing or unreachable artifact gates as an absent enhancement", async () => {
    await expect(
      fetchVelaArtifactGates("http://vela.test/", "task-1", async () => new Response("missing", { status: 404 })),
    ).resolves.toBeUndefined()

    await expect(
      fetchVelaArtifactGates("http://vela.test/", "task-1", async () => {
        throw new Error("offline")
      }),
    ).resolves.toBeUndefined()
  })

  it("summarizes ready and required gate counts without exposing raw runtime state", () => {
    expect(
      artifactGateSummary({
        schemaVersion: "vela.artifact_gates.v1",
        taskId: "task-1",
        sessionContinuity: "same_primary_session",
        gates: [
          { kind: "requirement", label: "需求", status: "ready", ready: true, required: true },
          { kind: "delivery_plan", label: "交付计划", status: "pending", ready: false, required: true },
          { kind: "pr_artifact", label: "PR", status: "pending", ready: false, required: false },
        ],
      }),
    ).toEqual({
      ready: 1,
      total: 2,
      pendingRequired: ["交付计划"],
    })
  })

  it("maps artifact workspace files into user-readable shell entries", () => {
    expect(
      artifactWorkspaceEntries({
        artifactWorkspace: {
          root: ".vela/tasks/task-1",
          files: {
            notepad: ".vela/tasks/task-1/notepad.md",
            plan: ".vela/tasks/task-1/plan.md",
            evidence: ".vela/tasks/task-1/evidence.md",
          },
        },
      }),
    ).toEqual([
      { key: "notepad", label: "工作记录", path: ".vela/tasks/task-1/notepad.md" },
      { key: "plan", label: "计划", path: ".vela/tasks/task-1/plan.md" },
      { key: "evidence", label: "证据", path: ".vela/tasks/task-1/evidence.md" },
    ])
  })

  it("loads artifact workspace markdown after syncing task gates", async () => {
    const calls: string[] = []
    const result = await fetchVelaArtifactWorkspace("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      if (init?.method === "POST") {
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({
          schemaVersion: "vela.artifact_workspace.v1",
          taskId: "task-1",
          sessionContinuity: "same_primary_session",
          root: ".vela/tasks/task-1",
          files: [
            { key: "notepad", label: "工作记录", path: ".vela/tasks/task-1/notepad.md", content: "- Article.jsx\n" },
            { key: "plan", label: "计划", path: ".vela/tasks/task-1/plan.md", content: "# 交付计划\n" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual([
      "POST http://vela.test/api/tasks/task-1/artifact-gates/sync",
      "GET http://vela.test/api/tasks/task-1/artifact-workspace",
    ])
    expect(result?.files.map((file) => `${file.label}:${file.path}`)).toEqual([
      "工作记录:.vela/tasks/task-1/notepad.md",
      "计划:.vela/tasks/task-1/plan.md",
    ])
    expect(JSON.stringify(result)).not.toContain("provider")
  })

  it("derives a plan execution decision from the task snapshot", async () => {
    const calls: string[] = []
    const result = await fetchVelaPlanDecision("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      if (init?.method === "POST") {
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({
          task: { id: "task-1", stage: "waiting_user" },
          plan: { files: ["frontend/src/routes/Article.jsx"], steps: ["实现字数统计"] },
          blockingInteraction: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual([
      "POST http://vela.test/api/tasks/task-1/artifact-gates/sync",
      "GET http://vela.test/api/tasks/task-1/snapshot",
    ])
    expect(result).toEqual({
      canExecutePlan: true,
      canRefinePlan: true,
      stage: "waiting_user",
    })
  })

  it("does not offer execution while a clarification question is blocking the task", async () => {
    const result = await fetchVelaPlanDecision("http://vela.test/", "task-1", async (input, init) => {
      if (init?.method === "POST") {
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({
          task: { id: "task-1", stage: "waiting_user" },
          plan: { files: ["frontend/src/routes/Article.jsx"], steps: ["实现字数统计"] },
          blockingInteraction: { kind: "question" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(result?.canExecutePlan).toBe(false)
    expect(result?.canRefinePlan).toBe(true)
  })

  it("executes the accepted plan through Vela's structured action endpoint", async () => {
    const calls: string[] = []
    const result = await executeVelaPlan("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      return new Response(JSON.stringify({ accepted: true }), {
        status: 202,
        headers: { "content-type": "application/json" },
      })
    })

    expect(calls).toEqual(["POST http://vela.test/api/tasks/task-1/execute-plan"])
    expect(result).toEqual({ accepted: true })
  })
})
