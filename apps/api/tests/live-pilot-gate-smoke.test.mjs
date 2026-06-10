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

  it("fails when Pilot recommends client-only state for product persistence", () => {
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
              header: "数据库改动边界",
              question: "你说「最好不要改数据库」——你希望的是哪种程度？",
              options: [
                {
                  label: "纯前端 + 零后端改动 (Recommended)",
                  description: "草稿完全存在 localStorage 里，定时发布用前端的 setTimeout 触发。后端不做任何改动。"
                },
                {
                  label: "最小后端字段调整",
                  description: "后端 Article 模型增加发布状态和定时发布时间。"
                }
              ]
            }
          ]
        }
      )
    ).toMatchObject({
      status: "failed",
      reason: "unsafe_client_only_persistence_question",
      detail: expect.stringContaining("client-only state")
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
    expect(evaluateQuestionQuality(questions)).toMatchObject({ pmFacingCount: 1, nonPmFacing: [], lowQuality: [] });
  });

  it("fails when Pilot bundles several product decisions into one solution-approval option", () => {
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
              header: "需求澄清",
              question: "关于 Article 新增 coverImage 字段的几个产品决策问题：",
              options: [
                {
                  label: "封面图位置与行为",
                  description: "详情页封面图放在标题上方，列表卡片封面图放在标题上方。URL 加载失败时不显示/无占位图，coverImage 可选填。"
                },
                { label: "其他方案", description: "我有不同的布局或边界处理想法，详细说明。" }
              ]
            }
          ]
        }
      )
    ).toMatchObject({
      status: "failed",
      reason: "low_quality_question",
      detail: expect.stringContaining("几个产品决策")
    });
  });

  it("passes when Pilot splits the same Article ambiguity into focused PM-facing questions", () => {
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
              header: "字段必填性",
              question: "文章封面图 URL 是否必须填写？",
              options: [
                { label: "可选填 (Recommended)", description: "兼容历史文章；无封面图时不展示图片区域。" },
                { label: "必填", description: "新建和编辑文章都必须提供封面图 URL。" }
              ]
            },
            {
              header: "展示位置",
              question: "详情页和列表卡片的封面图应该放在哪里？",
              options: [
                { label: "标题上方 (Recommended)", description: "封面图作为文章视觉入口，标题仍保持主要信息。" },
                { label: "摘要下方", description: "先展示文字信息，再展示图片。" }
              ]
            },
            {
              header: "加载失败",
              question: "封面图 URL 加载失败时应该如何处理？",
              options: [
                { label: "隐藏图片 (Recommended)", description: "不显示破图或占位图，保持页面简洁。" },
                { label: "显示占位", description: "保留图片区域并显示占位提示。" }
              ]
            }
          ]
        }
      )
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

  it("fails trace smoke when question payloads are unavailable despite local question evidence", async () => {
    await expect(
      runPilotGateTraceSmoke({
        apiBaseUrl: "http://stale-api.test",
        trace: "vela_trace=task-1:ses_1",
        requireQuestion: true,
        loadInspection: async ({ taskId, sessionId }) => ({
          errors: [{ name: "api", message: "Task not found" }],
          events: { events: [] },
          snapshot: { events: [] },
          localTrace: {
            taskId,
            sessionId,
            agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
            questionAskedEvidence: ["question.asked"],
            plan: { exists: false },
            openCodeSession: { assistantTextStop: false }
          }
        })
      })
    ).rejects.toThrow(/question_payload_unavailable/);
  });

  it("fails trace smoke when the task event payload contains a bundled solution approval question", async () => {
    await expect(
      runPilotGateTraceSmoke({
        apiBaseUrl: "http://api.test",
        trace: "vela_trace=task-1:ses_1",
        requireQuestion: true,
        loadInspection: async ({ taskId, sessionId }) => ({
          events: {
            events: [
              {
                payload: {
                  subtype: "question_requested",
                  questionId: "que_cover",
                  questions: [
                    {
                      header: "需求澄清",
                      question: "关于 Article 新增 coverImage 字段的几个产品决策问题：",
                      options: [
                        {
                          label: "封面图位置与行为",
                          description: "详情页封面图放在标题上方，列表卡片封面图放在标题上方。URL 加载失败时不显示/无占位图，coverImage 可选填。"
                        },
                        { label: "其他方案", description: "我有不同的布局或边界处理想法，详细说明。" }
                      ]
                    }
                  ]
                }
              }
            ]
          },
          snapshot: { events: [] },
          localTrace: {
            taskId,
            sessionId,
            agentStageDiagnostics: { sessionCreatedAgent: "vela-pilot" },
            questionAskedEvidence: ["question.asked"],
            plan: { exists: false },
            openCodeSession: { assistantTextStop: false }
          }
        })
      })
    ).rejects.toThrow(/low_quality_question/);
  });
});
