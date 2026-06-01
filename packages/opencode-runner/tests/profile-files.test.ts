import { describe, expect, it } from "vitest";
import { buildVelaOpenCodeProfileFiles, VELA_BUILDER_AGENT, VELA_PLANNER_AGENT, VELA_PLAN_TO_BUILD_COMMAND } from "../src/index.js";

describe("Vela OpenCode profile files", () => {
  it("defines planner, builder, command, and plugin files", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);

    expect(config.agent[VELA_PLANNER_AGENT].mode).toBe("primary");
    expect(config.agent[VELA_BUILDER_AGENT].mode).toBe("primary");
    expect(config.command[VELA_PLAN_TO_BUILD_COMMAND].agent).toBe(VELA_BUILDER_AGENT);
    expect(config.plugin).toEqual(["./plugins/vela-workflow.mjs"]);
    expect(files.map((file) => file.path)).toContain("agents/vela-plan.md");
    expect(files.map((file) => file.path)).toContain("commands/build-plan.md");
  });
});
