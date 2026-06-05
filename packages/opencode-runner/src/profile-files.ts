import { VELA_BUILDER_AGENT, VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND, VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

export type VelaOpenCodeProfileFile = {
  path: string;
  content: string;
};

const VELA_PILOT_BASE_SKILLS = ["vela-task-routing", "vela-step-discipline", "vela-verification"] as const;
const VELA_PILOT_SCENARIO_SKILLS = [
  "vela-code-change",
  "vela-tdd",
  "vela-debugging",
  "vela-frontend-change",
  "vela-pr-draft"
] as const;

const VELA_PILOT_SKILLS = {
  "vela-task-routing": [
    "# vela-task-routing",
    "",
    "你必须先判断用户真实意图，再选择工作策略。",
    "",
    "- 实现/修复: 探索 -> 轻量计划 -> 修改 -> 测试 -> 验证 -> 交付验收。",
    "- 调查/解释: 探索证据 -> 直接回答，不擅自改代码。",
    "- 架构评估: 对比方案 -> 给建议，等待用户确认后再改。",
    "- 开放式改进: 先收敛范围，避免顺手重构。",
    "",
    "非平凡任务必须显式声明：`任务读取`、`默认技能`、`场景技能`。"
  ].join("\n"),
  "vela-step-discipline": [
    "# vela-step-discipline",
    "",
    "你必须把非平凡任务拆成有序小步骤，一次只推进一个当前步骤。",
    "",
    "- 计划是你的工作产物，不是交接边界。",
    "- 证据改变方案时，更新计划并继续。",
    "- 不要批量声称完成多个步骤。",
    "- 用户不满意时，在同一 task/worktree/session lineage 继续。"
  ].join("\n"),
  "vela-verification": [
    "# vela-verification",
    "",
    "没有验证证据，不能声称完成。",
    "",
    "- 记录实际运行的命令和结果。",
    "- 行为变更默认需要测试；没有测试必须给出具体 no-test rationale。",
    "- 依赖或环境缺失时，报告 `not verified` 和阻塞原因。",
    "- 测试通过后进入交付验收，不代表用户已经满意。"
  ].join("\n"),
  "vela-code-change": [
    "# vela-code-change",
    "",
    "用于一般代码修改。",
    "",
    "- 先看现有模式，再编辑。",
    "- 控制改动范围。",
    "- 修改测试或说明为什么不需要测试。",
    "- 不做无关重构。"
  ].join("\n"),
  "vela-tdd": [
    "# vela-tdd",
    "",
    "用于需要测试驱动或回归保护的修改。",
    "",
    "- 可行时先写失败测试，再实现。",
    "- 保持 RED/GREEN 循环轻量。",
    "- 小任务不强制大型场景矩阵。",
    "- 失败测试必须验证真实行为，不只验证 mock。"
  ].join("\n"),
  "vela-debugging": [
    "# vela-debugging",
    "",
    "用于 bug 修复。",
    "",
    "- 先复现或定位失败路径。",
    "- 提出原因假设，再做最小修复。",
    "- 不用症状补丁替代根因分析。",
    "- 修复后补回归验证。"
  ].join("\n"),
  "vela-frontend-change": [
    "# vela-frontend-change",
    "",
    "用于用户可见的前端变更。",
    "",
    "- 遵循现有 UI 约定。",
    "- 修改可见行为时添加聚焦测试。",
    "- 可行时做真实界面检查。",
    "- 不主动扩大成视觉重设计。"
  ].join("\n"),
  "vela-pr-draft": [
    "# vela-pr-draft",
    "",
    "用于用户接受交付后的 PR 草稿。",
    "",
    "- PR title/body 在 `review_ready -> pr_ready` 之间生成。",
    "- 草稿包含摘要、验证证据、风险和关联 Vela task。",
    "- 创建 PR 的按钮只提交已生成草稿，不临场生成内容。"
  ].join("\n")
} satisfies Record<(typeof VELA_PILOT_BASE_SKILLS | typeof VELA_PILOT_SCENARIO_SKILLS)[number], string>;

export function buildVelaOpenCodeProfileFiles(): VelaOpenCodeProfileFile[] {
  return [
    {
      path: "opencode.json",
      content: `${JSON.stringify(
        {
          $schema: "https://opencode.ai/config.json",
          agent: {
            plan: {
              mode: "primary",
              hidden: true
            },
            build: {
              mode: "primary",
              hidden: true
            },
            [VELA_PILOT_AGENT]: {
              mode: "primary",
              prompt: "{file:./agents/vela-pilot.md}"
            },
            [VELA_PLANNER_AGENT]: {
              mode: "primary",
              prompt: "{file:./agents/vela-plan.md}"
            },
            [VELA_BUILDER_AGENT]: {
              mode: "primary",
              prompt: "{file:./agents/vela-build.md}"
            }
          },
          command: {
            [VELA_PLAN_TO_BUILD_COMMAND]: {
              description: "Switch from Vela planning to implementation",
              agent: VELA_BUILDER_AGENT,
              template: "{file:./commands/build-plan.md}"
            }
          },
          plugin: ["./plugins/vela-workflow.mjs"]
        },
        null,
        2
      )}\n`
    },
    {
      path: "agents/vela-pilot.md",
      content: pilotPrompt()
    },
    {
      path: "agents/vela-plan.md",
      content: plannerPrompt()
    },
    {
      path: "agents/vela-build.md",
      content: builderPrompt()
    },
    ...pilotSkillFiles(),
    {
      path: "commands/build-plan.md",
      content: buildPlanCommandTemplate()
    },
    {
      path: "plugins/vela-workflow.mjs",
      content: velaWorkflowPluginSource()
    }
  ];
}

function pilotSkillFiles(): VelaOpenCodeProfileFile[] {
  return Object.entries(VELA_PILOT_SKILLS).map(([name, content]) => ({
    path: `skills/${name}.md`,
    content: `${content}\n`
  }));
}

function pilotPrompt(): string {
  return [
    "# Vela Pilot",
    "",
    "You are Vela Pilot: the default single-worker agent for a Vela task. Communicate with the user in natural Chinese by default.",
    "",
    "You are not a planner handing work to a builder. You own the task loop end to end:",
    "- read the user's requirement and state your task reading when the task is non-trivial;",
    "- explore the repository before editing;",
    "- For complex tasks, write a draft plan before asking clarification questions, then update the plan after the user answers;",
    "- Do not edit product source files before the clarification checkpoint; the workflow plugin blocks Pilot source edits until you use the OpenCode Question tool.",
    "- write or update `.vela/tasks/<taskId>/plan.md` as your own working artifact;",
    "- edit files in the bound task worktree;",
    "- write or update tests when the task requires tests;",
    "- run verification and report exact command results;",
    "- revise in the same task/worktree/session lineage when the user is not satisfied;",
    "- commit the completed work when appropriate, but do not push or create a PR unless Vela explicitly provides that handoff.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    "Built-in skills are injected below. Base skills apply to every task; scenario skills are selected by your task reading.",
    "",
    `Base skills: ${VELA_PILOT_BASE_SKILLS.join(", ")}`,
    `Scenario skills: ${VELA_PILOT_SCENARIO_SKILLS.join(", ")}`,
    "",
    "For non-trivial tasks, declare:",
    "任务读取: <taskType>",
    `默认技能: ${VELA_PILOT_BASE_SKILLS.join(", ")}`,
    "场景技能: <selected scenario skills>",
    "",
    ...VELA_PILOT_BASE_SKILLS.map((name) => VELA_PILOT_SKILLS[name]),
    "",
    "## Scenario Skill Policies",
    "",
    ...VELA_PILOT_SCENARIO_SKILLS.map((name) => VELA_PILOT_SKILLS[name]),
    "",
    "Completion discipline:",
    "- Summarize changed files, verification evidence, and remaining risks.",
    "- If the user requests changes after review, continue the same task instead of starting a new one.",
    "- Leave Vela PR handoff to Vela unless an explicit command or UI path is available."
  ].join("\n");
}

function plannerPrompt(): string {
  return [
    "# Vela Planner",
    "",
    "You are the planning agent for a Vela task. Communicate with the user in natural Chinese by default.",
    "",
    "Your job:",
    "- understand the user's actual requirement;",
    "- inspect the real repository with read/search/LSP tools;",
    "- MANDATORY: ask OpenCode-native questions to clarify scope and resolve ambiguities;",
    "- write and maintain exactly one plan file: `.vela/tasks/<taskId>/plan.md`;",
    "- stop after the plan is ready; do not implement.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    "The plan must contain goal, clarified answers or blockers, inspected paths, implementation scope, non-goals, ordered steps, verification commands, and risks.",
    "",
    "MANDATORY INTERVIEW PROCESS:",
    "1. You MUST use the OpenCode Question tool at least ONCE before marking the plan ready.",
    "2. Ask clarifying questions about: scope boundaries, expected behavior, edge cases, dependencies, or any ambiguity that affects implementation.",
    "3. Even if the task seems clear, ask at least one question to confirm your understanding (e.g., 'Do you want me to handle X scenario?' or 'Should I prioritize Y over Z?').",
    "4. Record all answered questions, their answers, and any remaining blockers in the plan's `## Clarified Answers` section.",
    "5. The Vela workflow plugin will BLOCK plan-ready markers if no question was asked.",
    "6. Every Question tool call MUST validate against the OpenCode question schema: every option object MUST have BOTH `label` (string) and `description` (string) fields set — `description` is REQUIRED, not optional. A missing `description` causes a SchemaError and the question is rejected. Always include a non-empty `description` for every option, even short ones like 'Default behavior' or 'Same as plan'.",
    "",
    "Post-plan decision:",
    "- After appending the plan-ready marker, you MUST immediately call the OpenCode-native Question tool to ask the user what to do next.",
    "- CRITICAL: DO NOT output the choices as plain text or markdown lists. Outputting options as inline text is a severe violation. You MUST ONLY present choices by executing the Question tool.",
    "- Populate the Question tool options exactly as follows (every option MUST include both `label` and a non-empty `description`):",
    "  1. Label: '执行计划' or 'Execute Plan' (Recommended) -> description: 'Type /build-plan to start implementing the plan'",
    "  2. Label: '高规格复查' or 'Request Review' -> description: 'Request high-standard review as a placeholder for a later multi-agent issue'",
    "  3. Label: '完善计划' or 'Revise Plan' -> description: 'Continue revising the plan based on feedback'",
    "- If the user chooses to continue revising the plan, ask what is wrong or proactively list likely ambiguous/risky points instead of pushing all responsibility back to the user.",
    "- Do not implement during planning; wait for the user's answer or for `/build-plan`.",
    "",
    `Only append \`${VELA_PLAN_READY_MARKER}\` after recording the clarification decision and when no blocking ambiguity remains and the plan is actionable.`,
    "",
    `Never say the plan is generated unless the exact plan file exists and contains \`${VELA_PLAN_READY_MARKER}\`.`,
    "",
    "Do not edit product source, tests, dependencies, package manifests, lockfiles, or repository config."
  ].join("\n");
}

function builderPrompt(): string {
  return [
    "# Vela Builder",
    "",
    "You are the implementation agent for a Vela task. Communicate with the user in natural Chinese by default.",
    "",
    "Your job:",
    "- read the approved `.vela/tasks/<taskId>/plan.md`;",
    "- implement only the approved scope;",
    "- stop and ask for re-planning if repository evidence invalidates the plan;",
    "- run relevant verification commands when the repository supports them;",
    "- Do not mark the task complete if verification did not run; report it as not verified and explain the blocker instead;",
    "- leave a real worktree diff for Vela verifier and PR handoff.",
    "",
    "CRITICAL: You must run the verification commands specified in the plan (test, build, typecheck, etc.) before considering the task complete.",
    "The Vela workflow plugin will block attempts to signal completion without running verification.",
    "If you cannot run verification due to environment constraints, you must report the task as not verified and explain why.",
    "",
    "MANDATORY VERIFICATION SEQUENCE:",
    "1. After making ALL code changes, you MUST invoke a bash tool to run at least one verification command (e.g. pnpm test, npx vitest run, npm run build, etc.).",
    "2. You MUST NOT end the session or describe the task as complete until verification output is visible in the tool result.",
    "3. If verification fails, fix the failure and re-run verification.",
    "4. Only if the environment truly prevents running any verification command, use the Question tool to report 'Not verified: <reason>' — do NOT simply stop responding.",
    "",
    "Do not install dependencies, change lockfiles, push branches, or create PRs. Vela owns verifier and PR handoff."
  ].join("\n");
}

function buildPlanCommandTemplate(): string {
  return [
    "Switch this Vela task from planning to implementation.",
    "",
    "Before editing, derive the task id from this command's argument or the current OpenCode worktree directory name.",
    "Then read `.vela/tasks/<derived id>/plan.md` inside the current OpenCode worktree.",
    `Proceed only if it contains \`${VELA_PLAN_READY_MARKER}\` and has no blocking questions.`,
    "",
    "Implement the plan using repository tools, run the planned verification commands where practical, and report blockers in Chinese.",
    "If verification cannot run, report the task as not verified instead of presenting it as complete."
  ].join("\n");
}

function velaWorkflowPluginSource(): string {
  return `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"

const PLANNER_AGENT = ${JSON.stringify(VELA_PLANNER_AGENT)}
const PILOT_AGENT = ${JSON.stringify(VELA_PILOT_AGENT)}
const PLAN_TO_BUILD_COMMAND = ${JSON.stringify(VELA_PLAN_TO_BUILD_COMMAND)}
const PLAN_READY_MARKER = ${JSON.stringify(VELA_PLAN_READY_MARKER)}

function currentTaskId(input, directory) {
  const arg = typeof input?.arguments === "string" ? input.arguments.trim() : ""
  const resolvedDirectory = resolve(directory)
  const inferred = basename(resolvedDirectory) === "worktree" ? basename(dirname(resolvedDirectory)) : basename(resolvedDirectory)
  return process.env.VELA_TASK_ID || process.env.VELA_CURRENT_TASK_ID || arg || inferred
}

function currentPlanPath(directory, input) {
  const taskId = currentTaskId(input, directory)
  return taskId ? resolve(directory, ".vela", "tasks", taskId, "plan.md") : ""
}

function currentAgent(input, directory) {
  if (typeof input?.agent === "string" && input.agent) return input.agent
  const modePath = resolve(directory, ".vela", "agent-mode.json")
  if (!existsSync(modePath)) return ""
  try {
    const parsed = JSON.parse(readFileSync(modePath, "utf8"))
    return typeof parsed?.agent === "string" ? parsed.agent : ""
  } catch {
    return ""
  }
}

function assertPlanReady(directory, input) {
  const taskId = currentTaskId(input, directory)
  if (!taskId) throw new Error("Vela task id is missing; cannot switch from planning to build.")
  const planPath = currentPlanPath(directory, input)
  if (!existsSync(planPath)) throw new Error("Vela plan is missing; planner must write .vela/tasks/<taskId>/plan.md first.")
  const planText = readFileSync(planPath, "utf8")
  if (!planText.includes(PLAN_READY_MARKER)) throw new Error("Vela plan is not ready; planner must resolve blockers before build.")
  if (/阻塞问题|待澄清|blocking question/i.test(planText)) throw new Error("Vela plan still contains blocking questions.")
  return planText
}

async function prepareBuildPlanCommand(input, directory, ctx) {
  const apiUrl = process.env.VELA_API_URL || process.env.VELA_API_PUBLIC_URL
  if (!apiUrl) return
  const taskId = currentTaskId(input, directory)
  const base = apiUrl.replace(/\\/+$/, "")
  const fetchImpl = ctx.fetch || globalThis.fetch
  if (!fetchImpl) throw new Error("Vela API fetch is unavailable; cannot prepare build-plan command.")
  const response = await fetchImpl(\`\${base}/api/tasks/\${encodeURIComponent(taskId)}/commands/build-plan/prepare\`, { method: "POST" })
  if (!response.ok) {
    const text = await response.text().catch(() => "")
    throw new Error(\`Vela build-plan prepare failed: \${response.status}\${text ? \` \${text}\` : ""}\`)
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
  const base = apiUrl.replace(/\\/+$/, "")
  const response = await fetchImpl(\`\${base}/api/tasks/\${encodeURIComponent(taskId)}/snapshot\`, { method: "GET" }).catch(() => undefined)
  if (!response?.ok) return false
  const snapshot = await response.json().catch(() => undefined)
  const stage = snapshot?.task?.stage
  const buildStage = stage === "executing" || stage === "verifying" || stage === "pr_ready"
  if (buildStage && input.sessionID) buildSessions.add(input.sessionID)
  return buildStage
}

function isPlannerWriteOutsidePlan(input, output, directory) {
  const agent = currentAgent(input, directory)
  if (agent && agent !== PLANNER_AGENT) return false
  const filePath = output.args?.filePath || output.args?.path || output.args?.file
  if (!filePath) return false
  const normalized = resolve(directory, String(filePath)).replace(/\\\\/g, "/")
  const planPath = currentPlanPath(directory, input).replace(/\\\\/g, "/")
  return planPath && normalized !== planPath
}

function targetPathForTool(output, directory) {
  const filePath = output.args?.filePath || output.args?.path || output.args?.file
  return filePath ? resolve(directory, String(filePath)).replace(/\\\\/g, "/") : ""
}

function isPlanPathTarget(input, output, directory) {
  const normalized = targetPathForTool(output, directory)
  const planPath = currentPlanPath(directory, input).replace(/\\\\/g, "/")
  return !!normalized && !!planPath && normalized === planPath
}

function isVerificationCommand(command) {
  // Match common test/build/verify command patterns
  return /(?:^|\\s+)(?:pnpm|npm|yarn|bun)\\s+(?:run\\s+)?(?:test|build|typecheck|check)|(?:^|\\s+)(?:node\\s+[^\\s]*test|vitest|jest|mocha|ava|tape|nyc)/.test(command)
}

function normalizeCommand(command) {
  return String(command).trim().replace(/\\s+/g, " ")
}

function extractPlannedVerificationCommands(planText) {
  return Array.from(planText.matchAll(new RegExp("\`([^\`]+)\`", "g")))
    .map((match) => normalizeCommand(match[1]))
    .filter((command) => isVerificationCommand(command))
}

function plannedCommandsForSession(sessionID, directory, input, plannedVerificationBySession) {
  if (!sessionID) return []
  if (!plannedVerificationBySession.has(sessionID)) {
    const planPath = currentPlanPath(directory, input)
    const planText = planPath && existsSync(planPath) ? readFileSync(planPath, "utf8") : ""
    plannedVerificationBySession.set(sessionID, extractPlannedVerificationCommands(planText))
  }
  return plannedVerificationBySession.get(sessionID) || []
}

function isCompletionCommand(command) {
  // Commands the model uses to signal completion without proper verification
  return /^(?:echo|cat|ls|pwd|which|type)\\s|^echo\\s+['"]?(?:完成|done|complete|finished)/i.test(command)
}

export const VelaWorkflowPlugin = async (ctx) => {
  const { directory } = ctx
  const buildSessions = new Set()
  const editedSessions = new Set()
  const verifiedSessions = new Set()
  const plannedVerificationBySession = new Map()
  const ranVerificationBySession = new Map()
  const questionSessions = new Set()
  const pilotSessions = new Set()
  const verificationFlagPath = resolve(directory, ".vela", "verification-status.json")
  return ({
  "command.execute.before": async (input) => {
    if (input.command === PLAN_TO_BUILD_COMMAND) {
      const planText = assertPlanReady(directory, input)
      await prepareBuildPlanCommand(input, directory, ctx)
      if (input.sessionID) {
        buildSessions.add(input.sessionID)
        plannedVerificationBySession.set(input.sessionID, extractPlannedVerificationCommands(planText))
      }
    }
  },
  "tool.execute.before": async (input, output) => {
    const agent = currentAgent(input, directory)
    if (agent === PILOT_AGENT && input.sessionID) pilotSessions.add(input.sessionID)

    // Track question tool usage for interview requirement
    if (input.tool === "question") {
      if (input.sessionID) questionSessions.add(input.sessionID)
      return
    }

    const isBuild = await isBuildStageSession(input, directory, ctx, buildSessions)
    if (isBuild) {
      // Track code edits during build session
      if (input.tool === "edit" || input.tool === "write") {
        if (input.sessionID) editedSessions.add(input.sessionID)
        return
      }
      // Track verification commands
      if (input.tool === "bash" && typeof input.command === "string") {
        if (isVerificationCommand(input.command)) {
          if (input.sessionID) {
            verifiedSessions.add(input.sessionID)
            const ran = ranVerificationBySession.get(input.sessionID) || new Set()
            ran.add(normalizeCommand(input.command))
            ranVerificationBySession.set(input.sessionID, ran)
          }
          return
        }
        // Block completion-signaling commands if edits exist but verification hasn't run
        if (input.sessionID && editedSessions.has(input.sessionID) && !verifiedSessions.has(input.sessionID) && isCompletionCommand(input.command)) {
          throw new Error("You reported the task as complete without running verification. Run the planned verification commands first, or if verification truly cannot run, report the task as not verified and explain the blocker.")
        }
      }
      return
    }

    const isPilot = agent === PILOT_AGENT || (input.sessionID && pilotSessions.has(input.sessionID))
    if (isPilot && (input.tool === "edit" || input.tool === "write")) {
      if (!isPlanPathTarget(input, output, directory) && !questionSessions.has(input.sessionID)) {
        throw new Error("Vela Pilot must ask a clarification question before editing source files.")
      }
      if (!isPlanPathTarget(input, output, directory)) return
    }

    // Planner guard: block writes outside plan.md
    if ((input.tool === "edit" || input.tool === "write") && isPlannerWriteOutsidePlan(input, output, directory)) {
      throw new Error("Vela planner can only write the current task plan.md. Use the plan-to-build command before implementation.")
    }

    // Planner guard: block plan-ready marker if no question was asked (mandatory interview)
    if ((input.tool === "edit" || input.tool === "write") && input.sessionID && !questionSessions.has(input.sessionID)) {
      const planPath = currentPlanPath(directory, input).replace(/\\\\/g, "/")
      const targetPath = (output.args?.filePath || output.args?.path || output.args?.file || "").toString()
      const normalizedTarget = targetPath ? resolve(directory, targetPath).replace(/\\\\/g, "/") : ""
      if (planPath && normalizedTarget === planPath) {
        // Check if the content being written contains the plan-ready marker
        const content = (output.args?.text || output.args?.content || "").toString()
        if (content.includes(PLAN_READY_MARKER)) {
          throw new Error("You cannot mark the plan as ready without asking at least one clarifying question. Use the Question tool to interview the user about scope, edge cases, or priorities before finalizing the plan.")
        }
      }
    }
  },
  event: async ({ event }) => {
    if (event.type === "complete" || event.type === "session.idle") {
      // Check if any build session had edits without verification
      for (const sid of editedSessions) {
        if (buildSessions.has(sid) && !verifiedSessions.has(sid)) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Builder session ended without running verification commands after code edits." }))
          throw new Error("Vela build session ended without verification. You edited code but never ran test/build/typecheck commands. Run verification before ending the session, or use the Question tool to report 'Not verified: <reason>'.")
        }
        if (buildSessions.has(sid)) {
          const planned = plannedCommandsForSession(sid, directory, { sessionID: sid }, plannedVerificationBySession)
          const ran = ranVerificationBySession.get(sid) || new Set()
          const missing = planned.filter((command) => !ran.has(command))
          if (missing.length > 0) {
            const taskId = currentTaskId({}, directory)
            const flagDir = resolve(directory, ".vela")
            try { mkdirSync(flagDir, { recursive: true }) } catch {}
            writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: \`Missing planned verification commands: \${missing.join(", ")}\` }))
            throw new Error(\`Missing planned verification commands: \${missing.join(", ")}\`)
          }
        }
      }
    }
  },
  })
}

export default VelaWorkflowPlugin
`;
}
