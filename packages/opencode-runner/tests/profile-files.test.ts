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
  VELA_PLAN_TO_BUILD_COMMAND
} from "../src/index.js";

function writePlan(worktree: string, content = "# Plan\n\n<!-- vela:plan-ready -->\n") {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "plan.md"), content);
}

function writePrHandoff(worktree: string, content = "# PR\n\n## 验证\n- pnpm test passed\n") {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "pr.md"), content);
}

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
    expect(config.plugin).toEqual(["./plugins/vela-workflow.mjs"]);
    expect(JSON.stringify(config)).not.toContain("github.com/obra/superpowers");
    expect(files.map((file) => file.path)).toContain("agents/vela-plan.md");
    expect(files.map((file) => file.path)).toContain("commands/build-plan.md");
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
    expect(pilot).toContain("If the user message starts with `vela:` or `vela `");
    expect(pilot).toContain("When a Superpowers skill says to create a worktree, use the Vela-bound worktree already provided");
    expect(pilot).toContain("When a Superpowers skill says to save plans under docs/superpowers, write the Vela task plan path instead");
    expect(pilot).toContain("When a Superpowers skill requires asking the user, call the OpenCode-native question tool");
    expect(pilot).toContain("The OpenCode tool name is `question`; call it with a `questions` array");
    expect(pilot).toContain("Every option object must include both `label` and non-empty `description`");
    expect(pilot).toContain("If you present alternatives such as 方案A/方案B");
    expect(pilot).toContain("When `superpowers/brainstorming` says to ask clarifying questions, propose approaches, present a design, get approval, or request spec review");
    expect(pilot).toContain("Plain assistant text is not a valid waiting state");
    expect(pilot).toContain("For non-trivial product features, full-stack changes, data model changes, permission changes, user-facing behavior changes, or architecture choices");
    expect(pilot).toContain("Before that first question tool call on non-trivial product work, do not write files");
    expect(pilot).toContain("A single architecture-direction question is not enough for non-trivial product work");
    expect(pilot).toContain("use a short batched OpenCode `question` tool call with multiple focused question entries");
    expect(pilot).toContain("Multiple batches are allowed when earlier answers reveal new ambiguity");
    expect(pilot).not.toContain("ask one focused OpenCode question per unresolved dimension");
    expect(pilot).toContain("Do not treat choosing an approach as completion of brainstorming");
    expect(pilot).toContain("Do not add a separate design-summary approval gate before the Vela plan");
    expect(pilot).toContain("If the task is non-trivial product work, ask the user through the OpenCode-native question tool before writing the Vela plan");
    expect(pilot).toContain("Do not ask whether to write the plan");
    expect(pilot).toContain("Do not write Superpowers design docs in Vela Pilot unless the user explicitly asks");
    expect(pilot).toContain("## Post-Plan Decision Gate");
    expect(pilot).toContain("header: `Vela 下一步`");
    expect(pilot).toContain("question: `计划已生成，下一步怎么处理？`");
    expect(pilot).toContain("label: `执行计划`");
    expect(pilot).toContain("label: `请求高标准审查`");
    expect(pilot).toContain("label: `修改计划`");
    expect(pilot).toContain("continue in this same Pilot session using the execution continuation prompt");
    expect(pilot).not.toContain("/build-plan");
    expect(pilot).not.toContain("legacy Vela Build");
    expect(pilot).not.toContain("TodoWrite");
    expect(pilot).not.toContain("workflow plugin blocks");
    expect(pilot).not.toContain("CLEARANCE CHECKLIST");
    expect(pilot).not.toContain("Question({");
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
    expect(brainstorming).toContain("every clarifying question, approach choice, and post-plan review gate MUST use the OpenCode-native `question` tool");
    expect(brainstorming).toContain("If you present 2-3 approaches, call the `question` tool in that same turn with those options");
    expect(brainstorming).toContain("ask short batches of focused questions through the `question` tool");
    expect(brainstorming).toContain("Multiple question batches are allowed when earlier answers reveal new ambiguity");
    expect(brainstorming).toContain("do not ask for a separate design-summary approval");
    expect(brainstorming).not.toContain("one question at a time");
    expect(brainstorming).not.toContain("User reviews design summary");
    expect(brainstorming).toContain("do not write design docs, specs, plans, or any other files before the first `question` tool call");
    expect(brainstorming).toContain("capture the design decisions inside the Vela plan");
    expect(brainstorming).toContain("the Vela plan is ready and the post-plan decision gate chooses execution");
    expect(brainstorming).toContain("Ask multiple currently known questions in one OpenCode `question` call");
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
    expect(executingPlans).toContain("Use the OpenCode-native `question` tool when blocked");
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
    expect(planner).toContain("wait for the user's post-plan decision answer");
    expect(planner).not.toContain("/build-plan");
    expect(planner).toContain("Request Review");
    expect(planner).toContain("Revise Plan");
  });

  it("lets the build-plan plugin resolve the task id from the OpenCode session worktree", async () => {
    const taskId = "task-from-directory";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-plugin-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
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
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-task-root.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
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
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-prepare.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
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
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-tool-guard.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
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

  it("does not apply planner or mandatory-question guards to Vela Pilot source edits", async () => {
    const taskId = "task-pilot";
    const sessionID = "ses_pilot";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tool-guard-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_plan" },
        { args: { filePath: ".vela/plan.md", text: "# Draft plan\n" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot" },
        { args: { filePath: "src/app.ts" } }
      )
    ).resolves.toBeUndefined();
  });

  it("blocks Vela Pilot from writing Superpowers spec documents into the worktree", async () => {
    const taskId = "task-pilot-spec";
    const sessionID = "ses_pilot_spec";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-spec-guard-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-spec.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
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

  it("allows Vela Pilot execution sessions to edit source without TDD write-time gates", async () => {
    const taskId = "task-pilot-tdd";
    const sessionID = "ses_pilot_tdd";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tdd-gate-"));
    const worktree = join(root, taskId);
    writePlan(worktree);
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-tdd.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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
      ).resolves.toBeUndefined();

      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_exec_skill" },
        { args: { name: "superpowers/executing-plans" } }
      );
      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_without_tdd" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();

      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_tdd_skill" },
        { args: { name: "superpowers/test-driven-development" } }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_before_test" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();

      await hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_test_write" },
        { args: { filePath: "src/app.test.ts" } }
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
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-tool-guard-reload.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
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
    const plugin = files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content;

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
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-event.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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

  it("requires build sessions to create a local commit before completion", async () => {
    const taskId = "task-for-commit-check";
    const sessionID = "ses_build_commit_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-commit-check-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-commit-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("without a local git commit");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires build sessions to write the PR handoff after committing", async () => {
    const taskId = "task-for-pr-handoff-check";
    const sessionID = "ses_build_pr_handoff_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-pr-handoff-check-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pr-handoff-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("without .vela/pr.md");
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
    writePlan(
      worktree,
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
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      writePrHandoff(worktree);
      await expect(hooks["event"]({ event: { type: "complete" } })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not allow syntax checks to replace a failed test command with missing dependencies", async () => {
    const taskId = "task-for-failed-test";
    const sessionID = "ses_build_failed_test";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-failed-test-"));
    const worktree = join(root, taskId);
    writePlan(
      worktree,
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
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_syntax", command: "node -c src/app.ts" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_syntax", command: "node -c src/app.ts" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("Verification command failed: npm test");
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
    mkdirSync(join(worktree, ".vela"), { recursive: true });
    const planPath = join(worktree, ".vela", "plan.md");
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
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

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
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      writePrHandoff(worktree);
      await expect(hooks["event"]({ event: { type: "complete" } })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not block plan-ready marker solely because no question was asked during planning", async () => {
    const taskId = "task-for-question-check";
    const sessionID = "ses_plan_question";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-question-test-"));
    const worktree = join(root, taskId);
    mkdirSync(worktree, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-question.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan" },
        { args: { filePath: ".vela/plan.md", text: "# Plan\n\n<!-- vela:plan-ready -->\n" } }
      )
    ).resolves.toBeUndefined();
  });
});
