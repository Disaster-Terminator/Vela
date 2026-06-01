import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import {
  artifactGateSummary,
  artifactWorkspaceEntries,
  executeVelaPlan,
  fetchVelaArtifactGates,
  fetchVelaArtifactWorkspace,
  fetchVelaPlanDecision,
  reviseVelaPlan,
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

  it("maps the artifact workspace to one user-facing living plan entry", () => {
    expect(
      artifactWorkspaceEntries({
        artifactWorkspace: {
          root: ".vela/tasks/task-1",
          files: {
            plan: ".vela/tasks/task-1/plan.md",
          },
        },
      }),
    ).toEqual([{ key: "plan", label: "计划", path: ".vela/tasks/task-1/plan.md" }])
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
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual([
      "POST http://vela.test/api/tasks/task-1/artifact-gates/sync",
      "GET http://vela.test/api/tasks/task-1/artifact-workspace",
    ])
    expect(result?.files.map((file) => `${file.label}:${file.path}`)).toEqual(["计划:.vela/tasks/task-1/plan.md"])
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
      canRevisePlan: false,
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

  it("does not offer execution for an empty plan shell", async () => {
    const result = await fetchVelaPlanDecision("http://vela.test/", "task-1", async () => {
      return new Response(
        JSON.stringify({
          task: { id: "task-1", stage: "waiting_user" },
          plan: { files: ["frontend/src/routes/Article.jsx"], steps: [] },
          blockingInteraction: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(result?.canExecutePlan).toBe(false)
    expect(result?.canRefinePlan).toBe(true)
  })

  it("surfaces a workspace plan quality failure as a blocked plan decision", async () => {
    const result = await fetchVelaPlanDecision("http://vela.test/", "task-1", async (input, init) => {
      if (init?.method === "POST") {
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({
          task: { id: "task-1", stage: "clarifying" },
          plan: null,
          blockingInteraction: null,
          events: [
            {
              type: "error",
              stage: "clarifying",
              payload: {
                code: "workspace_plan_quality_failed",
                message: "missing_behavior_test_evidence: plan must name behavior tests",
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(result).toEqual({
      canExecutePlan: false,
      canRefinePlan: true,
      canRevisePlan: true,
      stage: "clarifying",
      blockedReason: "计划缺少测试证据。请在计划中写明要新增或修改哪些行为测试，或说明这是测试基础设施变更并列出验证方式。",
    })
    expect(result?.blockedReason).not.toContain("missing_behavior_test_evidence")
  })

  it("does not offer plan controls after execution has started", async () => {
    const result = await fetchVelaPlanDecision("http://vela.test/", "task-1", async () => {
      return new Response(
        JSON.stringify({
          task: { id: "task-1", stage: "executing" },
          plan: { files: ["frontend/src/routes/Article.jsx"], steps: ["实现字数统计"] },
          blockingInteraction: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(result).toEqual({ canExecutePlan: false, canRefinePlan: false, canRevisePlan: false, stage: "executing" })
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

  it("requests plan revision through Vela's structured action endpoint", async () => {
    const calls: string[] = []
    const result = await reviseVelaPlan("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      return new Response(JSON.stringify({ accepted: true, forwardedToPlanning: true }), {
        status: 202,
        headers: { "content-type": "application/json" },
      })
    })

    expect(calls).toEqual(["POST http://vela.test/api/tasks/task-1/plan/revise"])
    expect(result).toEqual({ accepted: true, forwardedToPlanning: true })
  })

  it("keeps the execute-plan decision dock out of the artifact panel", () => {
    const source = readFileSync(new URL("./vela-artifact-panel.tsx", import.meta.url), "utf8")

    expect(source).not.toContain("VelaPlanDecisionDock")
  })

  it("does not expose a second copyable trace control in the gate rail", () => {
    const source = readFileSync(new URL("./vela-gate-rail.tsx", import.meta.url), "utf8")

    expect(source).not.toContain("data-vela-trace-anchor")
    expect(source).not.toContain("复制追踪码")
  })
})
