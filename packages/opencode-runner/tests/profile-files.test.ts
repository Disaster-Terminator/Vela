import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildVelaOpenCodeProfileFiles, VELA_BUILDER_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND } from "../src/index.js";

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

  it("keeps checked-in OpenCode profile files synchronized with the generated profile", () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
    const files = buildVelaOpenCodeProfileFiles();
    const checkedInPaths = ["agents/vela-plan.md", "agents/vela-build.md", "commands/build-plan.md", "plugins/vela-workflow.mjs"];

    for (const path of checkedInPaths) {
      const generated = files.find((file) => file.path === path)!.content;

      expect(readFileSync(join(root, "opencode", path), "utf8")).toBe(generated);
    }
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

    expect(planner).toContain("Clarification decision");
    expect(planner).toContain("No clarification needed");
    expect(planner).toContain("Only append `<!-- vela:plan-ready -->` after recording the clarification decision");
  });
});
