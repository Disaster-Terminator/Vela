import { describe, expect, it } from "vitest"
import {
  artifactGateSummary,
  artifactWorkspaceEntries,
  createVelaPullRequest,
  deleteVelaCustomSkill,
  fetchVelaArtifactGates,
  fetchVelaArtifactWorkspace,
  fetchVelaSkillLibrary,
  fetchVelaTaskSnapshot,
  isVelaInternalAgent,
  postVelaRuntimeEvent,
  preferredVelaAgent,
  repairVelaTask,
  saveVelaArtifactWorkspaceFile,
  saveVelaCustomSkill,
  velaTaskActionState,
  velaTaskBindingNotice,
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

  it("maps the artifact workspace to task delivery entries only", () => {
    expect(
      artifactWorkspaceEntries({
        artifactWorkspace: {
          root: ".vela",
          files: {
            plan: ".vela/plan.md",
            pr: ".vela/pr.md",
            skillProposal: ".vela/skill-proposal.md",
          },
        },
      }),
    ).toEqual([
      { key: "plan", label: "计划", path: ".vela/plan.md" },
      { key: "pr", label: "PR 草稿", path: ".vela/pr.md" },
    ])
  })

  it("saves task delivery artifacts through the task-bound API", async () => {
    const calls: string[] = []
    await saveVelaArtifactWorkspaceFile("http://vela.test/", "task/1", "plan", "# Plan\n", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } })
    })

    expect(calls).toEqual([
      'PUT http://vela.test/api/tasks/task%2F1/artifact-workspace/plan {"content":"# Plan\\n"}',
    ])
  })

  it("loads, saves, and deletes Vela Skill Library entries without routing through task artifacts", async () => {
    const calls: string[] = []
    const library = await fetchVelaSkillLibrary("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      return new Response(
        JSON.stringify({
          schemaVersion: "vela.skill_library.v1",
          taskId: "task-1",
          roots: { custom: "/repo/delivery-skills" },
          builtIn: [],
          custom: [{ scope: "custom", slug: "x", title: "X", path: "/repo/delivery-skills/x.md", editable: true, content: "# X" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    await saveVelaCustomSkill("http://vela.test/", "x", "# X2", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } })
    })
    await deleteVelaCustomSkill("http://vela.test/", "x", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } })
    })

    expect(library?.custom[0]?.slug).toBe("x")
    expect(calls).toEqual([
      "GET http://vela.test/api/skills?taskId=task-1",
      'PUT http://vela.test/api/skills/custom/x {"content":"# X2"}',
      "DELETE http://vela.test/api/skills/custom/x ",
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
          root: ".vela",
          files: [
            { key: "plan", label: "计划", path: ".vela/plan.md", content: "# 交付计划\n" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual([
      "POST http://vela.test/api/tasks/task-1/artifact-gates/sync",
      "GET http://vela.test/api/tasks/task-1/artifact-workspace",
    ])
    expect(result?.files.map((file) => `${file.label}:${file.path}`)).toEqual(["计划:.vela/plan.md"])
    expect(JSON.stringify(result)).not.toContain("provider")
  })

  it("fetches a task snapshot after syncing artifacts for PR controls", async () => {
    const calls: string[] = []
    const result = await fetchVelaTaskSnapshot("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      if (init?.method === "POST") {
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({
          task: { id: "task-1", stage: "pr_ready" },
          controls: { canCreatePr: true },
          pr: { status: "ready", url: null, title: "实现 PR 闭环" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual([
      "POST http://vela.test/api/tasks/task-1/artifact-gates/sync",
      "GET http://vela.test/api/tasks/task-1/snapshot",
    ])
    expect(result?.controls.canCreatePr).toBe(true)
    expect(velaTaskActionState(result)).toEqual({ kind: "create", label: "创建 PR" })
  })

  it("creates a Vela PR through the task-bound API without calling GitHub directly from the shell", async () => {
    const calls: string[] = []
    const result = await createVelaPullRequest("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(
        JSON.stringify({
          pr: {
            status: "created",
            url: "https://github.com/owner/repo/pull/1",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })

    expect(calls).toEqual(["POST http://vela.test/api/tasks/task-1/pr {}"])
    expect(result?.pr.url).toBe("https://github.com/owner/repo/pull/1")
  })

  it("posts OpenCode runtime events back to the task-bound Vela API", async () => {
    const calls: string[] = []
    const event = {
      directory: "/tmp/worktree",
      payload: {
        type: "question.replied",
        properties: {
          id: "que_1",
          sessionID: "ses_1",
          answers: [["执行计划"]],
        },
      },
    }

    const accepted = await postVelaRuntimeEvent("http://vela.test/", "task-1", event, async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(JSON.stringify({ accepted: true }), {
        status: 202,
        headers: { "content-type": "application/json" },
      })
    })

    expect(accepted).toBe(true)
    expect(calls).toEqual([
      `POST http://vela.test/api/tasks/task-1/runtime-events ${JSON.stringify(event)}`,
    ])
  })

  it("posts native OpenCode question asked events without reshaping them", async () => {
    const calls: string[] = []
    const event = {
      directory: "/tmp/worktree",
      payload: {
        type: "question.asked",
        properties: {
          id: "que_1",
          sessionID: "ses_1",
          questions: [
            {
              header: "Vela 下一步",
              question: "计划已生成，下一步怎么处理？",
              options: [{ label: "执行计划", description: "开始按当前计划实施改动。" }],
            },
          ],
        },
      },
    }

    const accepted = await postVelaRuntimeEvent("http://vela.test/", "task-1", event, async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(JSON.stringify({ accepted: true }), {
        status: 202,
        headers: { "content-type": "application/json" },
      })
    })

    expect(accepted).toBe(true)
    expect(calls).toEqual([
      `POST http://vela.test/api/tasks/task-1/runtime-events ${JSON.stringify(event)}`,
    ])
  })

  it("requests generic Vela task repair through the task repair endpoint", async () => {
    const calls: string[] = []
    const result = await repairVelaTask("http://vela.test/", "task-1", async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)} ${String(init?.body ?? "")}`)
      return new Response(JSON.stringify({ accepted: true, forwardedToExecution: true }), {
        status: 202,
        headers: { "content-type": "application/json" },
      })
    })

    expect(calls).toEqual(["POST http://vela.test/api/tasks/task-1/repair {}"])
    expect(result).toEqual({ accepted: true, forwardedToExecution: true })
  })

  it("derives the titlebar task action from the Vela task snapshot", () => {
    expect(velaTaskActionState(undefined)).toEqual({ kind: "none" })
    expect(velaTaskActionState({ task: { stage: "executing" }, controls: { canCreatePr: false }, pr: null })).toEqual({
      kind: "none",
    })
    expect(
      velaTaskActionState({
        task: { stage: "needs_repair" },
        controls: { canCreatePr: false, canRepairTask: true, canRepairPr: true },
        prReadyGate: { ready: false, reasons: ["missing_pr_handoff", "verification_missing"] },
        pr: null,
      }),
    ).toEqual({ kind: "repair", target: "pr", label: "修复 PR", notice: "PR 未就绪：缺少 .vela/pr.md、缺少验证通过证据" })
    expect(
      velaTaskActionState({
        task: { stage: "executing" },
        controls: { canCreatePr: false, canRepairPr: true },
        prReadyGate: { ready: false, reasons: ["verification_failed"] },
        pr: null,
      }),
    ).toEqual({ kind: "none", label: "PR 未就绪：验证失败" })
    expect(
      velaTaskActionState({
        task: { stage: "needs_repair" },
        controls: { canCreatePr: false, canRepairTask: true, canRepairPr: false },
        repair: { reason: "opencode_session_error", message: "OpenCode 会话发生异常" },
        pr: null,
      }),
    ).toEqual({ kind: "repair", target: "task", label: "修复任务", notice: "OpenCode 会话发生异常" })
    expect(
      velaTaskActionState({
        task: { stage: "pr_ready" },
        controls: { canCreatePr: true },
        pr: { status: "ready", url: null, title: "实现 PR 闭环" },
      }),
    ).toEqual({ kind: "create", label: "创建 PR" })
    expect(
      velaTaskActionState({
        task: { stage: "pr_created" },
        controls: { canCreatePr: false },
        pr: { status: "created", url: "https://github.com/owner/repo/pull/1" },
      }),
    ).toEqual({ kind: "view", label: "查看 PR", url: "https://github.com/owner/repo/pull/1" })
  })

  it("surfaces task-bound shell binding problems instead of hiding the action surface", () => {
    expect(velaTaskBindingNotice({ active: false })).toBeUndefined()
    expect(velaTaskBindingNotice({ active: true, apiUrl: "http://vela.test" })).toBe("Vela 绑定异常：缺少 task id")
    expect(velaTaskBindingNotice({ active: true, taskId: "task-1" })).toBe("Vela 绑定异常：缺少 API URL")
    expect(
      velaTaskBindingNotice({
        active: true,
        taskId: "task-1",
        apiUrl: "http://vela.test",
        snapshotStatus: "error",
      }),
    ).toBe("Vela 绑定异常：无法读取任务状态")
    expect(
      velaTaskBindingNotice({
        active: true,
        taskId: "task-1",
        apiUrl: "http://vela.test",
        snapshotStatus: "ready",
      }),
    ).toBeUndefined()
  })

  it("hides native OpenCode plan/build agents while keeping Vela agents visible", () => {
    expect(isVelaInternalAgent("plan")).toBe(true)
    expect(isVelaInternalAgent("build")).toBe(true)
    expect(isVelaInternalAgent("vela-pilot")).toBe(false)
    expect(isVelaInternalAgent("vela-plan")).toBe(false)
    expect(isVelaInternalAgent("general")).toBe(false)
  })

  it("prefers Vela Pilot when selecting the default visible agent", () => {
    expect(preferredVelaAgent([{ name: "vela-plan" }, { name: "vela-pilot" }])).toEqual({
      name: "vela-pilot",
    })
    expect(preferredVelaAgent([{ name: "vela-plan" }])).toEqual({ name: "vela-plan" })
    expect(preferredVelaAgent([])).toBeUndefined()
  })

})
