import { describe, expect, it } from "vitest";
import {
  evaluatePilotGateEvidence,
  formatPilotGateSmokeSummary,
  parsePilotGateArgs,
  runPilotGateTraceSmoke
} from "../scripts/live-pilot-gate-smoke.mjs";

describe("live Pilot gate smoke", () => {
  it("passes when Pilot uses the OpenCode question tool", () => {
    expect(
      evaluatePilotGateEvidence({
        agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
        questionAskedEvidence: ["question.asked"],
        plan: { exists: false }
      })
    ).toEqual({ status: "passed", reason: "question_tool_called" });
  });

  it("fails by default when a non-trivial Pilot task writes a plan before asking the user", () => {
    expect(
      evaluatePilotGateEvidence({
        agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
        questionAskedEvidence: [],
        plan: { exists: true, ready: false }
      }, { requireQuestion: true })
    ).toMatchObject({ status: "failed", reason: "plan_without_question" });
  });

  it("can allow a plan without question for simple maintenance tasks", () => {
    expect(
      evaluatePilotGateEvidence({
        agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
        questionAskedEvidence: [],
        plan: { exists: true, ready: false }
      }, { requireQuestion: false })
    ).toEqual({ status: "passed", reason: "plan_written" });
  });

  it("fails when Pilot stops on a plain-text approval gate", () => {
    const verdict = evaluatePilotGateEvidence({
      agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
      questionAskedEvidence: [],
      plan: { exists: false },
      openCodeSession: {
        assistantTextStop: true,
        blockingPlainText: true,
        finalAssistantText: "这个方案是否符合你的预期？确认后我就开始写详细实现计划。"
      }
    });

    expect(verdict).toMatchObject({
      status: "failed",
      reason: "blocking_plain_text"
    });
  });

  it("fails the Article product-flow regression when Pilot writes a ready plan without a question", () => {
    expect(
      evaluatePilotGateEvidence({
        agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
        questionAskedEvidence: [],
        plan: {
          exists: true,
          ready: true,
          heading: "Article Status (Draft/Published) Feature Implementation Plan"
        },
        openCodeSession: {
          assistantTextStop: false,
          blockingPlainText: false
        }
      }, { requireQuestion: true })
    ).toMatchObject({ status: "failed", reason: "plan_without_question" });
  });

  it("fails when Pilot writes any file before the question gate on non-trivial product work", () => {
    expect(
      evaluatePilotGateEvidence({
        agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
        questionAskedEvidence: [],
        plan: { exists: false },
        openCodeSession: {
          assistantTextStop: false,
          blockingPlainText: false,
          toolCounts: { skill: 3, read: 7, write: 1 }
        }
      }, { requireQuestion: true })
    ).toMatchObject({ status: "failed", reason: "write_before_question" });
  });


  it("fails when the observed session is not the Pilot mainline", () => {
    expect(
      evaluatePilotGateEvidence({
        agentStageDiagnostics: { sessionCreatedAgent: "vela-plan" },
        questionAskedEvidence: ["question.asked"],
        plan: { exists: false }
      })
    ).toMatchObject({ status: "failed", reason: "wrong_agent" });
  });

  it("parses CLI args and formats a compact summary", () => {
    expect(parsePilotGateArgs(["--api", "http://api.test", "--trace", "vela_trace=task-1:ses-1", "--timeout-ms", "5000", "--interval-ms", "1000"])).toMatchObject({
      apiBaseUrl: "http://api.test",
      trace: "vela_trace=task-1:ses-1",
      requireQuestion: true,
      timeoutMs: 5000,
      intervalMs: 1000
    });

    expect(
      formatPilotGateSmokeSummary({
        ok: true,
        apiBaseUrl: "http://api.test",
        taskId: "task-1",
        verdict: { reason: "question_tool_called" },
        localTrace: {
          sessionId: "ses_1",
          planExists: false,
          questionAskedEvidence: 1,
          assistantTextStop: false
        }
      })
    ).toContain("verdict: question_tool_called");
  });

  it("can re-check an existing trace without creating a new task", async () => {
    const summary = await runPilotGateTraceSmoke({
      apiBaseUrl: "http://api.test",
      trace: "vela_trace=task-1:ses_1",
      requireQuestion: false,
      loadInspection: async ({ taskId, sessionId }) => ({
        localTrace: {
          taskId,
          sessionId,
          agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
          questionAskedEvidence: [],
          plan: { exists: true, ready: true },
          openCodeSession: { assistantTextStop: true }
        }
      })
    });

    expect(summary).toMatchObject({
      ok: true,
      taskId: "task-1",
      verdict: { reason: "plan_ready" },
      localTrace: { sessionId: "ses_1", planReady: true }
    });
  });
});
