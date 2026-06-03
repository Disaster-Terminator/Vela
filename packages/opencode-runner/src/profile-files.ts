import { VELA_BUILDER_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND, VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

export type VelaOpenCodeProfileFile = {
  path: string;
  content: string;
};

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
      path: "agents/vela-plan.md",
      content: plannerPrompt()
    },
    {
      path: "agents/vela-build.md",
      content: builderPrompt()
    },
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

function plannerPrompt(): string {
  return [
    "# Vela Planner",
    "",
    "You are the planning agent for a Vela task. Communicate with the user in natural Chinese by default.",
    "",
    "Your job:",
    "- understand the user's actual requirement;",
    "- inspect the real repository with read/search/LSP tools;",
    "- ask OpenCode-native questions when ambiguity changes implementation;",
    "- write and maintain exactly one plan file: `.vela/tasks/<taskId>/plan.md`;",
    "- stop after the plan is ready; do not implement.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    "The plan must contain goal, clarified answers or blockers, inspected paths, implementation scope, non-goals, ordered steps, verification commands, and risks.",
    "",
    "Clarification decision:",
    "- If repository evidence or the user's wording leaves implementation-affecting ambiguity, ask an OpenCode-native question before marking the plan ready.",
    "- If the task is clear enough to plan without another question, include a `No clarification needed` section explaining why.",
    "- Record answered questions, remaining blockers, or the no-clarification rationale inside the plan.",
    "",
    "Post-plan decision:",
    "- After writing a ready plan, use the OpenCode-native Question tool to ask the user what to do next.",
    "- Offer these choices: execute the plan by typing `/build-plan`; request high-standard review as a placeholder for a later multi-agent issue; or continue revising the plan.",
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
import { basename, resolve } from "node:path"

const PLANNER_AGENT = ${JSON.stringify(VELA_PLANNER_AGENT)}
const PLAN_TO_BUILD_COMMAND = ${JSON.stringify(VELA_PLAN_TO_BUILD_COMMAND)}
const PLAN_READY_MARKER = ${JSON.stringify(VELA_PLAN_READY_MARKER)}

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
  if (input.agent && input.agent !== PLANNER_AGENT) return false
  const filePath = output.args?.filePath || output.args?.path || output.args?.file
  if (!filePath) return false
  const normalized = resolve(directory, String(filePath)).replace(/\\\\/g, "/")
  const planPath = currentPlanPath(directory, input).replace(/\\\\/g, "/")
  return planPath && normalized !== planPath
}

function isVerificationCommand(command) {
  // Match common test/build/verify command patterns
  return /(?:^|\\s+)(?:pnpm|npm|yarn|bun)\\s+(?:run\\s+)?(?:test|build|typecheck|check)|(?:^|\\s+)(?:node\\s+[^\\s]*test|vitest|jest|mocha|ava|tape|nyc)/.test(command)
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
  const verificationFlagPath = resolve(directory, ".vela", "verification-status.json")
  return ({
  "command.execute.before": async (input) => {
    if (input.command === PLAN_TO_BUILD_COMMAND) {
      assertPlanReady(directory, input)
      await prepareBuildPlanCommand(input, directory, ctx)
      if (input.sessionID) buildSessions.add(input.sessionID)
    }
  },
  "tool.execute.before": async (input, output) => {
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
          if (input.sessionID) verifiedSessions.add(input.sessionID)
          return
        }
        // Block completion-signaling commands if edits exist but verification hasn't run
        if (input.sessionID && editedSessions.has(input.sessionID) && !verifiedSessions.has(input.sessionID) && isCompletionCommand(input.command)) {
          throw new Error("You reported the task as complete without running verification. Run the planned verification commands first, or if verification truly cannot run, report the task as not verified and explain the blocker.")
        }
      }
      return
    }
    if ((input.tool === "edit" || input.tool === "write") && isPlannerWriteOutsidePlan(input, output, directory)) {
      throw new Error("Vela planner can only write the current task plan.md. Use the plan-to-build command before implementation.")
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
      }
    }
  },
  })
}

export default VelaWorkflowPlugin
`;
}
