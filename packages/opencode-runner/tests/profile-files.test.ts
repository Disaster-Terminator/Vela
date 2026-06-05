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

describe("Vela OpenCode profile files", () => {
  it("defines planner, builder, command, and plugin files", () => {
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
    expect(files.map((file) => file.path)).toContain("agents/vela-plan.md");
    expect(files.map((file) => file.path)).toContain("commands/build-plan.md");
  });

  it("defines Vela Pilot as the default single-worker agent without removing legacy plan/build", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);
    const agentNames = Object.keys(config.agent);

    expect(agentNames.slice(0, 5)).toEqual(["plan", "build", VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_BUILDER_AGENT]);
    expect(config.agent[VELA_PILOT_AGENT]).toMatchObject({
      mode: "primary",
      prompt: "{file:./agents/vela-pilot.md}"
    });
    expect(config.agent[VELA_PILOT_AGENT].hidden).toBeUndefined();
    expect(config.agent[VELA_PLANNER_AGENT]).toBeDefined();
    expect(config.agent[VELA_BUILDER_AGENT]).toBeDefined();
    expect(files.map((file) => file.path)).toContain("agents/vela-pilot.md");
  });

  it("generates Vela Pilot built-in skill files and injects their names into the pilot prompt", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const paths = files.map((file) => file.path);
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;
    const skillNames = [
      "vela-task-routing",
      "vela-step-discipline",
      "vela-verification",
      "vela-code-change",
      "vela-tdd",
      "vela-debugging",
      "vela-frontend-change",
      "vela-pr-draft"
    ];

    expect(paths).toEqual(expect.arrayContaining(skillNames.map((name) => `skills/${name}.md`)));
    for (const name of skillNames) {
      expect(pilot).toContain(name);
    }
    expect(pilot).toContain("For complex tasks, write a draft plan before asking clarification questions");
    expect(pilot).toContain("Do not edit product source files before the clarification checkpoint");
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

  it("lets the build-plan plugin resolve the task id from the OpenCode session worktree", async () => {
    const taskId = "task-from-directory";
    const root = mkdtempSync(join(tmpdir(), "vela-build-plan-plugin-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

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
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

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
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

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
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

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

  it("requires Vela Pilot to ask a clarification question before source edits", async () => {
    const taskId = "task-pilot";
    const sessionID = "ses_pilot";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tool-guard-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_plan" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Draft plan\n" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot" },
        { args: { filePath: "src/app.ts" } }
      )
    ).rejects.toThrow("Vela Pilot must ask a clarification question before editing source files");

    await hooks["tool.execute.before"]({ tool: "question", sessionID, callID: "call_pilot_question" }, { args: {} });

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot_after_question" },
        { args: { filePath: "src/app.ts" } }
      )
    ).resolves.toBeUndefined();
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

  it("requires a recorded clarification decision before marking a plan ready", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const planner = files.find((file) => file.path === "agents/vela-plan.md")!.content;

    expect(planner).toContain("MANDATORY INTERVIEW PROCESS");
    expect(planner).toContain("You MUST use the OpenCode Question tool at least ONCE before marking the plan ready");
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
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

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
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, command: "pnpm build" }, { args: {} });

      await expect(hooks["event"]({ event: { type: "complete" } })).rejects.toThrow("Missing planned verification commands: pnpm test");

      await hooks["tool.execute.before"]({ tool: "bash", sessionID, command: "pnpm test" }, { args: {} });
      await expect(hooks["event"]({ event: { type: "complete" } })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("blocks plan-ready marker if no question was asked during planning", async () => {
    const taskId = "task-for-question-check";
    const sessionID = "ses_plan_question";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-question-test-"));
    const worktree = join(root, taskId);
    const planDir = join(worktree, ".vela/tasks", taskId);
    mkdirSync(planDir, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-question.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    // Try to write plan with ready marker WITHOUT asking any question
    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Plan\n\n<!-- vela:plan-ready -->\n" } }
      )
    ).rejects.toThrow("You cannot mark the plan as ready without asking at least one clarifying question");

    // Now ask a question first
    await hooks["tool.execute.before"]({ tool: "question", sessionID, callID: "call_question" }, { args: {} });

    // Now writing plan-ready should succeed
    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan2" },
        { args: { filePath: `.vela/tasks/${taskId}/plan.md`, text: "# Plan\n\n<!-- vela:plan-ready -->\n" } }
      )
    ).resolves.toBeUndefined();
  });
});
