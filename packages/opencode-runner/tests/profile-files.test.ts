import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildVelaOpenCodeProfileFiles,
  VELA_BUILDER_AGENT,
  VELA_PILOT_AGENT,
  VELA_PLANNER_AGENT,
  VELA_PLAN_TO_BUILD_COMMAND,
  VELA_WORKFLOW_CONTRACT_ID
} from "../src/index.js";

describe("Vela OpenCode profile files", () => {
  it("defines planner, builder, command, vendored Superpowers skills, and plugin files", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);

    expect(config.agent[VELA_PLANNER_AGENT].mode).toBe("primary");
    expect(config.agent[VELA_BUILDER_AGENT].mode).toBe("primary");
    expect(config.agent.plan.hidden).toBe(true);
    expect(config.agent.build.hidden).toBe(true);
    expect(config.agent[VELA_PLANNER_AGENT].hidden).toBeUndefined();
    expect(config.agent[VELA_BUILDER_AGENT].hidden).toBeUndefined();
    expect(config.command[VELA_PLAN_TO_BUILD_COMMAND].agent).toBe(VELA_BUILDER_AGENT);
    expect(config.plugin).toEqual([`./plugins/vela-workflow.${VELA_WORKFLOW_CONTRACT_ID}.mjs`]);
    expect(JSON.stringify(config)).not.toContain("github.com/obra/superpowers");
    expect(files.map((file) => file.path)).toContain("agents/vela-plan.md");
    expect(files.map((file) => file.path)).toContain("commands/build-plan.md");
    expect(files.map((file) => file.path)).toContain(`plugins/vela-workflow.${VELA_WORKFLOW_CONTRACT_ID}.mjs`);
    expect(files.map((file) => file.path)).toContain("skills/superpowers/using-superpowers/SKILL.md");
    expect(files.map((file) => file.path)).toContain("skills/superpowers/executing-plans/SKILL.md");
    expect(files.map((file) => file.path)).toContain("skills/superpowers/test-driven-development/SKILL.md");
  });

  it("defines Vela Pilot as the default single-worker agent without removing legacy plan/build", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);
    const agentNames = Object.keys(config.agent);

    expect(agentNames.slice(0, 5)).toEqual(["plan", "build", VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_BUILDER_AGENT]);
    expect(config.agent[VELA_PILOT_AGENT]).toMatchObject({
      mode: "primary",
      prompt: "{file:./agents/vela-pilot.md}",
      permission: {
        bash: "allow",
        edit: "allow",
        write: "allow",
        question: "allow",
        skill: "allow"
      }
    });
    expect(config.agent[VELA_PILOT_AGENT].hidden).toBeUndefined();
    expect(config.agent[VELA_PLANNER_AGENT]).toBeDefined();
    expect(config.agent[VELA_BUILDER_AGENT]).toBeDefined();
    expect(files.map((file) => file.path)).toContain("agents/vela-pilot.md");
  });

  it("adapts Superpowers discipline to the Vela workflow envelope", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const paths = files.map((file) => file.path);
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;

    expect(paths).not.toEqual(expect.arrayContaining(["skills/vela-task-routing.md", "skills/vela-step-discipline.md"]));
    expect(pilot).toContain("Superpowers provides the discipline; Vela provides the control plane");
    expect(pilot).toContain("Use the OpenCode-native skill tool");
    expect(pilot).toContain("superpowers/brainstorming");
    expect(pilot).toContain("superpowers/writing-plans");
    expect(pilot).toContain("superpowers/executing-plans");
    expect(pilot).toContain("superpowers/test-driven-development");
    expect(pilot).toContain("superpowers/verification-before-completion");
    expect(pilot).toContain("Load it before marking any behavior-change plan ready");
    expect(pilot).toContain("Normal proactive questions have exactly two timings");
    expect(pilot).toContain("When a Superpowers skill says to create a worktree, use the Vela-bound worktree already provided");
    expect(pilot).toContain("When a Superpowers skill says to save plans under docs/superpowers, write the Vela task plan path instead");
    expect(pilot).toContain("When a Superpowers skill requires asking the user, map it into Vela's question protocol");
    expect(pilot).toContain("The OpenCode tool name is `question`; call it with a `questions` array");
    expect(pilot).toContain("Every option object must include both `label` and non-empty `description`");
    expect(pilot).toContain("batch unresolved product questions into the single pre-plan Vela question");
    expect(pilot).toContain("Plain assistant text is not a valid waiting state");
    expect(pilot).toContain("Vela Pilot follows a Sisyphus-style single-agent worker flow");
    expect(pilot).toContain("## 计划前自检");
    expect(pilot).toContain("If the self-check has unresolved questions, call the OpenCode-native question tool before marking the plan ready");
    expect(pilot).toContain("Do not treat choosing an approach as completion of brainstorming");
    expect(pilot).toContain("Do not write Superpowers design docs in Vela Pilot unless the user explicitly asks");
    expect(pilot).toContain("## Post-Plan Decision Gate");
    expect(pilot).toContain("header: `Vela 下一步`");
    expect(pilot).toContain("question: `计划已生成，下一步怎么处理？`");
    expect(pilot).toContain("Use only fields supported by the OpenCode `question` tool schema: `question`, `header`, `options`, and `multiple`");
    expect(pilot).toContain("label: `执行计划`");
    expect(pilot).toContain("label: `请求高标准审查`");
    expect(pilot).toContain("label: `修改计划`");
    expect(pilot).toContain("Vela will keep the same Pilot session");
    expect(pilot).toContain("do not switch to legacy Vela Build");
    expect(pilot).not.toContain("custom: false");
    expect(pilot).not.toContain("non-trivial product work");
    expect(pilot).not.toContain("workflow plugin blocks");
    expect(pilot).not.toContain("CLEARANCE CHECKLIST");
    expect(pilot).not.toContain("Question({");
    expect(pilot).not.toContain("If you present alternatives such as 方案A/方案B");
  });

  it("uses Superpowers plans instead of a Vela-owned schema checklist", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;

    expect(pilot).toContain("REQUIRED SUB-SKILL");
    expect(pilot).toContain("REQUIRED SUB-SKILL: test-driven-development");
    expect(pilot).toContain("Plans must be written in Chinese");
    expect(pilot).toContain("checkbox");
    expect(pilot).toContain("No placeholders");
    expect(pilot).not.toContain("schemaVersion");
    expect(pilot).not.toContain("verifyCommands");
  });

  it("vendors the Superpowers brainstorming skill with Vela question-tool gates", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const brainstorming = files.find((file) => file.path === "skills/superpowers/brainstorming/SKILL.md")!.content;

    expect(brainstorming).toContain("<VELA-OPENCODE-ADAPTATION>");
    expect(brainstorming).toContain("normal user gates are limited to");
    expect(brainstorming).toContain("Do not create separate approach-choice, design-approval, or spec-review stops");
    expect(brainstorming).toContain("one short batch of focused questions in one `question` tool call");
    expect(brainstorming).not.toContain("one question at a time");
    expect(brainstorming).toContain("capture decisions and assumptions inside the Vela plan");
    expect(brainstorming).toContain("Do NOT invoke implementation skills or write product code until repository exploration is complete");
    expect(brainstorming).toContain("Choose approach");
    expect(brainstorming).toContain("do not ask for approach approval unless the choice is genuinely blocking");
    expect(brainstorming).not.toContain("docs/superpowers/specs");
  });

  it("vendors the Superpowers writing-plans skill with a minimal Vela adaptation", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const writingPlans = files.find((file) => file.path === "skills/superpowers/writing-plans/SKILL.md")!.content;

    expect(writingPlans).toContain("# Writing Plans");
    expect(writingPlans).toContain("## Bite-Sized Task Granularity");
    expect(writingPlans).toContain("## No Placeholders");
    expect(writingPlans).toContain("## Self-Review");
    expect(writingPlans).toContain("<VELA-OPENCODE-ADAPTATION>");
    expect(writingPlans).toContain("Save plans to the exact Vela plan path");
    expect(writingPlans).toContain("REQUIRED SUB-SKILL: executing-plans");
    expect(writingPlans).toContain("REQUIRED SUB-SKILL: test-driven-development");
    expect(writingPlans).toContain("REQUIRED SUB-SKILL: verification-before-completion");
    expect(writingPlans).toContain("Plans must be written in Chinese");
    expect(writingPlans).not.toContain("subagent-driven-development");
    expect(writingPlans).not.toContain("docs/superpowers/plans");
  });

  it("vendors the Superpowers executing-plans skill with a minimal Vela adaptation", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const executingPlans = files.find((file) => file.path === "skills/superpowers/executing-plans/SKILL.md")!.content;

    expect(executingPlans).toContain("# Executing Plans");
    expect(executingPlans).toContain("Load plan, review critically, execute all tasks, report when complete.");
    expect(executingPlans).toContain("### Step 1: Load and Review Plan");
    expect(executingPlans).toContain("### Step 2: Execute Tasks");
    expect(executingPlans).toContain("## When to Stop and Ask for Help");
    expect(executingPlans).toContain("<VELA-OPENCODE-ADAPTATION>");
    expect(executingPlans).toContain("Execute the current Vela plan in the same Vela Pilot session");
    expect(executingPlans).toContain("Load `superpowers/test-driven-development` before source edits");
    expect(executingPlans).toContain("Use the OpenCode-native `question` tool only for blockers");
    expect(executingPlans).toContain("Do not stop for ordinary test failures");
    expect(executingPlans).not.toContain("subagent-driven-development");
    expect(executingPlans).not.toContain("finishing-a-development-branch");
  });

  it("requires build-plan runs to report honest verification status", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const builder = files.find((file) => file.path === "agents/vela-build.md")!.content;
    const command = files.find((file) => file.path === "commands/build-plan.md")!.content;

    expect(builder).toContain("Do not mark the task complete if verification did not run");
    expect(command).toContain("If verification cannot run, report the task as not verified");
  });

  it("requires the planner to ask the user what to do after a ready plan", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const planner = files.find((file) => file.path === "agents/vela-plan.md")!.content;

    expect(planner).toContain("After appending the plan-ready marker, you MUST immediately call the OpenCode-native Question tool");
    expect(planner).toContain("/build-plan");
    expect(planner).toContain("Request Review");
    expect(planner).toContain("Revise Plan");
  });

  it("injects a concise Vela Pilot contract through the OpenCode system transform hook", async () => {
    const taskId = "task-for-system-transform";
    const root = mkdtempSync(join(tmpdir(), "vela-system-transform-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT, taskId }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-system-transform.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });
    const output = { system: ["base prompt"] };

    await hooks["experimental.chat.system.transform"]?.(
      { sessionID: "ses_system_transform", model: { id: "model", providerID: "provider" } },
      output
    );

    const system = output.system.join("\n");
    expect(system).toContain("Vela Pilot contract");
    expect(system).toContain(`Vela task id: ${taskId}`);
    expect(system).toContain(`Required plan file: .vela/tasks/${taskId}/plan.md`);
    expect(system).toContain("If the user message starts with `vela:` or `vela `");
    expect(system).toContain("Use OpenCode `question` for user gates");
    expect(system).toContain("Include `## 计划前自检` before marking a Vela plan ready");
    expect(system).toContain("Normal proactive questions happen only after exploration before the ready plan");
    expect(system).toContain("Do not write behavior source before a relevant test file");
    expect(system).toContain("database setup");
  });

  it("lets the build-plan plugin resolve the task id from the OpenCode session worktree", async () => {
    const taskId = "task-from-directory";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-plugin-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const originalTaskId = process.env.VELA_TASK_ID;
    const originalCurrentTaskId = process.env.VELA_CURRENT_TASK_ID;
    delete process.env.VELA_TASK_ID;
    delete process.env.VELA_CURRENT_TASK_ID;
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({ directory: worktree });
      await expect(hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND })).resolves.toBeUndefined();
    } finally {
      if (originalTaskId === undefined) delete process.env.VELA_TASK_ID;
      else process.env.VELA_TASK_ID = originalTaskId;
      if (originalCurrentTaskId === undefined) delete process.env.VELA_CURRENT_TASK_ID;
      else process.env.VELA_CURRENT_TASK_ID = originalCurrentTaskId;
    }
  });

  it("resolves the task id from the parent directory in the task-root worktree layout", async () => {
    const taskId = "task-root-layout";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-plugin-task-root-"));
    const worktree = join(root, ".vela/tasks", taskId, "worktree");
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-task-root.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const originalTaskId = process.env.VELA_TASK_ID;
    const originalCurrentTaskId = process.env.VELA_CURRENT_TASK_ID;
    delete process.env.VELA_TASK_ID;
    delete process.env.VELA_CURRENT_TASK_ID;
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({ directory: worktree });
      await expect(hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND })).resolves.toBeUndefined();
    } finally {
      if (originalTaskId === undefined) delete process.env.VELA_TASK_ID;
      else process.env.VELA_TASK_ID = originalTaskId;
      if (originalCurrentTaskId === undefined) delete process.env.VELA_CURRENT_TASK_ID;
      else process.env.VELA_CURRENT_TASK_ID = originalCurrentTaskId;
    }
  });

  it("prepares the Vela build stage before native build-plan command execution", async () => {
    const taskId = "task-from-directory";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-prepare-plugin-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-prepare.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const originalApiUrl = process.env.VELA_API_URL;
    const calls: Array<{ input: string; method?: string }> = [];
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async (input: string, init?: { method?: string }) => {
          calls.push({ input: String(input), method: init?.method });
          return new Response(JSON.stringify({ accepted: true }), {
            status: 202,
            headers: { "content-type": "application/json" }
          });
        }
      });
      await expect(hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }

    expect(calls).toEqual([{ input: "http://vela.test/api/tasks/task-from-directory/commands/build-plan/prepare", method: "POST" }]);
  });

  it("stops applying planner write guards after the build-plan command switches the session", async () => {
    const taskId = "task-from-directory";
    const sessionID = "ses_build";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-tool-guard-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-tool-guard.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ accepted: true }), {
            status: 202,
            headers: { "content-type": "application/json" }
          })
      });

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_plan" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("Vela planner can only write the current task plan.md");

      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires Vela Pilot to write tests before behavior source edits", async () => {
    const taskId = "task-pilot";
    const sessionID = "ses_pilot";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tool-guard-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "test-driven-development" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_plan" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Draft plan\n" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot_source_before_test" },
        { args: { filePath: "src/app.ts" } }
      )
    ).rejects.toThrow("run it to a real RED failure");

    await hooks["tool.execute.before"](
      { tool: "write", sessionID, callID: "call_pilot_test" },
      { args: { filePath: "src/app.test.ts", text: "test('x', () => {})\n" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot_source_after_test_without_red" },
        { args: { filePath: "src/app.ts" } }
      )
    ).rejects.toThrow("run it to a real RED failure");

    await hooks["tool.execute.before"](
      { tool: "bash", sessionID, callID: "call_pilot_red", command: "npm test src/app.test.ts" },
      { args: {} }
    );
    await hooks["tool.execute.after"](
      { tool: "bash", sessionID, callID: "call_pilot_red", command: "npm test src/app.test.ts" },
      { args: {}, state: { structured: { exitCode: 1 }, error: "AssertionError: expected draft filter" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot_source_after_test" },
        { args: { filePath: "src/app.ts" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot_second_source_without_new_red" },
        { args: { filePath: "src/other.ts" } }
      )
    ).rejects.toThrow("run it to a real RED failure");
  });

  it("does not require TDD for docs-only Pilot edits", async () => {
    const taskId = "task-pilot-docs";
    const sessionID = "ses_pilot_docs";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-docs-tool-guard-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-docs.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_docs" },
        { args: { filePath: "docs/operations/handoff.md", text: "# Handoff\n" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot_readme" },
        { args: { filePath: "README.md" } }
      )
    ).resolves.toBeUndefined();
  });

  it("blocks Vela Pilot from writing Superpowers spec documents into the worktree", async () => {
    const taskId = "task-pilot-spec";
    const sessionID = "ses_pilot_spec";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-spec-guard-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-spec.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_spec" },
        { args: { filePath: "docs/superpowers/specs/2026-06-06-design.md", text: "# Spec\n" } }
      )
    ).rejects.toThrow("Vela Pilot must not write docs/superpowers/specs files");
  });

  it("requires Vela Pilot to load TDD before marking behavior plans ready but allows docs-only plans", async () => {
    const taskId = "task-pilot-plan-tdd";
    const sessionID = "ses_pilot_plan_tdd";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-plan-tdd-gate-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-plan-tdd.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_draft_plan_without_tdd" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Draft Plan\n" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_behavior_ready_plan_without_tdd" },
        {
          args: {
            filePath: `.vela/tasks/${taskId}/plan.md`,
            text: [
              "# Plan",
              "",
              "## 计划前自检",
              "- 未决问题: 无",
              "",
              "## Steps",
              "- [ ] 修改 `src/app.ts` 的行为",
              "- [ ] RED: write `src/app.test.ts`",
              "- [ ] GREEN: run `npm test src/app.test.ts`",
              "",
              "<!-- vela:plan-ready -->"
            ].join("\n")
          }
        }
      )
    ).rejects.toThrow("before marking a behavior-code plan ready");

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_docs_ready_plan_without_tdd" },
        {
          args: {
            filePath: `.vela/tasks/${taskId}/plan.md`,
            text: [
              "# 文档整理计划",
              "",
              "## 计划前自检",
              "- 范围: 仅更新 docs/operations/handoff.md",
              "- 测试策略: TDD 不适用，文档改动使用 markdown review 验证。",
              "- 未决问题: 无",
              "",
              "## Steps",
              "- [ ] 更新 `docs/operations/handoff.md`",
              "",
              "<!-- vela:plan-ready -->"
            ].join("\n")
          }
        }
      )
    ).resolves.toBeUndefined();

    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "test-driven-development" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_plan_after_tdd" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Plan\n" } }
      )
    ).resolves.toBeUndefined();
  });

  it("requires Vela Pilot execution sessions to load TDD before source edits", async () => {
    const taskId = "task-pilot-tdd";
    const sessionID = "ses_pilot_tdd";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tdd-gate-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-tdd.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("Vela Pilot execution must load superpowers/executing-plans and superpowers/test-driven-development before editing behavior source files");

      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_exec_skill" },
        { args: { name: "superpowers/executing-plans" } }
      );
      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_without_tdd" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("Vela Pilot execution must load superpowers/executing-plans and superpowers/test-driven-development before editing behavior source files");

      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_tdd_skill" },
        { args: { name: "superpowers/test-driven-development" } }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_before_test" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("run it to a real RED failure");

      await hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_test_write" },
        { args: { filePath: "src/app.test.ts" } }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_without_red" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("run it to a real RED failure");

      await hooks["tool.execute.before"](
        { tool: "bash", sessionID, callID: "call_pilot_red", command: "npm test src/app.test.ts" },
        { args: {} }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_pilot_red", command: "npm test src/app.test.ts" },
        { args: {}, state: { structured: { exitCode: 1 }, error: "AssertionError: expected behavior" } }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_after_tdd" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("keeps build-stage tool guards open after plugin reload by reading the Vela snapshot", async () => {
    const taskId = "task-from-directory";
    const sessionID = "ses_build_reloaded";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-tool-guard-reload-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-tool-guard-reload.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);
    const originalApiUrl = process.env.VELA_API_URL;
    const calls: string[] = [];
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async (input: string) => {
          calls.push(String(input));
          return new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
      });

      await expect(
        hooks["tool.execute.before"]({ tool: "write", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }

    expect(calls).toEqual(["http://vela.test/api/tasks/task-from-directory/snapshot"]);
  });

  it("does not expose the unusable literal <taskId> path in the build-plan command template", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const command = files.find((file) => file.path === "commands/build-plan.md")!.content;

    expect(command).not.toContain("<taskId>");
    expect(command).toContain("current OpenCode worktree");
  });

  it("uses Superpowers planning discipline instead of mandatory performative questions", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const planner = files.find((file) => file.path === "agents/vela-plan.md")!.content;

    expect(planner).toContain("superpowers/writing-plans");
    expect(planner).toContain("superpowers/brainstorming");
    expect(planner).toContain("The OpenCode tool name is `question`; call it with a `questions` array");
    expect(planner).toContain("Do not write questions as markdown and answer them yourself");
    expect(planner).not.toContain("at least ONCE");
    expect(planner).not.toContain("workflow plugin will BLOCK");
  });

  it("enforces honest verification in builder prompt and plugin", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const builder = files.find((file) => file.path === "agents/vela-build.md")!.content;
    const plugin = files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content;

    expect(builder).toContain("You must run the verification commands specified in the plan");
    expect(builder).toContain("The Vela workflow plugin will block attempts to signal completion without running verification");
    expect(builder).toContain("MANDATORY VERIFICATION SEQUENCE");

    expect(plugin).toContain("isVerificationCommand");
    expect(plugin).toContain("isCompletionCommand");
    expect(plugin).toContain("You reported the task as complete without running verification");
    expect(plugin).toContain("Vela build session ended without verification");
  });

  it("checks verification status on complete event and fails if edits exist but no verification was run", async () => {
    const taskId = "task-for-event-check";
    const sessionID = "ses_build_event";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-event-test-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-event.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      // Switch to build mode
      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });

      // Simulate file edits
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });

      // End session without verification -> should throw error and write flag file
      await expect(
        hooks["event"]({ event: { type: "complete" } })
      ).rejects.toThrow("Vela build session ended without verification");

      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(existsSync(flagPath)).toBe(true);
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires build sessions to run all verification commands listed in the ready plan", async () => {
    const taskId = "task-for-planned-verification";
    const sessionID = "ses_build_planned_verify";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-planned-verification-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(
      join(planDir, "plan.md"),
      [
        "# Plan",
        "",
        "Verification:",
        "- `pnpm test`",
        "- `pnpm build`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-planned-verification.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_build_verify", command: "pnpm build" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_build_verify", command: "pnpm build" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("Missing planned verification commands: pnpm test");

      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test_verify", command: "pnpm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test_verify", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await expect(hooks["event"]({ event: { type: "complete" } })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not allow syntax checks to replace failed test commands with environment blockers", async () => {
    const taskId = "task-for-failed-test";
    const sessionID = "ses_build_failed_test";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-failed-test-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(
      join(planDir, "plan.md"),
      [
        "# Plan",
        "",
        "Verification:",
        "- `npm test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-failed-test.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test", command: "npm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "npm test" },
        {
          args: {},
          state: {
            structured: { exitCode: 1 },
            error: "Error: Cannot find package 'jsdom'"
          }
        }
      );
      await expect(
        hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_syntax", command: "node -c src/app.ts" }, { args: {} })
      ).rejects.toThrow("environment is not ready");

      await expect(
        hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_node_assert", command: "node tests/article-status.test.js" }, { args: {} })
      ).rejects.toThrow("environment is not ready");

      await expect(
        hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_install", command: "npm install" }, { args: {} })
      ).resolves.toBeUndefined();

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("Verification command failed: npm test");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("allows repository environment setup commands after database setup blocks tests", async () => {
    const taskId = "task-for-db-env";
    const sessionID = "ses_build_db_env";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-db-env-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(
      join(planDir, "plan.md"),
      [
        "# Plan",
        "",
        "Verification:",
        "- `pnpm test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-db-env.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test", command: "pnpm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        {
          args: {},
          state: {
            structured: { exitCode: 1 },
            error: "SequelizeConnectionError: database is not configured"
          }
        }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_seed", command: "pnpm run db:seed" }, { args: {} })
      ).resolves.toBeUndefined();

      await expect(
        hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_syntax", command: "node -c src/app.ts" }, { args: {} })
      ).rejects.toThrow("environment is not ready");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires build sessions to update the Vela plan checklist before completion", async () => {
    const taskId = "task-for-plan-checkbox";
    const sessionID = "ses_build_plan_checkbox";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-plan-checkbox-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    const planPath = join(planDir, "plan.md");
    writeFileSync(
      planPath,
      [
        "# Plan",
        "",
        "- [ ] Write test",
        "- [ ] Implement feature",
        "",
        "Verification:",
        "- `pnpm test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-plan-checkbox.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test", command: "pnpm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("Vela plan checklist was not updated");

      writeFileSync(
        planPath,
        [
          "# Plan",
          "",
          "- [x] Write test",
          "- [ ] Implement feature",
          "",
          "Verification:",
          "- `pnpm test`",
          "",
          "<!-- vela:plan-ready -->"
        ].join("\n")
      );
      await expect(hooks["event"]({ event: { type: "complete" } })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires Vela Pilot ready plans to include a plan-readiness self-check", async () => {
    const taskId = "task-for-question-check";
    const sessionID = "ses_plan_question";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-question-test-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-question.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "test-driven-development" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Plan\n\n<!-- vela:plan-ready -->\n" } }
      )
    ).rejects.toThrow("Vela Pilot plan must include 计划前自检 before marking the plan ready");
  });

  it("does not block plan-ready marker solely because no question was asked when self-check has no unresolved questions", async () => {
    const taskId = "task-for-ready-self-check";
    const sessionID = "ses_plan_ready_self_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-ready-self-check-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-ready-self-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "test-driven-development" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan" },
        {
          args: {
            filePath: `.vela/tasks/${taskId}/plan.md`,
            text: [
              "# Plan",
              "",
              "REQUIRED SUB-SKILL: test-driven-development",
              "",
              "## 计划前自检",
              "- 目标: 已明确",
              "- 范围: 已明确",
              "- 技术路线: 已明确",
              "- 测试策略: 已明确",
              "- 未决问题: 无",
              "",
              "- [ ] RED: write `src/article.test.ts`",
              "- [ ] Run `pnpm test src/article.test.ts`",
              "Expected: FAIL because article status is not implemented.",
              "- [ ] GREEN: implement minimal status support.",
              "- [ ] Run `pnpm test src/article.test.ts`",
              "Expected: PASS.",
              "",
              "<!-- vela:plan-ready -->",
              ""
            ].join("\n")
          }
        }
      )
    ).resolves.toBeUndefined();
  });

  it("requires an OpenCode question before marking a plan ready with unresolved self-check items", async () => {
    const taskId = "task-for-unresolved-self-check";
    const sessionID = "ses_plan_unresolved_self_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-unresolved-self-check-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-unresolved-self-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "test-driven-development" } }
    );

    const unresolvedPlan = [
      "# Plan",
      "",
      "REQUIRED SUB-SKILL: test-driven-development",
      "",
      "## 计划前自检",
      "- 目标: 已明确",
      "- 范围: 未决问题: 草稿是否仅作者可见？",
      "- 技术路线: 已明确",
      "- 测试策略: 已明确",
      "",
      "- [ ] RED: write `src/article.test.ts`",
      "- [ ] Run `pnpm test src/article.test.ts`",
      "Expected: FAIL because article status is not implemented.",
      "- [ ] GREEN: implement minimal status support.",
      "- [ ] Run `pnpm test src/article.test.ts`",
      "Expected: PASS.",
      "",
      "<!-- vela:plan-ready -->",
      ""
    ].join("\n");

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan_before_question" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: unresolvedPlan } }
      )
    ).rejects.toThrow("Vela Pilot must use OpenCode question before marking a plan ready with unresolved questions");

    await hooks["tool.execute.before"](
      { tool: "question", sessionID, callID: "call_question" },
      { args: { questions: [{ header: "需求澄清", question: "草稿是否仅作者可见？", options: [] }] } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan_after_question" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: unresolvedPlan } }
      )
    ).resolves.toBeUndefined();
  });

  it("rejects Vela Pilot ready plans without concrete TDD steps", async () => {
    const taskId = "task-for-weak-tdd-plan";
    const sessionID = "ses_weak_tdd_plan";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-weak-tdd-plan-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-weak-tdd-plan.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path.startsWith("plugins/vela-workflow.") && file.path.endsWith(".mjs"))!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "test-driven-development" } }
    );

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_weak_plan" },
        {
          args: {
            filePath: `.vela/tasks/${taskId}/plan.md`,
            text: [
              "# Plan",
              "",
              "## 计划前自检",
              "- 目标: 已明确",
              "- 范围: 已明确",
              "- 技术路线: 已明确",
              "- 测试策略: 已明确",
              "- 未决问题: 无",
              "",
              "- [ ] Implement feature",
              "- [ ] Run lint",
              "",
              "<!-- vela:plan-ready -->",
              ""
            ].join("\n")
          }
        }
      )
    ).rejects.toThrow("Vela plan must include concrete RED/GREEN test steps before it can be marked ready");
  });
});
