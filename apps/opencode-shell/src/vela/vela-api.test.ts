import { describe, expect, it } from "vitest"
import { artifactGateSummary, artifactWorkspaceEntries, fetchVelaArtifactGates, fetchVelaArtifactWorkspace } from "./vela-api"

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
            plan: ".vela/tasks/task-1/plan.md",
            context: ".vela/tasks/task-1/context.md",
            questions: ".vela/tasks/task-1/questions.md",
            evidence: ".vela/tasks/task-1/evidence.md",
          },
        },
      }),
    ).toEqual([
      { key: "plan", label: "计划", path: ".vela/tasks/task-1/plan.md" },
      { key: "context", label: "上下文", path: ".vela/tasks/task-1/context.md" },
      { key: "questions", label: "问题", path: ".vela/tasks/task-1/questions.md" },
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
            { key: "plan", label: "计划", path: ".vela/tasks/task-1/plan.md", content: "# 交付计划\n" },
            { key: "context", label: "上下文", path: ".vela/tasks/task-1/context.md", content: "- Article.jsx\n" },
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
      "计划:.vela/tasks/task-1/plan.md",
      "上下文:.vela/tasks/task-1/context.md",
    ])
    expect(JSON.stringify(result)).not.toContain("provider")
  })
})
