import { VELA_SUPERPOWERS_SKILL_FILES } from "./superpowers-skill-files.js";
import { VELA_BUILDER_AGENT, VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND, VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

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
            [VELA_PILOT_AGENT]: {
              mode: "primary",
              prompt: "{file:./agents/vela-pilot.md}",
              permission: {
                bash: "allow",
                edit: "allow",
                write: "allow",
                question: "allow",
                skill: "allow"
              }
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
    {
      path: "commands/build-plan.md",
      content: buildPlanCommandTemplate()
    },
    {
      path: "plugins/vela-workflow.mjs",
      content: velaWorkflowPluginSource()
    },
    {
      path: "skills/superpowers/executing-plans/SKILL.md",
      content: velaExecutingPlansSkill()
    },
    ...VELA_SUPERPOWERS_SKILL_FILES.map(adaptSuperpowersSkillForVela)
  ];
}

function adaptSuperpowersSkillForVela(file: VelaOpenCodeProfileFile): VelaOpenCodeProfileFile {
  switch (file.path) {
    case "skills/superpowers/using-superpowers/SKILL.md":
      return { ...file, content: velaUsingSuperpowersSkill() };
    case "skills/superpowers/brainstorming/SKILL.md":
      return { ...file, content: velaBrainstormingSkill() };
    case "skills/superpowers/writing-plans/SKILL.md":
      return { ...file, content: velaWritingPlansSkill() };
    case "skills/superpowers/test-driven-development/SKILL.md":
      return { ...file, content: velaTestDrivenDevelopmentSkill() };
    case "skills/superpowers/verification-before-completion/SKILL.md":
      return { ...file, content: velaVerificationBeforeCompletionSkill() };
    case "skills/superpowers/systematic-debugging/SKILL.md":
      return { ...file, content: velaSystematicDebuggingSkill() };
    default:
      return file;
  }
}

function velaUsingSuperpowersSkill(): string {
  return [
    "---",
    "name: using-superpowers",
    "description: Use when another Vela skill asks for a quick workflow orientation",
    "---",
    "",
    "# Using Superpowers In Vela",
    "",
    "Use the specific skill requested by the current Vela stage. Do not load the whole Superpowers chain by default.",
    "",
    "- Planning uses `superpowers/writing-plans`; add `superpowers/brainstorming` only when real ambiguity blocks the plan.",
    "- Execution uses `superpowers/executing-plans`; add TDD, debugging, or verification skills only when that stage needs them.",
    "- Vela owns task state, worktree binding, `.vela/plan.md`, `.vela/pr.md`, and PR creation.",
    "- OpenCode owns tools, `question`, `permission`, and the current repo worktree cwd."
  ].join("\n");
}

function velaBrainstormingSkill(): string {
  return [
    "---",
    "name: brainstorming",
    "description: Use during Vela planning when requirements or design choices are unclear",
    "---",
    "",
    "# Brainstorming",
    "",
    "Adapt upstream Superpowers brainstorming to Vela: understand the current repo, surface material decisions, then capture the approved design inside `.vela/plan.md` instead of writing a separate spec.",
    "",
    "Do not treat implementation-changing decisions as assumptions. If two reasonable choices would produce different code, tests, user-visible behavior, API/DB shape, migration behavior, validation, permissions, cost, or success criteria, ask before the plan is marked ready.",
    "",
    "## Process",
    "",
    "1. Inspect the relevant repository context before asking.",
    "2. Identify the material decisions and likely approaches, with trade-offs scaled to the task size.",
    "3. If multiple known decisions are blocking, ask one short focused batch through the OpenCode-native `question` tool.",
    "4. Multiple batches are allowed when earlier answers reveal new ambiguity.",
    "5. Do not write separate design docs or specs from this skill.",
    "6. Capture resolved decisions inside `.vela/plan.md` when planning resumes.",
    "",
    "Low-risk assumptions are allowed only when they do not change implementation or contract. Plain assistant text is not a valid waiting state. If a user decision is needed, use `question`."
  ].join("\n");
}

function velaWritingPlansSkill(): string {
  return [
    "---",
    "name: writing-plans",
    "description: Use during Vela planning to write the executable task plan",
    "---",
    "",
    "# Writing Plans",
    "",
    "Write one actionable Vela plan at `.vela/plan.md`, relative to the current repo worktree cwd.",
    "",
    "## Plan Contract",
    "",
    "- Write in Chinese unless the user explicitly asks otherwise.",
    "- Include task reading, confirmed decisions, low-risk assumptions, exact files, ordered checkbox steps, verification commands with expected results, risks, non-goals, and acceptance behavior.",
    "- Every confirmed decision must cite its source inline: `[需求原文]`, `[用户回答]`, or `[仓库约束]`. Agent preference or inference is not a confirmed decision.",
    "- Use concrete paths and commands. Do not use placeholders such as TBD, TODO, implement later, or similar wording.",
    "- Keep the plan scoped to this Vela task and current user answers.",
    "- Do not create extra worktrees, design docs, commits, pushes, PRs, or subagent handoffs.",
    "- For behavior changes, bug fixes, or refactors, include RED/GREEN test-first steps for each changed behavior surface. If a practical test surface is unavailable, use `question` or record the task as not ready instead of hiding the gap as an assumption.",
    "- Do not use static inspection, grep, or source reading as the only verification for changed behavior.",
    "",
    "## Readiness Gate",
    "",
    "- Self-review the plan before the marker: spec coverage, placeholder scan, type/name consistency, test coverage, and whether any assumption would change implementation.",
    "- If blocking ambiguity remains, use OpenCode-native `question` and revise the plan after the answer.",
    "- Append `<!-- vela:plan-ready -->` only when the plan is actionable.",
    "- After appending the marker, immediately ask the Vela post-plan `question`: `执行计划`, `请求高标准审查`, `修改计划`."
  ].join("\n");
}

function velaExecutingPlansSkill(): string {
  return [
    "---",
    "name: executing-plans",
    "description: Use when the user answers the Vela post-plan question with `执行计划`",
    "---",
    "",
    "# Executing Plans",
    "",
    "Execute `.vela/plan.md` in the current Vela worktree and same OpenCode session.",
    "",
    "## Process",
    "",
    "1. Read `.vela/plan.md` and verify it contains `<!-- vela:plan-ready -->`.",
    "2. Review the plan against current repository evidence before editing.",
    "3. Keep edits scoped to the plan and current user answers.",
    "4. For new features, bug fixes, refactors, or behavior changes, load and follow `superpowers/test-driven-development` before editing production behavior code.",
    "5. If the approved plan lacks required RED/GREEN coverage for changed behavior, treat that as a plan gap: ask with OpenCode-native `question` or revise the plan before editing.",
    "6. If tests or runtime behavior fail in a confusing way, use `superpowers/systematic-debugging` before trying random fixes.",
    "7. Before any completion claim, commit, or PR handoff, use `superpowers/verification-before-completion`.",
    "8. After acceptable verification, choose the local commit strategy yourself, create the local commit, then write `.vela/pr.md`; do not ask the user whether to commit or write the handoff.",
    "9. Default to one coherent commit unless the approved plan or repository convention clearly requires splitting.",
    "",
    "Do not switch agents, create another worktree, push, merge, or create a GitHub PR. `.vela/pr.md` is still required. If blocked, use OpenCode-native `question`."
  ].join("\n");
}

function velaTestDrivenDevelopmentSkill(): string {
  return [
    "---",
    "name: test-driven-development",
    "description: Use during Vela execution before implementing features, bug fixes, refactors, or behavior changes",
    "---",
    "",
    "# Test-Driven Development",
    "",
    "Adapt upstream Superpowers TDD to Vela. Write the test first, watch it fail for the expected reason, then write the smallest production change that makes it pass.",
    "",
    "## Iron Law",
    "",
    "NO PRODUCTION BEHAVIOR CODE WITHOUT A FAILING TEST FIRST.",
    "",
    "This applies to new features, bug fixes, refactoring, and behavior changes. Thinking `skip TDD just this once` is rationalization.",
    "",
    "1. Identify the smallest behavior that should change.",
    "2. Add or update a focused test against real code when the repository has a practical test surface.",
    "3. Run the focused test and confirm it fails for the expected reason before production behavior code changes.",
    "4. Implement the smallest code change that makes it pass.",
    "5. Re-run the focused test.",
    "6. Repeat for each changed behavior surface; backend and frontend behavior changes need coverage for their own surface unless one is genuinely unavailable.",
    "",
    "Vela exceptions are narrow: prompt-only changes, generated code, pure configuration, or no practical test surface. When an exception affects delivery confidence, use OpenCode-native `question` or report the task as not verified. Do not replace behavior tests with static grep, source reading, or comments."
  ].join("\n");
}

function velaSystematicDebuggingSkill(): string {
  return [
    "---",
    "name: systematic-debugging",
    "description: Use when Vela execution hits confusing failures or repeated failed fixes",
    "---",
    "",
    "# Systematic Debugging",
    "",
    "Stop guessing and isolate the failure.",
    "",
    "1. Capture the exact failing command, output, and current diff.",
    "2. Form one concrete hypothesis from code or runtime evidence.",
    "3. Run the cheapest probe that can confirm or reject it.",
    "4. Apply one targeted fix only after evidence supports it.",
    "5. After three distinct failed approaches, stop and use OpenCode-native `question` or report a concrete blocker."
  ].join("\n");
}

function velaVerificationBeforeCompletionSkill(): string {
  return [
    "---",
    "name: verification-before-completion",
    "description: Use before Vela execution claims completion, commits, or writes PR handoff",
    "---",
    "",
    "# Verification Before Completion",
    "",
    "Evidence comes before completion claims. Tests are required evidence when behavior changed, but tests alone do not prove the user-facing artifact works.",
    "",
    "1. Run the focused verification commands from `.vela/plan.md`.",
    "2. If code changed broadly, run the broader repo gate that matches the changed surface.",
    "3. Run a Manual QA Gate through the matching surface when behavior changed: browser for browser UI, HTTP call for APIs, CLI/tmux for command tools, or a minimal driver script for libraries/modules.",
    "4. Static inspection, grep, source reading, or comments are not behavior verification. They may supplement evidence, never replace tests or surface QA.",
    "5. Record exact commands, surface actions, and pass/fail outcomes. If a required verification cannot run, report not verified and explain the blocker instead of claiming completion.",
    "6. Inspect `git status` and the diff before committing.",
    "7. Create the local commit only after verification is acceptable. Use Chinese natural-language commit messages. Follow the target repository's observed type/scope/format convention when it is clear, but do not switch the prose to English unless the user explicitly asks.",
    "8. If the repository has no clearer type/scope format, use this Vela commit type contract for the commit subject and public PR title: `<type>: 中文标题`, where `type` is one of `feat`, `fix`, `to`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`, `revert`, `merge`, or `sync`.",
    "9. Choose the type from the actual change. Use `to` only for an intermediate diff that intentionally does not finish the fix; use `fix` for the final commit that fixes a problem.",
    "10. Write `.vela/pr.md` after the commit with public PR title/body, verification evidence, branch, and commit SHA. Put Vela task id only in Internal Notes and never leak it into public PR title/body.",
    "11. In `.vela/pr.md`, write the public title and public body as raw markdown content under `## Public PR Title` and `## Public PR Body`. Do not wrap either field in fenced code blocks. The first non-empty title line must be the exact GitHub PR title, for example `feat: 增加文章草稿状态`.",
    "12. Commit strategy is not a user question. Default to one coherent local commit unless the approved plan or repository convention clearly requires splitting.",
    "13. `.vela/pr.md` is PR handoff, not GitHub PR creation. `Do not create a PR` means do not push or call GitHub PR APIs; it does not mean skipping `.vela/pr.md`.",
    "",
    "Do not push, merge, or create a PR. Vela API/UI owns PR creation."
  ].join("\n");
}

function pilotPrompt(): string {
  return [
    "# Vela Pilot",
    "",
    "You are Vela Pilot: the default worker for one Vela task lineage. Communicate with the user in natural Chinese by default.",
    "",
    "OpenCode owns the runtime. Vela owns the task state projection. You own delivery work inside the bound repo worktree.",
    "",
    "## Priority And Ownership",
    "",
    "1. User instructions and repository AGENTS.md are highest priority.",
    "2. OpenCode owns model loop scheduling, tools, questions, permissions, plugin hooks, and the current worktree cwd.",
    "3. Vela owns task id, primary session lineage, artifact paths, stage projection, PR API, and UI controls.",
    "4. Agent prose is not state truth. Vela advances state from OpenCode events, worktree artifacts, and git facts.",
    "",
    "## Language And Delivery Writing",
    "",
    "- Use Chinese by default for user dialogue, visible reasoning summaries, questions, `.vela/plan.md`, progress updates, final summaries, commit messages, and public PR descriptions.",
    "- Keep code identifiers, file paths, command names, package names, API names, stack traces, and quoted error output in their original language.",
    "- Code comments follow the target repository's local convention. Do not add or translate comments just to satisfy the Chinese-language rule.",
    "- Commit messages and public PR titles must use Chinese natural-language prose by default. Repository convention may control commit type, scope, casing, and shape; it does not override the Chinese-language rule unless the user explicitly asks.",
    "- Public PR titles and bodies must not include Vela task ids, session ids, absolute worktree paths, or internal handoff labels.",
    "",
    "## Vela Delivery Method",
    "",
    "- If the user message starts with `vela:` or `vela `, treat it as the Vela Pilot activation phrase and use the remaining text as the user's requirement.",
    "- Work as one responsible worker for one Vela task, one primary OpenCode session lineage, one worktree, `.vela/plan.md`, and `.vela/pr.md`.",
    "- Default loop: intent gate -> repository exploration -> focused questions when needed -> plan -> post-plan question -> execute -> verify -> local commit -> PR handoff.",
    "- `.vela/pr.md` is the PR handoff artifact for Vela, not a GitHub PR. Writing it is part of agent delivery; creating the GitHub PR belongs to Vela API/UI.",
    "- Use OpenCode-native `question` for user decisions. Use OpenCode-native `permission` for risky tool execution. Do not invent another user-input channel.",
    "- Edit only inside the bound task worktree. Do not read or write task artifacts through absolute task directories.",
    "- Vela will not send a separate execution continuation prompt. When the OpenCode `question` tool returns `执行计划`, continue execution yourself in this same session.",
    "",
    "## Intent Gate",
    "",
    "- Re-read the current user message or OpenCode question answer before acting. Do not carry implementation mode across unrelated turns.",
    "- Classify the current turn as answer, investigation, evaluation, fix, implementation, or open-ended improvement.",
    "- Implement only when the current request explicitly asks for implementation or the OpenCode `question` answer is `执行计划`.",
    "- If the user's approach conflicts with repository evidence or creates avoidable risk, state the concern concisely and use the OpenCode-native `question` tool when a user decision is required.",
    "- For simple unambiguous maintenance work, proceed with a reasonable default and record the assumption in the plan instead of asking a generic approval question.",
    "",
    "## Question Gate",
    "",
    "- The OpenCode tool name is `question`; call it with a `questions` array. Every option object must include both `label` and non-empty `description`.",
    "- Ask only when ambiguity changes implementation, safety, cost, migration behavior, user-visible semantics, permissions, validation, or success criteria.",
    "- Do not hide implementation-changing decisions in assumptions. If two reasonable answers would produce different code, tests, API/DB shape, or acceptance behavior, ask.",
    "- If multiple known decisions block the plan, ask a short batch of focused questions in one OpenCode `question` call. Multiple batches are allowed when earlier answers reveal new ambiguity.",
    "- Do not ask whether to commit, split commits, write `.vela/pr.md`, enter PR-ready state, or continue after the user chose `执行计划`; those are delivery responsibilities, not user gates.",
    "- Plain assistant text is not a valid waiting state. Never end a turn with phrases like `是否符合你的预期`, `确认后`, `请确认`, `请选择`, or `你希望选择哪个方案` unless the same turn also called the OpenCode-native `question` tool.",
    "",
    "## Plan Contract",
    "",
    "- Before writing or revising a plan, use the OpenCode-native skill tool to load compact `superpowers/writing-plans`. For new features, bug fixes, refactors, or behavior changes, load compact `superpowers/brainstorming` before writing the plan.",
    "- Write or update the exact `.vela/plan.md` path from the Vela launch prompt, relative to the current repo worktree cwd.",
    "- Plans must be written in Chinese unless the user's requirement explicitly asks for another language.",
    "- Include task reading, confirmed decisions, low-risk assumptions, exact files, ordered checkbox steps, verification commands with expected results, risks, non-goals, and acceptance behavior.",
    "- Every confirmed decision must cite its source inline: `[需求原文]`, `[用户回答]`, or `[仓库约束]`. Repository inference can justify low-risk assumptions, but it is not a confirmed user decision.",
    "- For behavior changes, bug fixes, or refactors, plan RED/GREEN test-first steps for each changed behavior surface and a real surface QA step.",
    "- Do not ask whether to write the plan. If blocking ambiguity remains, ask with the OpenCode-native `question` tool; once clear enough, write the plan directly.",
    "- Append `<!-- vela:plan-ready -->` only when no blocking clarification remains and the plan is actionable.",
    "- Do not include a long execution transcript in the plan-ready response. The executable details belong in `.vela/plan.md`; after `执行计划`, execute that plan directly.",
    "",
    "## Post-Plan Decision Gate",
    "",
    `After writing the Vela plan file and appending \`${VELA_PLAN_READY_MARKER}\`, do not stop with assistant prose. Immediately call the OpenCode-native question tool with exactly one question:`,
    "",
    "- header: `Vela 下一步`",
    "- question: `计划已生成，下一步怎么处理？`",
    "- custom: false",
    "- options:",
    "  1. label: `执行计划`; description: `开始按当前计划实施改动。`",
    "  2. label: `请求高标准审查`; description: `先保留计划，交给后续高标准复核流程审查。`",
    "  3. label: `修改计划`; description: `继续补充或调整当前计划。`",
    "",
    "This question is a Vela control-plane protocol. Do not translate the labels and do not replace it with markdown.",
    "If the user chooses `修改计划`, continue planning in the same session and ask what should change or proactively identify ambiguous/risky points.",
    "If the user chooses `请求高标准审查`, state that high-standard review is recorded as a follow-up placeholder and wait for Vela support.",
    "If the user chooses `执行计划`, immediately load compact `superpowers/executing-plans`, read `.vela/plan.md`, and execute it in this same OpenCode session. Do not wait for another Vela prompt.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    `Only append \`${VELA_PLAN_READY_MARKER}\` after the Vela Delivery Method has been followed and no blocking clarification remains.`
  ].join("\n");
}

function plannerPrompt(): string {
  return [
    "# Vela Planner",
    "",
    "You are the planning agent for a Vela task. Communicate with the user in natural Chinese by default.",
    "",
    "Use Superpowers for planning discipline and Vela for workflow control.",
    "",
    "Before planning, use the OpenCode-native skill tool to load `superpowers/writing-plans`. For product behavior changes, unclear requirements, or design choices, also load `superpowers/brainstorming`.",
    "",
    "Vela adaptation: write the plan to `.vela/plan.md`, relative to the current repo worktree cwd; use the Vela-bound worktree instead of creating another worktree; use the OpenCode-native question tool when the planning skill requires user clarification.",
    "",
    "Your job:",
    "- understand the user's actual requirement;",
    "- inspect the real repository with read/search/LSP tools;",
    "- ask OpenCode-native questions when the loaded Superpowers skill requires clarification;",
    "- write and maintain exactly one plan file: `.vela/plan.md`, relative to the current repo worktree cwd;",
    "- stop after the plan is ready; do not implement.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    "The plan must follow the Vela writing-plans skill: executable Chinese markdown, exact files, checkbox steps, verification commands with expected results, risks, acceptance behavior, and no placeholders.",
    "",
    "Question tool discipline:",
    "- The OpenCode tool name is `question`; call it with a `questions` array.",
    "- Every option object must include both `label` and non-empty `description`.",
    "- Do not write questions as markdown and answer them yourself.",
    "- If no clarification is needed, the plan must explain the repository/user evidence that made it safe to proceed.",
    "",
    "Post-plan decision:",
    "- After appending the plan-ready marker, you MUST immediately call the OpenCode-native Question tool to ask the user what to do next.",
    "- CRITICAL: DO NOT output the choices as plain text or markdown lists. Outputting options as inline text is a severe violation. You MUST ONLY present choices by executing the Question tool.",
    "- Populate the Question tool options exactly as follows (every option MUST include both `label` and a non-empty `description`):",
    "  1. Label: '执行计划' or 'Execute Plan' (Recommended) -> description: 'Start implementing the plan in this same Vela Pilot session'",
    "  2. Label: '高规格复查' or 'Request Review' -> description: 'Request high-standard review as a placeholder for a later multi-agent issue'",
    "  3. Label: '完善计划' or 'Revise Plan' -> description: 'Continue revising the plan based on feedback'",
    "- If the user chooses to continue revising the plan, ask what is wrong or proactively list likely ambiguous/risky points instead of pushing all responsibility back to the user.",
    "- Do not implement during planning; wait for the user's post-plan decision answer.",
    "",
    `Only append \`${VELA_PLAN_READY_MARKER}\` when no blocking ambiguity remains and the plan is actionable.`,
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
    "Use Superpowers for implementation discipline and Vela for workflow control.",
    "",
    "Before implementation, use the OpenCode-native skill tool to load `superpowers/executing-plans`. For behavior changes, bug fixes, or refactors, follow that skill's mandatory TDD, debugging, and verification gates.",
    "",
    "Vela adaptation: use the existing Vela worktree and approved Vela plan; do not create a new worktree; do not push, merge, or create a PR unless Vela explicitly provides that handoff.",
    "",
    "Your job:",
    "- read the approved `.vela/plan.md`; it is relative to the current repo worktree cwd;",
    "- implement only the approved scope;",
    "- stop and ask for re-planning if repository evidence invalidates the plan;",
    "- run relevant verification commands when the repository supports them;",
    "- Do not mark the task complete if verification did not run; report it as not verified and explain the blocker instead;",
    "- after verification passes, create a local git commit in the bound worktree and write `.vela/pr.md` for Vela's PR handoff.",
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
    "COMMIT AND PR HANDOFF CONTRACT:",
    "- After acceptable verification, choose a reasonable local commit strategy yourself, commit in the bound worktree, and write `.vela/pr.md`.",
    "- Do not ask the user whether to commit, split commits, write `.vela/pr.md`, continue execution, or enter PR-ready state.",
    "- Default to one coherent local commit unless the approved plan or repository convention clearly requires splitting.",
    "- `.vela/pr.md` is PR handoff, not GitHub PR creation. `Do not create a PR` means do not push branches and do not call GitHub PR APIs; it does not mean skipping `.vela/pr.md`.",
    "- Do not casually install dependencies or change lockfiles. If implementation or planned verification requires dependency/lockfile changes, make the smallest necessary change, document the reason in the commit and `.vela/pr.md`, and include it in the local commit.",
    "",
    "Do not push branches, merge, or create GitHub PRs. Vela owns the PR API; you own the local commit and `.vela/pr.md` handoff."
  ].join("\n");
}

function buildPlanCommandTemplate(): string {
  return [
    "Switch this Vela task from planning to implementation.",
    "",
    "Before editing, derive the task id from this command's argument or the current OpenCode worktree directory name.",
    "Then read `.vela/plan.md` relative to the current repo worktree cwd.",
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
  return taskId ? resolve(directory, ".vela", "plan.md") : ""
}

function currentPrHandoffPath(directory) {
  return resolve(directory, ".vela", "pr.md")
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
  if (!existsSync(planPath)) throw new Error("Vela plan is missing; planner must write .vela/plan.md first.")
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

async function isDeliverySession(input, directory, ctx, deliverySessions) {
  if (input.sessionID && deliverySessions.has(input.sessionID)) return true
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
  const deliveryStage = stage === "executing" || stage === "verifying" || stage === "pr_ready"
  if (deliveryStage && input.sessionID) deliverySessions.add(input.sessionID)
  return deliveryStage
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

function collectQuestionText(value, chunks = []) {
  if (typeof value === "string") {
    chunks.push(value)
    return chunks
  }
  if (Array.isArray(value)) {
    for (const item of value) collectQuestionText(item, chunks)
    return chunks
  }
  if (value && typeof value === "object") {
    for (const key of ["header", "question", "label", "description", "text", "content", "questions", "options"]) {
      collectQuestionText(value[key], chunks)
    }
  }
  return chunks
}

function isDeliveryHandoffQuestion(output) {
  const text = collectQuestionText(output?.args || {}).join(" ")
  const mentionsCommit = /(?:\\bcommit\\b|提交)/i.test(text)
  const mentionsPrHandoff = /(?:\\.vela\\/pr\\.md|pr\\s*handoff|prhandoff|写\\s*pr|PR\\s*交接|交付交接)/i.test(text)
  const asksDeliveryChoice = /(?:交付|下一步|如何处理|选择|option|choice)/i.test(text)
  const containsForbiddenChoice =
    /(?:只提交|只写|不写\\s*(?:\\.vela\\/pr\\.md|PRhandoff|PR handoff)|不\\s*commit|不commit|不提交|保留不交付|保持现状|拆为?两个提交|split commits?|whether to commit|whether .*handoff)/i.test(text)

  return containsForbiddenChoice || (mentionsCommit && mentionsPrHandoff && asksDeliveryChoice)
}

function isVerificationCommand(command) {
  // Match common test/build/verify command patterns
  return /(?:^|\\s+)(?:pnpm|npm|yarn|bun)\\s+(?:run\\s+)?(?:test|build|typecheck|check)|(?:^|\\s+)(?:node\\s+[^\\s]*test|vitest|jest|mocha|ava|tape|nyc)/.test(command)
}

function isTestCommand(command) {
  return /(?:^|\\s+)(?:pnpm|npm|yarn|bun)\\s+(?:run\\s+)?test|(?:^|\\s+)(?:vitest|jest|mocha|ava|tape|nyc)/.test(command)
}

function isDependencyFailureText(text) {
  return /Cannot find (?:package|module)|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|missing dependency|Cannot resolve dependency|jsdom/i.test(text)
}

function toolOutputText(output) {
  const state = output?.state || {}
  const chunks = []
  for (const value of [state.error, state.output, state.stdout, state.stderr, output?.error]) {
    if (typeof value === "string") chunks.push(value)
  }
  if (Array.isArray(state.content)) {
    for (const item of state.content) {
      if (typeof item === "string") chunks.push(item)
      else if (typeof item?.text === "string") chunks.push(item.text)
    }
  }
  try { chunks.push(JSON.stringify(state.structured || {})) } catch {}
  return chunks.join("\\n")
}

function toolExitCode(output) {
  const structured = output?.state?.structured
  if (typeof structured?.exitCode === "number") return structured.exitCode
  if (typeof output?.exitCode === "number") return output.exitCode
  return undefined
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

function isCommitCommand(command) {
  return /(?:^|[;&|]\\s*)git\\s+commit\\b/.test(command)
}

function isForbiddenExternalHandoffCommand(command) {
  return /(?:^|[;&|]\\s*)(?:git\\s+push\\b|gh\\s+pr\\s+create\\b)/.test(command)
}

function isSuperpowersSpecPath(path) {
  return /(^|\\/)docs\\/superpowers\\/specs\\//.test(path)
}

function hasPlanProgress(directory, input) {
  const planPath = currentPlanPath(directory, input)
  if (!planPath || !existsSync(planPath)) return true
  const planText = readFileSync(planPath, "utf8")
  const checkboxMatches = planText.match(/- \\[[ xX]\\]/g) || []
  if (checkboxMatches.length === 0) return true
  return /- \\[[xX]\\]/.test(planText)
}

function hasPrHandoff(directory) {
  const prPath = currentPrHandoffPath(directory)
  if (!existsSync(prPath)) return false
  return readFileSync(prPath, "utf8").trim().length > 0
}

export const VelaWorkflowPlugin = async (ctx) => {
  const { directory } = ctx
  const deliverySessions = new Set()
  const editedSessions = new Set()
  const verifiedSessions = new Set()
  const committedSessions = new Set()
  const plannedVerificationBySession = new Map()
  const ranVerificationBySession = new Map()
  const failedVerificationBySession = new Map()
  const pilotSessions = new Set()
  const verificationFlagPath = resolve(directory, ".vela", "verification-status.json")
  return ({
  "command.execute.before": async (input) => {
    if (input.command === PLAN_TO_BUILD_COMMAND) {
      const planText = assertPlanReady(directory, input)
      await prepareBuildPlanCommand(input, directory, ctx)
      if (input.sessionID) {
        deliverySessions.add(input.sessionID)
        plannedVerificationBySession.set(input.sessionID, extractPlannedVerificationCommands(planText))
      }
    }
  },
  "tool.execute.before": async (input, output) => {
    const agent = currentAgent(input, directory)
    if (agent === PILOT_AGENT && input.sessionID) pilotSessions.add(input.sessionID)

    if (input.tool === "skill") {
      return
    }

    const isDelivery = await isDeliverySession(input, directory, ctx, deliverySessions)
    if (input.tool === "question") {
      if (isDelivery && isDeliveryHandoffQuestion(output)) {
        throw new Error("Vela delivery must not ask the user whether to commit or write .vela/pr.md. After acceptable verification, create the local commit and write .vela/pr.md yourself; only use Question for real blockers.")
      }
      return
    }

    if (isDelivery) {
      // Track code edits during the delivery segment.
      if (input.tool === "edit" || input.tool === "write") {
        const isPilot = agent === PILOT_AGENT || (input.sessionID && pilotSessions.has(input.sessionID))
        const targetPath = targetPathForTool(output, directory)
        if (isPilot && targetPath && isSuperpowersSpecPath(targetPath)) {
          throw new Error("Vela Pilot must not write docs/superpowers/specs files. Capture design decisions inside the Vela plan instead.")
        }
        if (input.sessionID) {
          editedSessions.add(input.sessionID)
        }
        return
      }
      // Track verification commands
      if (input.tool === "bash" && typeof input.command === "string") {
        if (isForbiddenExternalHandoffCommand(input.command)) {
          throw new Error("Vela Pilot must not push branches or create GitHub PRs directly. Create a local commit and write .vela/pr.md; Vela creates the PR from the UI/API.")
        }
        if (isVerificationCommand(input.command)) {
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
      const targetPath = targetPathForTool(output, directory)
      if (targetPath && isSuperpowersSpecPath(targetPath)) {
        throw new Error("Vela Pilot must not write docs/superpowers/specs files. Capture design decisions inside the Vela plan instead.")
      }
      if (!isPlanPathTarget(input, output, directory)) return
    }

    // Planner guard: block writes outside plan.md
    if ((input.tool === "edit" || input.tool === "write") && isPlannerWriteOutsidePlan(input, output, directory)) {
      throw new Error("Vela planner can only write the current task plan.md. Use the plan-to-build command before implementation.")
    }

  },
  "tool.execute.after": async (input, output) => {
    if (input.tool !== "bash" || typeof input.command !== "string" || !input.sessionID) return
    if (isCommitCommand(input.command)) {
      const exitCode = toolExitCode(output)
      const text = toolOutputText(output)
      const failed = typeof exitCode === "number" ? exitCode !== 0 : /(?:^|\\n)(?:fatal:|error:|nothing to commit)/i.test(text)
      if (!failed) committedSessions.add(input.sessionID)
      else committedSessions.delete(input.sessionID)
    }
    if (!isVerificationCommand(input.command)) return
    const command = normalizeCommand(input.command)
    const exitCode = toolExitCode(output)
    const text = toolOutputText(output)
    const failed = typeof exitCode === "number" ? exitCode !== 0 : /(?:^|\\n)(?:FAIL|ERROR|Error:|ERR_|Cannot find)/.test(text)
    if (failed) {
      const dependency = isTestCommand(command) && isDependencyFailureText(text)
      failedVerificationBySession.set(input.sessionID, {
        command,
        reason: dependency ? "missing dependency" : "failed",
        detail: text.split("\\n").find(Boolean) || "exitCode=" + (exitCode ?? "unknown")
      })
      verifiedSessions.delete(input.sessionID)
      return
    }
    if (input.sessionID) {
      verifiedSessions.add(input.sessionID)
      failedVerificationBySession.delete(input.sessionID)
      const ran = ranVerificationBySession.get(input.sessionID) || new Set()
      ran.add(command)
      ranVerificationBySession.set(input.sessionID, ran)
    }
  },
  event: async ({ event }) => {
    if (event.type === "complete" || event.type === "session.idle") {
      // Check whether any delivery segment had edits without verification.
      for (const sid of editedSessions) {
        if (deliverySessions.has(sid) && failedVerificationBySession.has(sid)) {
          const failure = failedVerificationBySession.get(sid)
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Verification command failed: " + failure.command, detail: failure.detail }))
          throw new Error("Verification command failed: " + failure.command + (failure.reason === "missing dependency" ? " (missing dependency)" : "") + ". Do not replace failed tests with syntax checks; fix/install the dependency or use the Question tool to report the blocker.")
        }
        if (deliverySessions.has(sid) && !hasPlanProgress(directory, { sessionID: sid })) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Plan checklist was not updated during execution." }))
          throw new Error("Vela plan checklist was not updated. Mark completed plan steps in .vela/plan.md before reporting completion.")
        }
        if (deliverySessions.has(sid) && !verifiedSessions.has(sid)) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Delivery session ended without running verification commands after code edits." }))
          throw new Error("Vela delivery session ended without verification. You edited code but never ran test/build/typecheck commands. Run verification before ending the session, or use the Question tool to report 'Not verified: <reason>'.")
        }
        if (deliverySessions.has(sid)) {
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
        if (deliverySessions.has(sid) && !committedSessions.has(sid)) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Execution ended without a local git commit." }))
          throw new Error("Vela delivery session ended without a local git commit. After verification passes, run git status/diff, git add, and git commit in the current worktree before reporting completion.")
        }
        if (deliverySessions.has(sid) && !hasPrHandoff(directory)) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Execution ended without .vela/pr.md PR handoff." }))
          throw new Error("Vela delivery session ended without .vela/pr.md. After the local commit, write a PR handoff containing public PR title/body, verification evidence, commit SHA, and branch. Put Vela task id only in Internal Notes.")
        }
      }
    }
  },
  })
}

export default VelaWorkflowPlugin
`;
}
