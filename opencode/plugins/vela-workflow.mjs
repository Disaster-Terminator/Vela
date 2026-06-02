import { existsSync, readFileSync } from "node:fs"
import { basename, resolve } from "node:path"

const PLANNER_AGENT = "vela-plan"
const PLAN_TO_BUILD_COMMAND = "build-plan"
const PLAN_READY_MARKER = "<!-- vela:plan-ready -->"

function currentTaskId(input, directory) {
  const arg = typeof input?.arguments === "string" ? input.arguments.trim() : ""
  return process.env.VELA_TASK_ID || process.env.VELA_CURRENT_TASK_ID || arg || basename(resolve(directory))
}

function currentPlanPath(directory, input) {
  const taskId = currentTaskId(input, directory)
  return taskId ? resolve(directory, ".vela", "tasks", taskId, "plan.md") : ""
}

function assertPlanReady(directory, input) {
  const taskId = currentTaskId(input, directory)
  if (!taskId) throw new Error("Vela task id is missing; cannot switch from planning to build.")
  const planPath = currentPlanPath(directory, input)
  if (!existsSync(planPath)) throw new Error("Vela plan is missing; planner must write .vela/tasks/<taskId>/plan.md first.")
  const planText = readFileSync(planPath, "utf8")
  if (!planText.includes(PLAN_READY_MARKER)) throw new Error("Vela plan is not ready; planner must resolve blockers before build.")
  if (/阻塞问题|待澄清|blocking question/i.test(planText)) throw new Error("Vela plan still contains blocking questions.")
}

async function prepareBuildPlanCommand(input, directory, ctx) {
  const apiUrl = process.env.VELA_API_URL || process.env.VELA_API_PUBLIC_URL
  if (!apiUrl) return
  const taskId = currentTaskId(input, directory)
  const base = apiUrl.replace(/\/+$/, "")
  const fetchImpl = ctx.fetch || globalThis.fetch
  if (!fetchImpl) throw new Error("Vela API fetch is unavailable; cannot prepare build-plan command.")
  const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/commands/build-plan/prepare`, { method: "POST" })
  if (!response.ok) {
    const text = await response.text().catch(() => "")
    throw new Error(`Vela build-plan prepare failed: ${response.status}${text ? ` ${text}` : ""}`)
  }
}

async function isBuildStageSession(input, directory, ctx, buildSessions) {
  if (input.sessionID && buildSessions.has(input.sessionID)) return true
  const apiUrl = process.env.VELA_API_URL || process.env.VELA_API_PUBLIC_URL
  if (!apiUrl) return false
  const taskId = currentTaskId(input, directory)
  if (!taskId) return false
  const fetchImpl = ctx.fetch || globalThis.fetch
  if (!fetchImpl) return false
  const base = apiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/snapshot`, { method: "GET" }).catch(() => undefined)
  if (!response?.ok) return false
  const snapshot = await response.json().catch(() => undefined)
  const stage = snapshot?.task?.stage
  const buildStage = stage === "executing" || stage === "verifying" || stage === "pr_ready"
  if (buildStage && input.sessionID) buildSessions.add(input.sessionID)
  return buildStage
}

function isPlannerWriteOutsidePlan(input, output, directory) {
  if (input.agent && input.agent !== PLANNER_AGENT) return false
  const filePath = output.args?.filePath || output.args?.path || output.args?.file
  if (!filePath) return false
  const normalized = resolve(directory, String(filePath)).replace(/\\/g, "/")
  const planPath = currentPlanPath(directory, input).replace(/\\/g, "/")
  return planPath && normalized !== planPath
}

export const VelaWorkflowPlugin = async (ctx) => {
  const { directory } = ctx
  const buildSessions = new Set()
  return ({
  "command.execute.before": async (input) => {
    if (input.command === PLAN_TO_BUILD_COMMAND) {
      assertPlanReady(directory, input)
      await prepareBuildPlanCommand(input, directory, ctx)
      if (input.sessionID) buildSessions.add(input.sessionID)
    }
  },
  "tool.execute.before": async (input, output) => {
    if (await isBuildStageSession(input, directory, ctx, buildSessions)) return
    if ((input.tool === "edit" || input.tool === "write") && isPlannerWriteOutsidePlan(input, output, directory)) {
      throw new Error("Vela planner can only write the current task plan.md. Use the plan-to-build command before implementation.")
    }
  },
  })
}

export default VelaWorkflowPlugin
