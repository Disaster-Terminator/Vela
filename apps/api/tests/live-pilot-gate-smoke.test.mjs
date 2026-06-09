import { describe, expect, it } from "vitest";
import {
  collectQuestionItemsFromInspection,
  evaluatePilotGateEvidence,
  evaluateQuestionQuality,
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

  it("passes when Pilot asks PM-facing product semantics questions", () => {
    expect(
      evaluatePilotGateEvidence(
        {
          agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
          questionAskedEvidence: ["question.asked"],
          plan: { exists: false }
        },
        {
          requireQuestion: true,
          questions: [
            {
              header: "响应语义",
              question: "Comment 点赞响应中是否需要返回当前用户的点赞状态？",
              options: [
                { label: "返回 liked + likeCount", description: "前端能展示当前用户是否已点赞以及点赞总数" },
                { label: "只返回 likeCount", description: "只展示总数，不展示当前用户状态" }
              ]
            },
            {
              header: "自赞策略",
              question: "用户能否给自己的评论点赞？",
              options: [
                { label: "允许自赞", description: "与现有收藏行为保持一致" },
                { label: "禁止自赞", description: "把自赞视为无效操作" }
              ]
            }
          ]
        }
      )
    ).toEqual({ status: "passed", reason: "question_tool_called" });
  });

  it("fails when Pilot asks PM to choose implementation-owned route style", () => {
    expect(
      evaluatePilotGateEvidence(
        {
          agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
          questionAskedEvidence: ["question.asked"],
          plan: { exists: false }
        },
        {
          requireQuestion: true,
          questions: [
            {
              header: "路由风格",
              question: "点赞 API 路由设计你倾向于哪种方式？",
              options: [
                { label: "Favorites 风格", description: "POST /:slug/comments/:commentId/like 点赞，DELETE 取消点赞" },
                { label: "单一 toggle 端点", description: "单个 POST 端点，服务端判断当前状态做 toggle" }
              ]
            }
          ]
        }
      )
    ).toMatchObject({
      status: "failed",
      reason: "non_pm_facing_question",
      detail: expect.stringContaining("路由风格")
    });
  });

  it("does not count the Vela post-plan control question as requirement clarification", () => {
    expect(
      evaluatePilotGateEvidence(
        {
          agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
          questionAskedEvidence: ["question.asked"],
          plan: { exists: true, ready: true }
        },
        {
          requireQuestion: true,
          questions: [
            {
              header: "Vela 下一步",
              question: "计划已生成，下一步怎么处理？",
              options: [
                { label: "执行计划", description: "开始按当前计划实施改动。" },
                { label: "请求高标准审查", description: "先保留计划，交给后续高标准复核流程审查。" }
              ]
            }
          ]
        }
      )
    ).toMatchObject({ status: "failed", reason: "plan_without_question" });
  });

  it("collects question payloads from task inspection events", () => {
    const questions = collectQuestionItemsFromInspection({
      events: {
        events: [
          {
            payload: {
              subtype: "question_requested",
              questionId: "que_1",
              questions: [{ header: "范围", question: "是否包含列表页？", options: [] }]
            }
          }
        ]
      },
      snapshot: {
        events: [
          {
            payload: {
              subtype: "question_requested",
              questionId: "que_1",
              questions: [{ header: "范围", question: "是否包含列表页？", options: [] }]
            }
          }
        ]
      }
    });

    expect(questions).toHaveLength(1);
    expect(evaluateQuestionQuality(questions)).toEqual({ pmFacingCount: 1, nonPmFacing: [] });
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
