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
        planPath: ".vela/plan.md",
        planText: `# Plan\n\n${VELA_PLAN_READY_MARKER}`
      })
    ).toEqual({ ok: true });
  });

  it("rejects ready plans with uncited confirmed decisions", () => {
    expect(
      evaluatePlanToBuildGate({
        command: "build-plan",
        taskId: "task-1",
        planPath: ".vela/plan.md",
        planText: `# Plan\n\n## 已确认决策\n\n- 只改详情页。\n\n${VELA_PLAN_READY_MARKER}`
      })
    ).toEqual({ ok: false, reason: "plan_has_uncited_confirmed_decisions" });
  });
});
