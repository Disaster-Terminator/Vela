import { describe, expect, it } from "vitest";
import {
  createInitialTaskState,
  executeTaskCommand,
  IllegalTaskCommandError,
  recordArtifact,
  transitionTaskStage
} from "../src/index.js";

describe("Vela stage reducer", () => {
  it("allows the frozen happy-path stage sequence", () => {
    const stages = [
      "clarifying",
      "requirement_ready",
      "dsl_ready",
      "skill_matched",
      "context_ready",
      "plan_ready",
      "waiting_user",
      "executing",
      "diff_ready",
      "auditing",
      "audit_passed",
      "verifying",
      "verified",
      "pr_ready",
      "pr_created"
    ] as const;

    const finalState = stages.reduce(
      (state, stage) => transitionTaskStage(state, stage),
      createInitialTaskState("task-1")
    );

    expect(finalState.stage).toBe("pr_created");
  });

  it("rejects illegal jumps that bypass artifact gates", () => {
    expect(() => transitionTaskStage(createInitialTaskState("task-1"), "executing")).toThrow(
      /Illegal stage transition/
    );
  });

  it("supports waiting for permission during execution and resuming execution", () => {
    const executing = transitionTaskStage(
      transitionTaskStage(createInitialTaskState("task-1"), "clarifying"),
      "requirement_ready"
    );
    const forcedExecuting = { ...executing, stage: "executing" as const };

    expect(transitionTaskStage(forcedExecuting, "waiting_permission").stage).toBe("waiting_permission");
    expect(transitionTaskStage({ ...forcedExecuting, stage: "waiting_permission" }, "executing").stage).toBe(
      "executing"
    );
  });

  it("allows retry from failed but keeps cancelled terminal", () => {
    const failed = { ...createInitialTaskState("task-1"), stage: "failed" as const };
    expect(transitionTaskStage(failed, "executing").stage).toBe("executing");

    const cancelled = { ...createInitialTaskState("task-1"), stage: "cancelled" as const };
    expect(() => transitionTaskStage(cancelled, "executing")).toThrow(/Illegal stage transition/);
  });

  it("marks downstream artifacts stale when requirement changes", () => {
    const state = createInitialTaskState("task-1");
    const withArtifacts = [
      "requirement",
      "dsl",
      "skill_match",
      "context_manifest",
      "delivery_plan",
      "opencode_execution",
      "change_artifact",
      "verify_report",
      "pr_artifact"
    ].reduce(
      (current, kind) =>
        recordArtifact(current, {
          id: `artifact-${kind}`,
          kind,
          version: 1,
          status: "current"
        }),
      state
    );

    const updated = recordArtifact(withArtifacts, {
      id: "artifact-requirement-v2",
      kind: "requirement",
      version: 2,
      status: "current"
    });

    expect(updated.artifacts.requirement?.status).toBe("current");
    expect(updated.artifacts.dsl?.status).toBe("stale");
    expect(updated.artifacts.pr_artifact?.status).toBe("stale");
  });

  it("applies user and runtime commands through the reducer", () => {
    expect(executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "waiting_user" }, { type: "accept_plan" }).stage).toBe(
      "executing"
    );
    expect(
      executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "executing" }, { type: "abort_execution" }).stage
    ).toBe("cancelled");
    expect(
      executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "failed" }, { type: "retry_from_failed" }).stage
    ).toBe("executing");
    expect(
      executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "waiting_permission" }, { type: "resolve_permission" }).stage
    ).toBe("executing");
    expect(executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "pr_ready" }, { type: "create_pr" }).stage).toBe(
      "pr_created"
    );
  });

  it("rejects commands that do not match the current stage", () => {
    const rejected = [
      [{ ...createInitialTaskState("task-1"), stage: "clarifying" as const }, { type: "accept_plan" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "executing" as const }, { type: "accept_plan" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "cancelled" as const }, { type: "accept_plan" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "waiting_user" as const }, { type: "abort_execution" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "pr_created" as const }, { type: "abort_execution" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "clarifying" as const }, { type: "retry_from_failed" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "pr_created" as const }, { type: "retry_from_failed" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "clarifying" as const }, { type: "resolve_permission" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "verified" as const }, { type: "create_pr" as const }]
    ] as const;

    for (const [state, command] of rejected) {
      expect(() => executeTaskCommand(state, command)).toThrow(IllegalTaskCommandError);
      expect(() => executeTaskCommand(state, command)).toThrow(/Illegal task command/);
    }
  });
});
