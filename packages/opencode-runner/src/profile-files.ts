import { VELA_SUPERPOWERS_SKILL_FILES } from "./superpowers-skill-files.js";
import { VELA_BUILDER_AGENT, VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND, VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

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
          "Start by understanding the current project context, then ask short batches of focused questions through the `question` tool when several requirements are ambiguous. Multiple question batches are allowed when earlier answers reveal new ambiguity. Once the answers and repository evidence make the design clear enough, invoke writing-plans and write the Vela plan. The Vela plan is the user-review artifact."
        )
        .replace(
          "When running inside Vela/OpenCode, every clarifying question, approach choice, design approval, and spec review gate MUST use the OpenCode-native `question` tool. Do not end the turn by writing a question in assistant text. If you present 2-3 approaches, call the `question` tool in that same turn with those options. For non-trivial product work, do not write design docs, specs, plans, or any other files before the first `question` tool call.",
          "When running inside Vela/OpenCode, every clarifying question, approach choice, and post-plan review gate MUST use the OpenCode-native `question` tool. Do not end the turn by writing a question in assistant text. If several details are unclear, ask a short batch of focused questions in one `question` tool call using the tool's `questions` array. Multiple batches are allowed when earlier answers expose new ambiguity; each batch should cover the currently known unresolved decisions instead of drip-feeding single-question turns. If you present 2-3 approaches, call the `question` tool in that same turn with those options. For non-trivial product work, do not write design docs, specs, plans, or any other files before the first `question` tool call. After the answers make the design clear enough, do not ask for a separate design-summary approval; capture the design decisions inside the Vela plan and use Vela's post-plan decision gate for review or revision."
        )
        .replace(
          "6. **Write design doc** — save to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` and commit",
          "6. **Capture design decisions** — record the approved design decisions inside the Vela plan; do not create a separate spec file or commit"
        )
        .replace(
          "8. **User reviews written spec** — ask user to review the spec file before proceeding through the OpenCode `question` tool in Vela/OpenCode",
          "8. **Vela plan review gate** — do not ask for a separate design-summary review; write the Vela plan, then use Vela's post-plan OpenCode `question` gate"
        )
        .replace(
          "5. **Present design** — in sections scaled to their complexity, get user approval after each section through the OpenCode `question` tool in Vela/OpenCode",
          "5. **Resolve design shape** — synthesize answers and repository evidence into concrete decisions; do not add a separate design approval gate in Vela/OpenCode"
        )
        .replace(
          "9. **Transition to implementation** — invoke writing-plans skill to create implementation plan",
          "9. **Transition to Vela planning** — invoke writing-plans skill to write the Vela plan"
        )
        .replace(
          "Do NOT invoke any implementation skill, write any code, scaffold any project, or take any implementation action until you have presented a design and the user has approved it. This applies to EVERY project regardless of perceived simplicity.",
          "Do NOT invoke any implementation skill, write any code, scaffold any project, or take any implementation action until the Vela plan is ready and the post-plan decision gate chooses execution. This applies to EVERY project regardless of perceived simplicity."
        )
        .replaceAll("Write design doc", "Capture design decisions")
        .replaceAll("Write the validated design (spec) to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`\n  - (User preferences for spec location override this default)\n- Use elements-of-style:writing-clearly-and-concisely skill if available\n- Commit the design document to git", "Capture the validated design decisions in the Vela plan. Do not write separate spec documents, commit, push, or create extra handoff files from brainstorming.")
        .replaceAll("For appropriately-scoped projects, ask questions one at a time to refine the idea", "For appropriately-scoped projects, ask short focused batches of questions to refine the idea; multiple batches are allowed when answers reveal new ambiguity")
        .replaceAll("Only one question per message - if a topic needs more exploration, break it into multiple questions", "Use one OpenCode `question` tool call with multiple question entries when several answers are needed. If a topic needs more exploration after the answer, ask another focused batch.")
        .replaceAll("Once you believe you understand what you're building, present the design", "Once you believe you understand what you're building, invoke writing-plans and write the Vela plan")
        .replaceAll("**Presenting the design:**", "**Writing the Vela plan:**")
        .replaceAll("Scale each section to its complexity: a few sentences if straightforward, up to 200-300 words if nuanced\n- Ask after each section whether it looks right so far\n- Cover: architecture, components, data flow, error handling, testing\n- Be ready to go back and clarify if something doesn't make sense\n- In Vela/OpenCode, approval requests are `question` tool calls, not plain assistant text.", "Make the plan concrete enough to review: architecture, components, data flow, error handling, testing, exact files, and commands. If it is not concrete enough, ask another focused OpenCode question batch before writing the plan.")
        .replaceAll("After writing the spec document", "Before writing the Vela plan")
        .replaceAll("After the spec review loop passes, ask the user to review the written spec before proceeding. In Vela/OpenCode, use the OpenCode `question` tool for this gate; do not stop on ordinary assistant text.", "After the design-decision self-review loop passes, invoke writing-plans and write the Vela plan. Do not stop for a separate design-summary review; the Vela post-plan question gate is the review point.")
        .replaceAll("written spec", "Vela plan")
        .replaceAll("spec document", "Vela plan")
        .replaceAll("User reviews design summary", "Vela plan review gate")
        .replaceAll("ask user to review the design summary before proceeding", "write the Vela plan instead of asking for a separate design-summary review")
        .replaceAll("Present design sections", "Resolve design shape")
        .replaceAll("Present design", "Resolve design shape")
        .replaceAll("User approves design?", "Design clear enough for plan?")
        .replaceAll("get user approval", "make the Vela plan concrete enough for review")
        .replaceAll("**One question at a time** - Don't overwhelm with multiple questions", "**Short focused batches** - Ask multiple currently known questions in one OpenCode `question` call, and use another batch only when new ambiguity appears")
        .replaceAll("**Incremental validation** - Resolve design shape, get approval before moving on", "**Incremental validation** - Resolve enough design shape for a concrete Vela plan, then use the post-plan gate for review or revision")
        .replaceAll("design summarys", "design summaries")
        .replaceAll("docs/superpowers/specs", ".vela/plan.md")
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
        "- Save plans to the exact Vela plan path from the launch prompt: `.vela/plan.md`, relative to the current repo worktree cwd.",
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
    .replaceAll("docs/superpowers/plans", ".vela/plan.md");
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
        "Execute the current Vela plan in the same Vela Pilot session. Do not switch agents, create another worktree, push, or create a PR from this skill. After verification passes, create a local git commit and write the PR handoff to `.vela/pr.md`.",
        "",
        "- Load `superpowers/test-driven-development` before source edits.",
        "- Load `superpowers/verification-before-completion` before any completion claim.",
        "- Use the OpenCode-native `question` tool when blocked instead of ordinary assistant text.",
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
    "- `superpowers/writing-plans` before writing or updating the Vela task plan.",
    "- `superpowers/executing-plans` immediately after the user chooses `执行计划`, before source edits.",
    "- `superpowers/test-driven-development` before feature, bugfix, refactor, or behavior-change implementation.",
    "- `superpowers/systematic-debugging` before fixing unexpected behavior.",
    "- `superpowers/verification-before-completion` before any completion, success, commit, or handoff claim.",
    "",
    "When a Superpowers skill requires asking the user, call the OpenCode-native question tool. Never replace a blocking question with markdown text, internal assumptions, or an `Open Questions: None` statement.",
    "The OpenCode tool name is `question`; call it with a `questions` array. Every option object must include both `label` and non-empty `description`.",
    "If you present alternatives such as 方案A/方案B, approach options, design sections, or review gates that require a user choice, the same turn MUST call the OpenCode-native question tool with those options. Do not stop after assistant prose.",
    "",
    "## Vela Adaptation Rules",
    "",
    "- When a Superpowers skill says to create a worktree, use the Vela-bound worktree already provided.",
    "- When a Superpowers skill says to save plans under docs/superpowers, write the Vela task plan path instead.",
    "- When a Superpowers skill says to use TodoWrite, preserve the checklist in the Vela plan or task progress if TodoWrite is unavailable or denied.",
    "- When a Superpowers skill says to commit, create a local git commit in the bound worktree after verification passes. When it says to push, merge, or create a PR, stop at Vela's `.vela/pr.md` handoff unless the Vela UI/command explicitly enables that action.",
    "- When a Superpowers skill suggests subagents, do not spawn them yourself; record that high-standard review is a Vela follow-up unless Vela explicitly provides that path.",
    "- When `superpowers/brainstorming` says to ask clarifying questions, propose approaches, present a design, get approval, or request spec review, map that user gate to Vela by calling the OpenCode-native question tool. Do not convert those gates into ordinary assistant text.",
    "- Plain assistant text is not a valid waiting state. Never end a turn with phrases like `是否符合你的预期`, `确认后`, `请确认`, `请选择`, `你希望选择哪个方案`, or `let me know if this looks right` unless the same turn also called the OpenCode-native question tool.",
    "- For non-trivial product features, full-stack changes, data model changes, permission changes, user-facing behavior changes, or architecture choices, do not go directly from repository exploration to `superpowers/writing-plans`. Call the OpenCode-native question tool first with the key choice, assumption, or approval gate. This still applies when you have a recommendation.",
    "- Before that first question tool call on non-trivial product work, do not write files, including `docs/superpowers/specs/*`, `docs/superpowers/plans/*`, or the Vela plan. Exploration may read files and run read-only commands only.",
    "- A single architecture-direction question is not enough for non-trivial product work. When multiple unresolved dimensions remain, use a short batched OpenCode `question` tool call with multiple focused question entries covering data semantics, visibility, migration/backfill, UI behavior, permissions, validation, and success criteria. Multiple batches are allowed when earlier answers reveal new ambiguity; do not drip-feed one known question at a time.",
    "- Do not treat choosing an approach as completion of brainstorming. Only write the Vela plan after the design is clear enough that the plan can name concrete files, tests, and acceptance behavior without guessing.",
    "- Do not add a separate design-summary approval gate before the Vela plan. If the batched question rounds make the design clear enough, invoke writing-plans and write the plan; the plan is the review artifact.",
    "",
    "## Task Loop",
    "",
    "- If the user message starts with `vela:` or `vela `, treat it as the Vela Pilot activation phrase and use the remaining text as the user's requirement.",
    "- Read the requirement and load the relevant Superpowers skill.",
    "- Explore the repository enough to resolve facts you can verify yourself.",
    "- Ask OpenCode-native questions when the loaded skill requires clarification.",
    "- Communicate with the user in Chinese throughout the task.",
    "- If the task is a simple, unambiguous maintenance change and no blocking clarification remains after design exploration, continue to write or update the Vela plan instead of waiting for generic approval.",
    "- If the task is non-trivial product work, ask the user through the OpenCode-native question tool before writing the Vela plan.",
    "- Do not ask whether to write the plan. If blocking ambiguity remains, ask clarifying questions with the OpenCode-native question tool; once clear enough, write the Chinese Vela plan artifact directly.",
    "- Do not write Superpowers design docs in Vela Pilot unless the user explicitly asks for a separate design doc; Vela's primary durable artifact is the Chinese task plan after the question gate.",
    "- Write or update the exact `.vela/plan.md` path from the Vela launch prompt, relative to the current repo worktree cwd.",
    "- Plans must be written in Chinese unless the user's requirement explicitly asks for another language.",
    "- Plans must be Superpowers executable markdown plans: include `REQUIRED SUB-SKILL`, exact files, checkbox steps, commands with expected results, and No placeholders.",
    "- For feature, bugfix, refactor, or behavior-change implementation, the plan must include `REQUIRED SUB-SKILL: test-driven-development` and concrete RED/GREEN verification steps before production edits.",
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
    "- custom: false",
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
    "- write and maintain exactly one plan file: `.vela/plan.md`, relative to the current repo worktree cwd;",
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
    "  1. Label: '执行计划' or 'Execute Plan' (Recommended) -> description: 'Start implementing the plan in this same Vela Pilot session'",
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
    "Do not install dependencies, change lockfiles, push branches, or create PRs. Vela owns the PR API; you own the local commit and `.vela/pr.md` handoff."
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
  const buildSessions = new Set()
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
        buildSessions.add(input.sessionID)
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

    if (input.tool === "question") return

    const isBuild = await isBuildStageSession(input, directory, ctx, buildSessions)
    if (isBuild) {
      // Track code edits during build session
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
      // Check if any build session had edits without verification
      for (const sid of editedSessions) {
        if (buildSessions.has(sid) && failedVerificationBySession.has(sid)) {
          const failure = failedVerificationBySession.get(sid)
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Verification command failed: " + failure.command, detail: failure.detail }))
          throw new Error("Verification command failed: " + failure.command + (failure.reason === "missing dependency" ? " (missing dependency)" : "") + ". Do not replace failed tests with syntax checks; fix/install the dependency or use the Question tool to report the blocker.")
        }
        if (buildSessions.has(sid) && !hasPlanProgress(directory, { sessionID: sid })) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Plan checklist was not updated during execution." }))
          throw new Error("Vela plan checklist was not updated. Mark completed plan steps in .vela/plan.md before reporting completion.")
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
        if (buildSessions.has(sid) && !committedSessions.has(sid)) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Execution ended without a local git commit." }))
          throw new Error("Vela build session ended without a local git commit. After verification passes, run git status/diff, git add, and git commit in the current worktree before reporting completion.")
        }
        if (buildSessions.has(sid) && !hasPrHandoff(directory)) {
          const taskId = currentTaskId({}, directory)
          const flagDir = resolve(directory, ".vela")
          try { mkdirSync(flagDir, { recursive: true }) } catch {}
          writeFileSync(verificationFlagPath, JSON.stringify({ verified: false, taskId, reason: "Execution ended without .vela/pr.md PR handoff." }))
          throw new Error("Vela build session ended without .vela/pr.md. After the local commit, write a Chinese PR handoff containing title, body, verification evidence, commit SHA, branch, and Vela task id.")
        }
      }
    }
  },
  })
}

export default VelaWorkflowPlugin
`;
}
