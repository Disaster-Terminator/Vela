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

  it("defines the default Pilot around the Vela Delivery Method instead of a runtime Superpowers chain", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const paths = files.map((file) => file.path);
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;

    expect(paths).not.toEqual(expect.arrayContaining(["skills/vela-task-routing.md", "skills/vela-step-discipline.md"]));
    expect(pilot).toContain("OpenCode owns the runtime. Vela owns the task state projection");
    expect(pilot).toContain("## Vela Delivery Method");
    expect(pilot).toContain("## Intent Gate");
    expect(pilot).toContain("## Question Gate");
    expect(pilot).toContain("## Plan Contract");
    expect(pilot).toContain("## Language And Delivery Writing");
    expect(pilot).toContain("Use Chinese by default");
    expect(pilot).toContain("visible reasoning summaries");
    expect(pilot).toContain("commit messages");
    expect(pilot).toContain("public PR descriptions");
    expect(pilot).toContain("Keep code identifiers");
    expect(pilot).toContain("Code comments follow the target repository's local convention");
    expect(pilot).toContain("Repository convention may control commit type, scope, casing, and shape");
    expect(pilot).toContain("does not override the Chinese-language rule");
    expect(pilot).not.toContain("fix: 中文标题");
    expect(pilot).not.toContain("feat: 中文标题");
    expect(pilot).toContain("must not include Vela task ids");
    expect(pilot).toContain("Agent prose is not state truth");
    expect(pilot).toContain("OpenCode events, worktree artifacts, and git facts");
    expect(pilot).toContain("one primary OpenCode session lineage");
    expect(pilot).toContain("`.vela/pr.md` is the PR handoff artifact for Vela, not a GitHub PR");
    expect(pilot).not.toContain("Sisyphus");
    expect(pilot).toContain("If the user message starts with `vela:` or `vela `");
    expect(pilot).toContain("Edit only inside the bound task worktree");
    expect(pilot).toContain("The OpenCode tool name is `question`; call it with a `questions` array");
    expect(pilot).toContain("Every option object must include both `label` and non-empty `description`");
    expect(pilot).toContain("Plain assistant text is not a valid waiting state");
    expect(pilot).toContain("ask a short batch of focused questions in one OpenCode `question` call");
    expect(pilot).toContain("Multiple batches are allowed when earlier answers reveal new ambiguity");
    expect(pilot).toContain("Do not ask whether to commit, split commits, write `.vela/pr.md`, enter PR-ready state, or continue after the user chose `执行计划`");
    expect(pilot).toContain("`.vela/plan.md`");
    expect(pilot).toContain("`.vela/pr.md`");
    expect(pilot).toContain("verification commands with expected results");
    expect(pilot).toContain("Vela will not send a separate execution continuation prompt");
    expect(pilot).toContain("When the OpenCode `question` tool returns `执行计划`, continue execution yourself");
    expect(pilot).toContain("Do not include a long execution transcript in the plan-ready response");
    expect(pilot).toContain("Do not ask whether to write the plan");
    expect(pilot).toContain("For new features, bug fixes, refactors, or behavior changes, load compact `superpowers/brainstorming` before writing the plan");
    expect(pilot).toContain("Every confirmed decision must cite its source");
    expect(pilot).toContain("## Post-Plan Decision Gate");
    expect(pilot).toContain("superpowers/writing-plans");
    expect(pilot).toContain("superpowers/brainstorming");
    expect(pilot).toContain("header: `Vela 下一步`");
    expect(pilot).toContain("question: `计划已生成，下一步怎么处理？`");
    expect(pilot).toContain("label: `执行计划`");
    expect(pilot).toContain("label: `请求高标准审查`");
    expect(pilot).toContain("label: `修改计划`");
    expect(pilot).toContain("immediately load compact `superpowers/executing-plans`");
    expect(pilot).toContain("Do not wait for another Vela prompt");
    expect(pilot).not.toContain("using the execution continuation prompt");
    expect(pilot).not.toContain("before Vela steers");
    expect(pilot).not.toContain("stage-disclosed");
    expect(pilot).not.toContain("superpowers/using-superpowers");
    expect(pilot).not.toContain("superpowers/test-driven-development");
    expect(pilot).not.toContain("superpowers/verification-before-completion");
    expect(pilot).not.toContain("REQUIRED SUB-SKILL");
    expect(pilot).not.toContain("/build-plan");
    expect(pilot).not.toContain("legacy Vela Build");
    expect(pilot).not.toContain("TodoWrite");
    expect(pilot).not.toContain("workflow plugin blocks");
    expect(pilot).not.toContain("CLEARANCE CHECKLIST");
    expect(pilot).not.toContain("Question({");
  });

  it("uses a Vela-owned plan contract without Superpowers plan boilerplate", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;

    expect(pilot).not.toContain("REQUIRED SUB-SKILL");
    expect(pilot).toContain("Plans must be written in Chinese");
    expect(pilot).toContain("checkbox");
    expect(pilot).toContain("acceptance behavior");
    expect(pilot).not.toContain("schemaVersion");
    expect(pilot).not.toContain("verifyCommands");
  });

  it("vendors a compact brainstorming skill with Vela question-tool gates", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const brainstorming = files.find((file) => file.path === "skills/superpowers/brainstorming/SKILL.md")!.content;

    expect(brainstorming).toContain("# Brainstorming");
    expect(brainstorming).toContain("Do not treat implementation-changing decisions as assumptions");
    expect(brainstorming).toContain("different code, tests, user-visible behavior, API/DB shape");
    expect(brainstorming).toContain("ask one short focused batch through the OpenCode-native `question` tool");
    expect(brainstorming).toContain("Multiple batches are allowed when earlier answers reveal new ambiguity");
    expect(brainstorming).toContain("Do not write separate design docs or specs");
    expect(brainstorming).toContain("Capture resolved decisions inside `.vela/plan.md`");
    expect(brainstorming).not.toContain("one question at a time");
    expect(brainstorming).not.toContain("User reviews design summary");
    expect(brainstorming).not.toContain("docs/superpowers/specs");
  });

  it("vendors a compact writing-plans skill with the Vela plan contract", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const writingPlans = files.find((file) => file.path === "skills/superpowers/writing-plans/SKILL.md")!.content;

    expect(writingPlans).toContain("# Writing Plans");
    expect(writingPlans).toContain("Write one actionable Vela plan at `.vela/plan.md`");
    expect(writingPlans).toContain("Write in Chinese");
    expect(writingPlans).toContain("confirmed decisions, low-risk assumptions");
    expect(writingPlans).toContain("exact files, ordered checkbox steps, verification commands with expected results");
    expect(writingPlans).toContain("include RED/GREEN test-first steps for each changed behavior surface");
    expect(writingPlans).toContain("static inspection, grep, or source reading as the only verification");
    expect(writingPlans).toContain("Self-review the plan before the marker");
    expect(writingPlans).toContain("Do not use placeholders");
    expect(writingPlans).toContain("Append `<!-- vela:plan-ready -->` only when the plan is actionable");
    expect(writingPlans).not.toContain("REQUIRED SUB-SKILL");
    expect(writingPlans).not.toContain("subagent-driven-development");
    expect(writingPlans).not.toContain("docs/superpowers/plans");
  });

  it("vendors a compact executing-plans skill for the agent-managed execution phase", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const executingPlans = files.find((file) => file.path === "skills/superpowers/executing-plans/SKILL.md")!.content;

    expect(executingPlans).toContain("# Executing Plans");
    expect(executingPlans).toContain("Execute `.vela/plan.md` in the current Vela worktree and same OpenCode session");
    expect(executingPlans).toContain("load and follow `superpowers/test-driven-development` before editing production behavior code");
    expect(executingPlans).toContain("If the approved plan lacks required RED/GREEN coverage");
    expect(executingPlans).toContain("use `superpowers/systematic-debugging` before trying random fixes");
    expect(executingPlans).toContain("Before any completion claim, commit, or PR handoff, use `superpowers/verification-before-completion`");
    expect(executingPlans).toContain("choose the local commit strategy yourself, create the local commit, then write `.vela/pr.md`");
    expect(executingPlans).toContain("Default to one coherent commit unless the approved plan or repository convention clearly requires splitting");
    expect(executingPlans).toContain("create a GitHub PR. `.vela/pr.md` is still required");
    expect(executingPlans).toContain("If blocked, use OpenCode-native `question`");
    expect(executingPlans).not.toContain("test design is non-trivial");
    expect(executingPlans).not.toContain("subagent-driven-development");
    expect(executingPlans).not.toContain("finishing-a-development-branch");
  });

  it("vendors a Vela TDD skill based on upstream Superpowers hard gates", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const tdd = files.find((file) => file.path === "skills/superpowers/test-driven-development/SKILL.md")!.content;

    expect(tdd).toContain("Write the test first, watch it fail for the expected reason");
    expect(tdd).toContain("NO PRODUCTION BEHAVIOR CODE WITHOUT A FAILING TEST FIRST");
    expect(tdd).toContain("new features, bug fixes, refactoring, and behavior changes");
    expect(tdd).toContain("backend and frontend behavior changes need coverage for their own surface");
    expect(tdd).toContain("Do not replace behavior tests with static grep");
  });

  it("requires real surface QA before completion handoff", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const verification = files.find((file) => file.path === "skills/superpowers/verification-before-completion/SKILL.md")!.content;

    expect(verification).toContain("Tests are required evidence when behavior changed, but tests alone do not prove");
    expect(verification).toContain("Run a Manual QA Gate through the matching surface");
    expect(verification).toContain("browser for browser UI, HTTP call for APIs");
    expect(verification).toContain("Static inspection, grep, source reading, or comments are not behavior verification");
    expect(verification).toContain("report not verified and explain the blocker");
  });

  it("discloses commit and PR title type rules only at completion time", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const verification = files.find((file) => file.path === "skills/superpowers/verification-before-completion/SKILL.md")!.content;

    expect(verification).toContain("`<type>: 中文标题`");
    expect(verification).toContain("`feat`, `fix`, `to`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`, `revert`, `merge`, or `sync`");
    expect(verification).toContain("Use `to` only for an intermediate diff");
    expect(verification).toContain("use `fix` for the final commit");
    expect(verification).toContain("public PR title/body");
  });

  it("requires build-plan runs to report honest verification status", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const builder = files.find((file) => file.path === "agents/vela-build.md")!.content;
    const command = files.find((file) => file.path === "commands/build-plan.md")!.content;

    expect(builder).toContain("Do not mark the task complete if verification did not run");
    expect(builder).toContain("COMMIT AND PR HANDOFF CONTRACT");
    expect(builder).toContain("Do not ask the user whether to commit, split commits, write `.vela/pr.md`, continue execution, or enter PR-ready state");
    expect(builder).toContain("`.vela/pr.md` is PR handoff, not GitHub PR creation");
    expect(builder).toContain("If implementation or planned verification requires dependency/lockfile changes");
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

  it("marks the current Pilot session as delivery before native build-plan command execution", async () => {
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

  it("keeps delivery tool guards open after plugin reload by reading the Vela snapshot", async () => {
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
    expect(plugin).toContain("Vela delivery session ended without verification");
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

      // Mark the same Pilot session as delivery.
      await hooks["command.execute.before"]({ command: VELA_PLAN_TO_BUILD_COMMAND, sessionID, arguments: "" }, { parts: [] });

      // Simulate file edits
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });

      // End session without verification -> should throw error and write flag file
      await expect(
        hooks["event"]({ event: { type: "complete" } })
      ).rejects.toThrow("Vela delivery session ended without verification");

      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(existsSync(flagPath)).toBe(true);
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires delivery sessions to create a local commit before completion", async () => {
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

  it("requires delivery sessions to write the PR handoff after committing", async () => {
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

  it("blocks delivery questions that turn commit and PR handoff into user choices", async () => {
    const taskId = "task-for-delivery-question-check";
    const sessionID = "ses_build_delivery_question_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-delivery-question-check-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-delivery-question-check.mjs");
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

      await expect(
        hooks["tool.execute.before"](
          { tool: "question", sessionID, callID: "call_delivery_question" },
          {
            args: {
              questions: [
                {
                  header: "交付",
                  question: "代码与测试都已完成、验证通过，下一步如何处理交付?",
                  options: [
                    { label: "提交并写 PRhandoff", description: "git add + 一个 feat commit，并写 .vela/pr.md" },
                    { label: "只提交不写 PRhandoff", description: "git add + 一个 feat commit，不写 .vela/pr.md。" },
                    { label: "保留不交付", description: "保持现状，不 commit 也不写 .vela/pr.md。" }
                  ]
                }
              ]
            }
          }
        )
      ).rejects.toThrow("Vela delivery must not ask the user whether to commit or write .vela/pr.md");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires delivery sessions to run all verification commands listed in the ready plan", async () => {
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

  it("requires delivery sessions to update the Vela plan checklist before completion", async () => {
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

  it("does not block plan writes with semantic confirmed-decision checks", async () => {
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
        {
          args: {
            filePath: ".vela/plan.md",
            text: [
              "# Plan",
              "",
              "## 已确认决策",
              "",
              "- 只改文章详情页，不改列表页。",
              "",
              "<!-- vela:plan-ready -->",
              ""
            ].join("\n")
          }
        }
      )
    ).resolves.toBeUndefined();
  });
});
