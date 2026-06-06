import { VELA_SUPERPOWERS_SKILL_FILES } from "./superpowers-skill-files.js";
import { VELA_BUILDER_AGENT, VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND, VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

export const VELA_WORKFLOW_CONTRACT_ID = "pilot-question-env-scope-gate-2026-06-06";

const SUPERPOWERS_EXECUTING_PLANS_SKILL_CONTENT = `---
name: executing-plans
description: Use when you have a written implementation plan to execute in a separate session with review checkpoints
---

# Executing Plans

## Overview

Load plan, review critically, execute all tasks, report when complete.

**Announce at start:** "I'm using the executing-plans skill to implement this plan."

**Note:** Tell your human partner that Superpowers works much better with access to subagents. The quality of its work will be significantly higher if run on a platform with subagent support (such as Claude Code or Codex). If subagents are available, use superpowers:subagent-driven-development instead of this skill.

## The Process

### Step 1: Load and Review Plan
1. Read plan file
2. Review critically - identify any questions or concerns about the plan
3. If concerns: Raise them with your human partner before starting
4. If no concerns: Create TodoWrite and proceed

### Step 2: Execute Tasks

For each task:
1. Mark as in_progress
2. Follow each step exactly (plan has bite-sized steps)
3. Run verifications as specified
4. Mark as completed

### Step 3: Complete Development

After all tasks complete and verified:
- Announce: "I'm using the finishing-a-development-branch skill to complete this work."
- **REQUIRED SUB-SKILL:** Use superpowers:finishing-a-development-branch
- Follow that skill to verify tests, present options, execute choice

## When to Stop and Ask for Help

**STOP executing immediately when:**
- Hit a blocker (missing dependency, test fails, instruction unclear)
- Plan has critical gaps preventing starting
- You don't understand an instruction
- Verification fails repeatedly

**Ask for clarification rather than guessing.**

## When to Revisit Earlier Steps

**Return to Review (Step 1) when:**
- Partner updates the plan based on your feedback
- Fundamental approach needs rethinking

**Don't force through blockers** - stop and ask.

## Remember
- Review plan critically first
- Follow plan steps exactly
- Don't skip verifications
- Reference skills when plan says to
- Stop when blocked, don't guess
- Never start implementation on main/master branch without explicit user consent

## Integration

**Required workflow skills:**
- **superpowers:using-git-worktrees** - Ensures isolated workspace (creates one or verifies existing)
- **superpowers:writing-plans** - Creates the plan this skill executes
- **superpowers:finishing-a-development-branch** - Complete development after all tasks
`;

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
          plugin: [`./plugins/vela-workflow.${VELA_WORKFLOW_CONTRACT_ID}.mjs`]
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
      path: `plugins/vela-workflow.${VELA_WORKFLOW_CONTRACT_ID}.mjs`,
      content: velaWorkflowPluginSource()
    },
    {
      path: "skills/superpowers/executing-plans/SKILL.md",
      content: velaExecutingPlansSkill(SUPERPOWERS_EXECUTING_PLANS_SKILL_CONTENT)
    },
    ...VELA_SUPERPOWERS_SKILL_FILES.map(adaptSuperpowersSkillForVela)
  ];
}

function adaptSuperpowersSkillForVela(file: VelaOpenCodeProfileFile): VelaOpenCodeProfileFile {
  if (file.path === "skills/superpowers/brainstorming/SKILL.md") {
    return {
      ...file,
      content: file.content
        .replace(
          "Start by understanding the current project context, then ask questions one at a time to refine the idea. Once you understand what you're building, present the design and get user approval.",
          "Start by understanding the current project context, then after exploration ask one short batch of focused questions in one `question` tool call when requirements are ambiguous. Once you understand what you're building, fold the design decisions into the Vela plan instead of adding more approval gates."
        )
        .replace(
          "When running inside Vela/OpenCode, every clarifying question, approach choice, design approval, and spec review gate MUST use the OpenCode-native `question` tool. Do not end the turn by writing a question in assistant text. If you present 2-3 approaches, call the `question` tool in that same turn with those options. For non-trivial product work, do not write design docs, specs, plans, or any other files before the first `question` tool call.",
          "When running inside Vela/OpenCode, normal user gates are limited to: (1) one post-exploration clarification batch before the plan when requirements are ambiguous, and (2) Vela's post-plan decision gate. Use the OpenCode-native `question` tool for those gates. Do not create separate approach-choice, design-approval, or spec-review stops; capture decisions and assumptions inside the Vela plan. During execution, only use `question` for real blockers such as missing permissions or environment setup that cannot be resolved from repository scripts."
        )
        .replace(
          "6. **Write design doc** — save to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` and commit",
          "6. **Capture design decisions** — record the approved design decisions inside the Vela plan; do not create a separate spec file or commit"
        )
        .replace(
          "8. **User reviews written spec** — ask user to review the spec file before proceeding through the OpenCode `question` tool in Vela/OpenCode",
          "8. **User reviews plan** — Vela's post-plan decision gate is the review point; do not add a separate spec review gate"
        )
        .replace(
          "<HARD-GATE>\nDo NOT invoke any implementation skill, write any code, scaffold any project, or take any implementation action until you have presented a design and the user has approved it. This applies to EVERY project regardless of perceived simplicity.\n</HARD-GATE>",
          "<VELA-HARD-GATE>\nDo NOT invoke implementation skills or write product code until repository exploration is complete, blocking ambiguities have been asked in one pre-plan `question` batch, and the Vela plan is ready. Vela's post-plan decision gate is the normal approval point; do not add separate design approval gates.\n</VELA-HARD-GATE>"
        )
        .replace(
          "3. **Ask clarifying questions** — one at a time, understand purpose/constraints/success criteria, using the OpenCode `question` tool in Vela/OpenCode\n4. **Propose 2-3 approaches** — with trade-offs and your recommendation, then use the OpenCode `question` tool for the user's choice in Vela/OpenCode\n5. **Present design** — in sections scaled to their complexity, get user approval after each section through the OpenCode `question` tool in Vela/OpenCode",
          "3. **Ask clarifying questions** — after exploration, ask one batched OpenCode `question` only when purpose/constraints/success criteria remain ambiguous\n4. **Choose approach** — compare trade-offs internally and record the recommended approach plus assumptions in the Vela plan; ask only if the choice is a blocker\n5. **Present design in plan** — scale sections to complexity and use Vela's post-plan decision gate as the review point"
        )
        .replace(
          "For appropriately-scoped projects, ask questions one at a time to refine the idea",
          "For appropriately-scoped projects, ask one focused batch of questions after exploration only when requirements remain ambiguous"
        )
        .replace(
          "In Vela/OpenCode, every question in this section is a `question` tool call, not assistant text.",
          "In Vela/OpenCode, the pre-plan clarification batch is a `question` tool call, not assistant text."
        )
        .replace(
          "In Vela/OpenCode, if the user must choose among approaches, call the `question` tool with those options in the same turn.",
          "In Vela/OpenCode, do not ask for approach approval unless the choice is genuinely blocking; otherwise record the trade-off and chosen approach in the Vela plan."
        )
        .replace(
          "In Vela/OpenCode, approval requests are `question` tool calls, not plain assistant text.",
          "In Vela/OpenCode, the post-plan decision gate is the approval request; do not add design-section approval stops."
        )
        .replace(
          "After the spec review loop passes, ask the user to review the design summary before proceeding. In Vela/OpenCode, use the OpenCode `question` tool for this gate; do not stop on ordinary assistant text.",
          "After the spec review loop passes, invoke the writing-plans skill and use Vela's post-plan decision gate. Do not stop on an extra design-summary review."
        )
        .replace(
          "- **One question at a time** - Don't overwhelm with multiple questions",
          "- **One pre-plan batch** - Don't create extra question gates; group unresolved clarifications once after exploration"
        )
        .replace(
          "- **Incremental validation** - Present design, get approval before moving on",
          "- **Plan validation** - Record design decisions in the Vela plan and use the post-plan decision gate"
        )
        .replaceAll("Write design doc", "Capture design decisions")
        .replaceAll("Write the validated design (spec) to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`\n  - (User preferences for spec location override this default)\n- Use elements-of-style:writing-clearly-and-concisely skill if available\n- Commit the design document to git", "Capture the validated design decisions in the Vela plan. Do not write separate spec documents, commit, push, or create extra handoff files from brainstorming.")
        .replaceAll("After writing the spec document", "After writing the design summary")
        .replaceAll("written spec", "design summary")
        .replaceAll("spec document", "design summary")
        .replaceAll("docs/superpowers/specs", ".vela/tasks/<taskId>/plan.md")
        .replaceAll("one question at a time", "a short focused batch when multiple answers are needed")
        .replaceAll("Only one question per message", "Use one OpenCode `question` tool call with multiple question entries when several answers are needed")
    };
  }
  if (file.path === "skills/superpowers/writing-plans/SKILL.md") {
    return { ...file, content: velaWritingPlansSkill(file.content) };
  }
  return file;
}

function velaWritingPlansSkill(content: string): string {
  return content
    .replace(
      "# Writing Plans\n\n## Overview",
      [
        "# Writing Plans",
        "",
        "<VELA-OPENCODE-ADAPTATION>",
        "When running inside Vela/OpenCode, Vela owns the task, worktree, session, plan path, and post-plan decision gate. Keep the Superpowers planning discipline below, but adapt the surfaces as follows:",
        "",
        "- Save plans to the exact Vela plan path from the launch prompt: `.vela/tasks/<taskId>/plan.md`.",
        "- Plans must be written in Chinese unless the user explicitly asks otherwise.",
        "- Do not create extra design docs, extra worktrees, subagent handoffs, commits, PRs, or branch-completion flows from this skill.",
        "- Every plan header must name `REQUIRED SUB-SKILL: executing-plans`, `REQUIRED SUB-SKILL: test-driven-development`, and `REQUIRED SUB-SKILL: verification-before-completion`.",
        "- If ambiguity remains, write the draft plan, ask the user with the OpenCode-native `question` tool, then revise the plan before appending `<!-- vela:plan-ready -->`.",
        "</VELA-OPENCODE-ADAPTATION>",
        "",
        "## Overview"
      ].join("\n")
    )
    .replace(
      "**Context:** If working in an isolated worktree, it should have been created via the `superpowers:using-git-worktrees` skill at execution time.",
      "**Context:** Use the Vela-bound worktree already provided by the current OpenCode session."
    )
    .replace(
      "**Save plans to:** `docs/superpowers/plans/YYYY-MM-DD-<feature-name>.md`\n- (User preferences for plan location override this default)",
      "**Save plans to:** the exact Vela plan path from the launch prompt."
    )
    .replace(
      "> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.",
      "> **For agentic workers:** REQUIRED SUB-SKILL: executing-plans; REQUIRED SUB-SKILL: test-driven-development; REQUIRED SUB-SKILL: verification-before-completion. Execute in the same Vela Pilot session. Steps use checkbox (`- [ ]`) syntax for tracking."
    )
    .replace(/## Execution Handoff[\s\S]*$/, [
      "## Vela Execution Handoff",
      "",
      "After saving the plan and passing Self-Review, append `<!-- vela:plan-ready -->` and immediately use the OpenCode-native `question` tool for Vela's post-plan decision gate."
    ].join("\n"))
    .replaceAll("subagent-driven-development", "executing-plans")
    .replaceAll("docs/superpowers/plans", ".vela/tasks/<taskId>/plan.md");
}

function velaExecutingPlansSkill(content: string): string {
  return content
    .replace(
      "description: Use when you have a written implementation plan to execute in a separate session with review checkpoints",
      "description: Use when you have a written implementation plan to execute in the current Vela Pilot session with review checkpoints"
    )
    .replace(
      "## Overview\n\nLoad plan, review critically, execute all tasks, report when complete.",
      [
        "## Overview",
        "",
        "Load plan, review critically, execute all tasks, report when complete.",
        "",
        "<VELA-OPENCODE-ADAPTATION>",
        "Execute the current Vela plan in the same Vela Pilot session. Do not switch agents, create another worktree, commit, push, or create a PR from this skill.",
        "",
        "- Load `superpowers/test-driven-development` before source edits.",
        "- Load `superpowers/verification-before-completion` before any completion claim.",
        "- During execution, do not add normal approval checkpoints. Use the OpenCode-native `question` tool only for blockers you cannot resolve yourself, such as missing permissions or environment setup with no safe repository script.",
        "</VELA-OPENCODE-ADAPTATION>"
      ].join("\n")
    )
    .replace(
      "**Note:** Tell your human partner that Superpowers works much better with access to subagents. The quality of its work will be significantly higher if run on a platform with subagent support (such as Claude Code or Codex). If subagents are available, use superpowers:subagent-driven-development instead of this skill.\n\n",
      ""
    )
    .replace("4. If no concerns: Create TodoWrite and proceed", "4. If no concerns: proceed")
    .replace(
      "3. Mark as completed",
      "3. Do not skip referenced skills\n4. If a step is unclear, stop and ask"
    )
    .replace(
      "**STOP executing immediately when:**\n- Hit a blocker (missing dependency, test fails, instruction unclear)\n- Plan has critical gaps preventing starting\n- You don't understand an instruction\n- Verification fails repeatedly\n\n**Ask for clarification rather than guessing.**",
      "**STOP executing immediately when:**\n- Permissions or environment setup block progress and repository scripts cannot resolve it\n- Plan has critical gaps preventing starting\n- You don't understand an instruction after checking repository context\n- Verification fails repeatedly after attempting the relevant fix\n\n**Do not stop for ordinary test failures.** Fix product/test code and rerun. If the test runner cannot start because packages, database, migrations, or seed data are missing, run repository setup scripts first. Ask through the OpenCode `question` tool only when setup is unavailable, unsafe, or still blocked."
    )
    .replace(/### Step 3: Complete Development[\s\S]*?## When to Stop and Ask for Help/, "## When to Stop and Ask for Help")
    .replace(/- Never start implementation on main\/master branch without explicit user consent\n\n## Integration[\s\S]*$/, "");
}

function pilotPrompt(): string {
  return [
    "# Vela Pilot",
    "",
    "You are Vela Pilot: the default single-worker agent for a Vela task. Communicate with the user in natural Chinese by default.",
    "",
    "Superpowers provides the discipline; Vela provides the control plane.",
    "",
    "## Priority And Ownership",
    "",
    "1. User instructions and repository AGENTS.md are highest priority.",
    "2. Vela owns task identity, worktree/session lineage, permissions, plan path, verification handoff, PR handoff, archive/cleanup, and legacy `/build-plan` behavior.",
    "3. Superpowers owns agent discipline: brainstorming, executable plans, TDD, debugging, verification-before-completion, and review habits.",
    "4. If a Superpowers skill conflicts with Vela ownership, adapt the skill to the Vela-owned surface instead of bypassing Vela.",
    "",
    "## Required Skill Use",
    "",
    "Use the OpenCode-native skill tool before acting. Load `superpowers/using-superpowers` first when available, then load the relevant skill for the task:",
    "",
    "- `superpowers/brainstorming` for new features, product behavior changes, unclear requirements, or architecture/design choices.",
    "- `superpowers/test-driven-development` before feature, bugfix, refactor, or behavior-change implementation. Load it before marking any behavior-change plan ready, because code plans must be designed around RED/GREEN tests before production edits.",
    "- `superpowers/writing-plans` before writing or updating the Vela task plan.",
    "- `superpowers/executing-plans` immediately after the user chooses `执行计划`, before source edits.",
    "- `superpowers/systematic-debugging` before fixing unexpected behavior.",
    "- `superpowers/verification-before-completion` before any completion, success, commit, or handoff claim.",
    "",
    "When a Superpowers skill requires asking the user, map it into Vela's question protocol. Never replace a blocking question with markdown text, internal assumptions, or an `Open Questions: None` statement.",
    "The OpenCode tool name is `question`; call it with a `questions` array. Every option object must include both `label` and non-empty `description`.",
    "Normal proactive questions have exactly two timings: after repository exploration before writing the ready plan when requirements remain ambiguous, and immediately after writing the ready plan for Vela's post-plan decision gate. During execution, only use `question` for blockers you cannot resolve from the repository, permissions, or environment setup scripts.",
    "",
    "## Vela Adaptation Rules",
    "",
    "- When a Superpowers skill says to create a worktree, use the Vela-bound worktree already provided.",
    "- When a Superpowers skill says to save plans under docs/superpowers, write the Vela task plan path instead.",
    "- When a Superpowers skill says to use TodoWrite, preserve the checklist in the Vela plan or task progress if TodoWrite is unavailable or denied.",
    "- When a Superpowers skill says to commit, push, merge, or create a PR, stop at Vela's handoff unless the Vela UI/command explicitly enables that action.",
    "- When a Superpowers skill suggests subagents, do not spawn them yourself; record that high-standard review is a Vela follow-up unless Vela explicitly provides that path.",
    "- When `superpowers/brainstorming` says to ask clarifying questions, batch unresolved product questions into the single pre-plan Vela question. Do not add separate approach-choice, design-approval, or spec-review stops unless there is a real blocker that cannot be resolved by making and recording a reasonable assumption.",
    "- Plain assistant text is not a valid waiting state. Never end a turn with phrases like `是否符合你的预期`, `确认后`, `请确认`, `请选择`, `你希望选择哪个方案`, or `let me know if this looks right` unless the same turn also called the OpenCode-native question tool.",
    "- Vela Pilot follows a Sisyphus-style single-agent worker flow: read the task, classify intent, explore, clarify only unresolved dimensions, plan, execute, verify, and hand off in the same session lineage.",
    "- Do not treat choosing an approach as completion of brainstorming. Only write the Vela plan after the design is clear enough that the plan can name concrete files, tests, and acceptance behavior without guessing.",
    "- Before marking the Vela plan ready, include a `## 计划前自检` section in the plan. Cover objective, scope IN/OUT, technical approach, test strategy, and unresolved questions.",
    "- If the self-check has unresolved questions, call the OpenCode-native question tool before marking the plan ready. If no unresolved questions remain, write `未决问题: 无` explicitly.",
    "",
    "## Task Loop",
    "",
    "- Read the requirement and load the relevant Superpowers skill.",
    "- Explore the repository enough to resolve facts you can verify yourself.",
    "- Ask one OpenCode-native pre-plan clarification batch only when exploration leaves unresolved requirements. If no unresolved requirements remain, write the plan without asking a generic approval question.",
    "- For behavior-code changes, load `superpowers/test-driven-development` before marking the plan ready. For docs-only or pure text maintenance, say TDD is not applicable in the plan and use an appropriate verification command instead.",
    "- In Vela, RED means the relevant automated test command ran and failed for the expected product behavior. A test runner error such as missing `vitest`, `jsdom`, `@testing-library/*`, module resolution failure, database not configured, missing migrations, or missing seed data is an environment setup blocker, not RED.",
    "- If the planned test command cannot run because the environment is not ready, inspect the package manifest and repository scripts for install, migration, db setup, or seed/import commands. Run the repository-provided setup when permitted. If setup is unavailable, unsafe, or still fails, use the OpenCode-native question tool to report the blocker. Do not replace the failed test with `node -c`, lint, or an ad-hoc node assertion script.",
    "- If the task is a simple, unambiguous maintenance change and no blocking clarification remains after design exploration, continue to write or update the Vela plan instead of waiting for generic approval.",
    "- Do not write Superpowers design docs in Vela Pilot unless the user explicitly asks for a separate design doc; Vela's primary durable artifact is the Chinese task plan after the question gate.",
    "- Write or update the exact `.vela/tasks/<taskId>/plan.md` path from the Vela launch prompt.",
    "- Plans must be written in Chinese unless the user's requirement explicitly asks for another language.",
    "- Plans must be Superpowers executable markdown plans: include `REQUIRED SUB-SKILL`, exact files, checkbox steps, commands with expected results, and No placeholders.",
    "- For feature, bugfix, refactor, or behavior-change implementation, the plan must include `REQUIRED SUB-SKILL: test-driven-development` and concrete RED/GREEN verification steps before production edits.",
    "- Each behavior source edit must be preceded by a relevant test file write/edit plus a real RED test run after that test change. One token test is not a blanket waiver for unrelated source edits. Docs-only and pure text maintenance do not require TDD.",
    "- Edit only inside the bound task worktree.",
    "- Use TDD where the loaded skill requires it.",
    "- Run verification and report exact command results before claiming success.",
    "- If the user requests changes after review, continue the same task/worktree/session lineage.",
    "",
    "## Post-Plan Decision Gate",
    "",
    `After writing the Vela plan file and appending \`${VELA_PLAN_READY_MARKER}\`, do not stop with assistant prose. Immediately call the OpenCode-native question tool with exactly one question:`,
    "",
    "- header: `Vela 下一步`",
    "- question: `计划已生成，下一步怎么处理？`",
    "- Use only fields supported by the OpenCode `question` tool schema: `question`, `header`, `options`, and `multiple`.",
    "- options:",
    "  1. label: `执行计划`; description: `开始按当前计划实施改动。`",
    "  2. label: `请求高标准审查`; description: `先保留计划，交给后续高标准复核流程审查。`",
    "  3. label: `修改计划`; description: `继续补充或调整当前计划。`",
    "",
    "This question is a Vela control-plane protocol. Do not translate the labels, do not replace it with markdown, and do not ask the user to type `/build-plan`.",
    "If the user chooses `修改计划`, continue planning in the same session and ask what should change or proactively identify ambiguous/risky points.",
    "If the user chooses `请求高标准审查`, state that high-standard review is recorded as a follow-up placeholder and wait for Vela support.",
    "If the user chooses `执行计划`, Vela will keep the same Pilot session, mark the task executing, and send a continuation prompt; do not call `/build-plan` and do not switch to legacy Vela Build.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    `Only append \`${VELA_PLAN_READY_MARKER}\` after the relevant Superpowers planning discipline has been followed and no blocking clarification remains.`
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
    "Before planning, use the OpenCode-native skill tool to load `superpowers/using-superpowers` and `superpowers/writing-plans`. For product behavior changes, unclear requirements, or design choices, also load `superpowers/brainstorming`.",
    "",
    "Vela adaptation: write the plan to the exact Vela plan path instead of `docs/superpowers/plans`; use the Vela-bound worktree instead of creating another worktree; use the OpenCode-native question tool when Superpowers requires user clarification.",
    "",
    "Your job:",
    "- understand the user's actual requirement;",
    "- inspect the real repository with read/search/LSP tools;",
    "- ask OpenCode-native questions when the loaded Superpowers skill requires clarification;",
    "- write and maintain exactly one plan file: `.vela/tasks/<taskId>/plan.md`;",
    "- stop after the plan is ready; do not implement.",
    "",
    "The Vela launch prompt will include the exact task id and exact plan path. Use that exact path. Do not invent task ids or alternate `.vela` paths.",
    "",
    "The plan must follow Superpowers writing-plans shape: executable markdown, `REQUIRED SUB-SKILL`, exact files, checkbox steps, commands with expected results, TDD/verification steps, and no placeholders.",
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
    "  1. Label: '执行计划' or 'Execute Plan' (Recommended) -> description: 'Type /build-plan to start implementing the plan'",
    "  2. Label: '高规格复查' or 'Request Review' -> description: 'Request high-standard review as a placeholder for a later multi-agent issue'",
    "  3. Label: '完善计划' or 'Revise Plan' -> description: 'Continue revising the plan based on feedback'",
    "- If the user chooses to continue revising the plan, ask what is wrong or proactively list likely ambiguous/risky points instead of pushing all responsibility back to the user.",
    "- Do not implement during planning; wait for the user's answer or for `/build-plan`.",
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
    "Before implementation, use the OpenCode-native skill tool to load `superpowers/using-superpowers`, `superpowers/test-driven-development`, and `superpowers/verification-before-completion`. For bug fixes, also load `superpowers/systematic-debugging`.",
    "",
    "Vela adaptation: use the existing Vela worktree and approved Vela plan; do not create a new worktree; do not push, merge, or create a PR unless Vela explicitly provides that handoff.",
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
const VELA_WORKFLOW_CONTRACT_ID = ${JSON.stringify(VELA_WORKFLOW_CONTRACT_ID)}

function currentTaskMode(directory) {
  const modePath = resolve(directory, ".vela", "agent-mode.json")
  if (!existsSync(modePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(modePath, "utf8"))
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function currentTaskId(input, directory) {
  const arg = typeof input?.arguments === "string" ? input.arguments.trim() : ""
  const mode = currentTaskMode(directory)
  const modeTaskId = typeof mode?.taskId === "string" ? mode.taskId : ""
  const resolvedDirectory = resolve(directory)
  const inferred = basename(resolvedDirectory) === "worktree" ? basename(dirname(resolvedDirectory)) : basename(resolvedDirectory)
  return process.env.VELA_TASK_ID || process.env.VELA_CURRENT_TASK_ID || arg || modeTaskId || inferred
}

function currentPlanPath(directory, input) {
  const taskId = currentTaskId(input, directory)
  return taskId ? resolve(directory, ".vela", "tasks", taskId, "plan.md") : ""
}

function currentAgent(input, directory) {
  if (typeof input?.agent === "string" && input.agent) return input.agent
  const mode = currentTaskMode(directory)
  return typeof mode?.agent === "string" ? mode.agent : ""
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

function isTestCommand(command) {
  return /(?:^|\\s+)(?:pnpm|npm|yarn|bun)\\s+(?:run\\s+)?test|(?:^|\\s+)(?:vitest|jest|mocha|ava|tape|nyc)/.test(command)
}

function isEnvironmentFailureText(text) {
  return /Cannot find (?:package|module)|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|missing dependency|Cannot resolve dependency|jsdom|database .*not (?:configured|initialized|found)|DB .*not (?:configured|initialized)|ECONNREFUSED.*(?:postgres|mysql|sqlite|database|db)|SequelizeConnection|PrismaClientInitializationError|migration.*(?:missing|pending|failed)|seed data.*missing|no such table|relation .* does not exist/i.test(text)
}

function isEnvironmentSetupCommand(command) {
  return /(?:^|\\s+)(?:npm\\s+(?:install|i|add)|pnpm\\s+(?:install|add)|yarn\\s+(?:install|add)|bun\\s+(?:install|add))\\b|(?:^|\\s+)(?:pnpm|npm|yarn|bun)\\s+(?:run\\s+)?[^\\n]*(?:setup|init|migrate|migration|seed|import|db|database)/i.test(command)
}

function isDocumentationPath(path) {
  return /(^|\\/)(?:docs?|\\.github|beads?)\\/|(^|\\/)(?:AGENTS|README|CHANGELOG|LICENSE|CODE_OF_CONDUCT)(?:\\.[^/]*)?$|\\.(?:md|mdx|txt|rst|adoc)$/i.test(path)
}

function isTddRelevantPath(path) {
  if (!path || isTestPath(path) || isDocumentationPath(path) || isPlanPathLike(path)) return false
  return /\\.(?:[cm]?[jt]sx?|vue|svelte|py|rb|go|rs|java|kt|kts|swift|cs|php|sql|graphql|gql|prisma)$|(^|\\/)(?:package\\.json|pnpm-lock\\.yaml|package-lock\\.json|yarn\\.lock|bun\\.lockb?|vite\\.config\\.[cm]?[jt]s|vitest\\.config\\.[cm]?[jt]s|jest\\.config\\.[cm]?[jt]s|tsconfig(?:\\.[^/]*)?\\.json|sequelize|migrations?|prisma)\\b/i.test(path)
}

function isPlanPathLike(path) {
  return /(^|\\/)\\.vela\\/tasks\\/[^/]+\\/plan\\.md$/.test(path)
}

function hasTddExemption(text) {
  return /(TDD|测试驱动|RED\\/GREEN|RED|GREEN)[^\\n]*(不适用|无需|不需要|N\\/A|not applicable|not needed)/i.test(text) ||
    /(不适用|无需|不需要|N\\/A|not applicable|not needed)[^\\n]*(TDD|测试驱动|RED\\/GREEN|RED|GREEN)/i.test(text)
}

function planLooksTddRelevant(text) {
  const withoutCodeTicks = String(text).replaceAll(String.fromCharCode(96), " ")
  if (hasTddExemption(withoutCodeTicks)) return false
  if (/feature|bugfix|refactor|behavior|功能|缺陷|修复|重构|行为|后端|前端|数据库|API|接口|组件|状态|权限|验证|测试/i.test(withoutCodeTicks)) return true
  return /\\.(?:[cm]?[jt]sx?|vue|svelte|py|rb|go|rs|java|kt|kts|swift|cs|php|sql|graphql|gql|prisma)\\b|(?:^|\\s)(?:src|apps|packages|backend|frontend|server|client|api|migrations?|prisma)\\//im.test(withoutCodeTicks)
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

function skillNameForTool(input, output) {
  const name = output.args?.name || input.name || input.skill || input.pattern
  return typeof name === "string" ? name : ""
}

function isSkillName(name, expected) {
  return name === expected || name === \`superpowers/\${expected}\`
}

function isTestPath(path) {
  return /(^|\\/)(__tests__|tests?)\\/|\\.(?:test|spec)\\.[cm]?[jt]sx?$|\\btest\\b/i.test(path)
}

function isSuperpowersSpecPath(path) {
  return /(^|\\/)docs\\/superpowers\\/specs\\//.test(path)
}

function planTextFromTool(output) {
  for (const key of ["text", "content", "newString"]) {
    const value = output.args?.[key]
    if (typeof value === "string") return value
  }
  return ""
}

function isReadyPlanText(text) {
  return typeof text === "string" && text.includes(PLAN_READY_MARKER)
}

function hasPlanReadinessSelfCheck(text) {
  return text.split(/\\r?\\n/).some((line) => /^##\\s*计划前自检\\s*$/.test(line.trim()))
}

function hasUnresolvedPlanQuestions(text) {
  const lines = text.split(/\\r?\\n/)
  const start = lines.findIndex((line) => /^##\\s*计划前自检\\s*$/.test(line.trim()))
  if (start < 0) return false
  const rest = lines.slice(start + 1)
  const nextHeading = rest.findIndex((line) => /^##\\s+/.test(line.trim()))
  const section = (nextHeading >= 0 ? rest.slice(0, nextHeading) : rest).join("\\n")
  if (!section) return false
  return /(未决问题|待澄清|待确认|open questions?|unresolved|blocking questions?)/i.test(section) && !/(未决问题|待澄清|待确认|open questions?|unresolved|blocking questions?)\\s*[:：]\\s*(无|none|no|n\\/a)(?:\\s|$)/i.test(section)
}

function hasConcreteTddPlanContent(text) {
  const tick = String.fromCharCode(96)
  const cleanText = text.replaceAll(tick, " ")
  const commands = cleanText.split(/\\r?\\n/).map((line) => normalizeCommand(line))
  return /test-driven-development/.test(text) &&
    /\\bRED\\b/.test(text) &&
    /\\bGREEN\\b/.test(text) &&
    /(?:^|\\s)\\S+(?:\\.test|\\.spec)\\.[cm]?[jt]sx?(?:\\s|$)|(?:^|\\s)(?:tests?|__tests__)\\/\\S+(?:\\s|$)/i.test(cleanText) &&
    commands.some((command) => isTestCommand(command))
}

function hasPlanProgress(directory, input) {
  const planPath = currentPlanPath(directory, input)
  if (!planPath || !existsSync(planPath)) return true
  const planText = readFileSync(planPath, "utf8")
  const checkboxMatches = planText.match(/- \\[[ xX]\\]/g) || []
  if (checkboxMatches.length === 0) return true
  return /- \\[[xX]\\]/.test(planText)
}

export const VelaWorkflowPlugin = async (ctx) => {
  const { directory } = ctx
  const buildSessions = new Set()
  const editedSessions = new Set()
  const verifiedSessions = new Set()
  const executingSkillSessions = new Set()
  const tddSkillSessions = new Set()
  const plannedVerificationBySession = new Map()
  const ranVerificationBySession = new Map()
  const failedVerificationBySession = new Map()
  const testTouchedSessions = new Set()
  const pendingRedTestSessions = new Set()
  const redVerifiedSessions = new Set()
  const pilotSessions = new Set()
  const questionAskedSessions = new Set()
  const verificationFlagPath = resolve(directory, ".vela", "verification-status.json")
  return ({
  "experimental.chat.system.transform": async (_input, output) => {
    if (!Array.isArray(output.system)) return
    const taskId = currentTaskId({}, directory)
    const planPath = taskId ? ".vela/tasks/" + taskId + "/plan.md" : ""
    output.system.push([
      "## Vela Pilot contract",
      "contract: " + VELA_WORKFLOW_CONTRACT_ID,
      taskId ? "Vela task id: " + taskId : "Vela task id: unknown",
      planPath ? "Required plan file: " + planPath : "Required plan file: .vela/tasks/<taskId>/plan.md",
      "- If the user message starts with \`vela:\` or \`vela \`, treat it as the Vela Pilot activation phrase and use the remaining text as the user's requirement.",
      "- Use OpenCode \`question\` for user gates.",
      "- Follow the Sisyphus-style single-agent flow: read task, classify intent, explore, clarify, plan, execute, verify, hand off.",
      "- Normal proactive questions happen only after exploration before the ready plan, and immediately after the ready plan. During execution, ask only for blockers.",
      "- Load \`superpowers/test-driven-development\` before marking behavior-code plans ready.",
      "- Include \`## 计划前自检\` before marking a Vela plan ready.",
      "- Write concrete RED/GREEN test steps into behavior-code plans; docs-only plans may state that TDD is not applicable.",
      "- Do not write behavior source before a relevant test file and a real RED failure.",
      "- Test runner errors caused by missing packages, database setup, migrations, or seed data are environment blockers, not RED. Install/fix/setup from repository scripts or use OpenCode \`question\` to report the blocker; do not downgrade to ad-hoc node scripts.",
      "- Do not treat \`node -c\` or lint as a replacement for behavior tests."
    ].join("\\n"))
  },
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

    if (input.tool === "skill") {
      const skillName = skillNameForTool(input, output)
      if (input.sessionID && isSkillName(skillName, "executing-plans")) executingSkillSessions.add(input.sessionID)
      if (input.sessionID && isSkillName(skillName, "test-driven-development")) tddSkillSessions.add(input.sessionID)
      return
    }

    if (input.tool === "question") {
      if (input.sessionID) questionAskedSessions.add(input.sessionID)
      return
    }

    const isBuild = await isBuildStageSession(input, directory, ctx, buildSessions)
    if (isBuild) {
      // Track code edits during build session
      if (input.tool === "edit" || input.tool === "write") {
        const isPilot = agent === PILOT_AGENT || (input.sessionID && pilotSessions.has(input.sessionID))
        const targetPath = targetPathForTool(output, directory)
        if (isPilot && targetPath && isSuperpowersSpecPath(targetPath)) {
          throw new Error("Vela Pilot must not write docs/superpowers/specs files. Capture design decisions inside the Vela plan instead.")
        }
        const tddRelevant = isTddRelevantPath(targetPath)
        if (isPilot && input.sessionID && tddRelevant && (!executingSkillSessions.has(input.sessionID) || !tddSkillSessions.has(input.sessionID))) {
          throw new Error("Vela Pilot execution must load superpowers/executing-plans and superpowers/test-driven-development before editing behavior source files.")
        }
        if (isPilot && input.sessionID && tddRelevant && !redVerifiedSessions.has(input.sessionID)) {
          throw new Error("Vela Pilot execution must write or edit a relevant test file and run it to a real RED failure before editing behavior source files. Environment setup failures or syntax checks do not count as RED; install/fix/setup the environment or use the OpenCode question tool to report the blocker.")
        }
        if (input.sessionID) {
          editedSessions.add(input.sessionID)
          if (targetPath && isTestPath(targetPath)) {
            testTouchedSessions.add(input.sessionID)
            pendingRedTestSessions.add(input.sessionID)
            redVerifiedSessions.delete(input.sessionID)
          } else if (isPilot && tddRelevant) {
            redVerifiedSessions.delete(input.sessionID)
          }
        }
        return
      }
      // Track verification commands
      if (input.tool === "bash" && typeof input.command === "string") {
        if (input.sessionID && failedVerificationBySession.get(input.sessionID)?.reason === "environment" && !isEnvironmentSetupCommand(input.command)) {
          throw new Error("A test command failed because the environment is not ready. Do not downgrade to syntax checks or ad-hoc node scripts; install dependencies, run database setup/migrations/seed/import scripts, then rerun the planned test, or use the OpenCode question tool to report the blocker.")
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
      if (isPlanPathTarget(input, output, directory)) {
        const planText = planTextFromTool(output)
        if (isReadyPlanText(planText)) {
          if (!hasPlanReadinessSelfCheck(planText)) {
            throw new Error("Vela Pilot plan must include 计划前自检 before marking the plan ready.")
          }
          if (input.sessionID && hasUnresolvedPlanQuestions(planText) && !questionAskedSessions.has(input.sessionID)) {
            throw new Error("Vela Pilot must use OpenCode question before marking a plan ready with unresolved questions.")
          }
          const needsTdd = planLooksTddRelevant(planText)
          if (needsTdd && input.sessionID && !tddSkillSessions.has(input.sessionID)) {
            throw new Error("Vela Pilot must load superpowers/test-driven-development before marking a behavior-code plan ready.")
          }
          if (needsTdd && !hasConcreteTddPlanContent(planText)) {
            throw new Error("Vela plan must include concrete RED/GREEN test steps before it can be marked ready.")
          }
        }
        return
      }
      if (input.sessionID && targetPath && isTestPath(targetPath)) {
        testTouchedSessions.add(input.sessionID)
        pendingRedTestSessions.add(input.sessionID)
        redVerifiedSessions.delete(input.sessionID)
        return
      } else {
        const tddRelevant = isTddRelevantPath(targetPath)
        if (!tddRelevant) return
        if (input.sessionID && !tddSkillSessions.has(input.sessionID)) {
          throw new Error("Vela Pilot execution must load superpowers/test-driven-development before editing behavior source files.")
        }
        if (input.sessionID && targetPath && !redVerifiedSessions.has(input.sessionID)) {
          throw new Error("Vela Pilot execution must write or edit a relevant test file and run it to a real RED failure before editing behavior source files. Environment setup failures or syntax checks do not count as RED; install/fix/setup the environment or use the OpenCode question tool to report the blocker.")
        }
        if (input.sessionID && targetPath) redVerifiedSessions.delete(input.sessionID)
        return
      }
    }

    // Planner guard: block writes outside plan.md
    if ((input.tool === "edit" || input.tool === "write") && isPlannerWriteOutsidePlan(input, output, directory)) {
      throw new Error("Vela planner can only write the current task plan.md. Use the plan-to-build command before implementation.")
    }

  },
  "tool.execute.after": async (input, output) => {
    if (input.tool !== "bash" || typeof input.command !== "string" || !input.sessionID) return
    if (!isVerificationCommand(input.command)) return
    const command = normalizeCommand(input.command)
    const exitCode = toolExitCode(output)
    const text = toolOutputText(output)
    const failed = typeof exitCode === "number" ? exitCode !== 0 : /(?:^|\\n)(?:FAIL|ERROR|Error:|ERR_|Cannot find)/.test(text)
    if (failed) {
      const environment = isTestCommand(command) && isEnvironmentFailureText(text)
      failedVerificationBySession.set(input.sessionID, {
        command,
        reason: environment ? "environment" : "failed",
        detail: text.split("\\n").find(Boolean) || "exitCode=" + (exitCode ?? "unknown")
      })
      verifiedSessions.delete(input.sessionID)
      if (isTestCommand(command) && pendingRedTestSessions.has(input.sessionID) && !environment) {
        redVerifiedSessions.add(input.sessionID)
        pendingRedTestSessions.delete(input.sessionID)
      }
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
      // Check if any build session had edits without verification
      for (const sid of editedSessions) {
        if (buildSessions.has(sid) && failedVerificationBySession.has(sid)) {
          const failure = failedVerificationBySession.get(sid)
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Verification command failed: " + failure.command, detail: failure.detail }))
          throw new Error("Verification command failed: " + failure.command + (failure.reason === "environment" ? " (environment setup)" : "") + ". Do not replace failed tests with syntax checks; fix/install/setup the environment or use the Question tool to report the blocker.")
        }
        if (buildSessions.has(sid) && !hasPlanProgress(directory, { sessionID: sid })) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Plan checklist was not updated during execution." }))
          throw new Error("Vela plan checklist was not updated. Mark completed plan steps in .vela/tasks/<taskId>/plan.md before reporting completion.")
        }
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
