import { describe, expect, it } from "vitest";
import { evaluatePlanToBuildGate, VELA_PLAN_READY_MARKER } from "../src/index.js";

describe("plan-to-build gate", () => {
  it("rejects missing current task", () => {
    expect(evaluatePlanToBuildGate({ command: "build-plan" })).toEqual({ ok: false, reason: "missing_task_id" });
  });

  it("rejects a plan outside the current task", () => {
    expect(
      evaluatePlanToBuildGate({
        command: "build-plan",
        taskId: "task-1",
        planPath: ".vela/tasks/task-2/plan.md",
        planText: VELA_PLAN_READY_MARKER
      })
    ).toEqual({ ok: false, reason: "wrong_plan_path" });
  });

  it("accepts a ready current-task plan", () => {
    expect(
      evaluatePlanToBuildGate({
        command: "build-plan",
        taskId: "task-1",
        planPath: ".vela/tasks/task-1/plan.md",
        planText: `# Plan\n\n${VELA_PLAN_READY_MARKER}`
      })
    ).toEqual({ ok: true });
  });
});
