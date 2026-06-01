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

function isPlannerWriteOutsidePlan(input, output, directory) {
  if (input.agent && input.agent !== PLANNER_AGENT) return false
  const filePath = output.args?.filePath || output.args?.path || output.args?.file
  if (!filePath) return false
  const normalized = resolve(directory, String(filePath)).replace(/\\/g, "/")
  const planPath = currentPlanPath(directory, input).replace(/\\/g, "/")
  return planPath && normalized !== planPath
}

export const VelaWorkflowPlugin = async ({ directory }) => ({
  "command.execute.before": async (input) => {
    if (input.command === PLAN_TO_BUILD_COMMAND) assertPlanReady(directory, input)
  },
  "tool.execute.before": async (input, output) => {
    if ((input.tool === "edit" || input.tool === "write") && isPlannerWriteOutsidePlan(input, output, directory)) {
      throw new Error("Vela planner can only write the current task plan.md. Use the plan-to-build command before implementation.")
    }
  },
})

export default VelaWorkflowPlugin
