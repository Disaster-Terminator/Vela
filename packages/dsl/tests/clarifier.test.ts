import { describe, expect, it } from "vitest";
import { buildClarificationAnswers, generateClarificationQuestions, validateRequirementDsl } from "../src/index.js";
import { getP0Skills } from "../../skills/src/index.js";

describe("DSL validator and slot-driven clarifier", () => {
  it("validates DSL through the shared core schema", () => {
    const result = validateRequirementDsl({
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.add_tab",
      entity: "User",
      layers: ["frontend"],
      surfaces: [{ kind: "profile_page", route: "/profile/:username", componentHint: "Profile" }],
      fields: [{ name: "aboutMe", source: "User.bio" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["Profile 页面出现 About Me Tab"],
      verify: { commands: ["npm run test"] }
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("reports validation errors without throwing", () => {
    const result = validateRequirementDsl({
      schemaVersion: "vela.dsl.v1",
      intent: "",
      entity: "Article",
      layers: [],
      surfaces: [],
      fields: [],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: [],
      verify: { commands: [] }
    });

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("derives clarification questions from missing required slots", () => {
    const skill = getP0Skills().find((candidate) => candidate.id === "frontend-display-derived-field");
    if (!skill) {
      throw new Error("missing skill fixture");
    }

    const questions = generateClarificationQuestions(skill, {
      placement: "正文下方"
    });

    expect(questions.map((question) => question.slot)).toEqual(["emptyBodyBehavior"]);
    expect(questions[0]?.question).toContain("正文为空");
    expect(questions[0]?.options).toEqual([
      { label: "显示 0 字，预计 0 分钟", description: "推荐：字段稳定，空状态也有明确反馈。", recommended: true },
      { label: "隐藏派生信息", description: "减少空正文页面上的信息噪音。", recommended: false },
      { label: "显示暂无正文", description: "强调内容缺失，而不是展示数值。", recommended: false }
    ]);
    expect(questions[0]?.custom).toBe(true);
  });

  it("does not ask for slots already answered", () => {
    const skill = getP0Skills().find((candidate) => candidate.id === "frontend-display-derived-field");
    if (!skill) {
      throw new Error("missing skill fixture");
    }

    const questions = generateClarificationQuestions(skill, {
      placement: "正文下方",
      emptyBodyBehavior: "显示 0 字，预计 0 分钟"
    });

    expect(questions).toEqual([]);
  });

  it("fills optional slot defaults without blocking clarification", () => {
    const skill = getP0Skills().find((candidate) => candidate.id === "frontend-display-derived-field");
    if (!skill) {
      throw new Error("missing skill fixture");
    }

    const answers = buildClarificationAnswers(skill, {
      placement: "正文下方",
      emptyBodyBehavior: "显示 0 字"
    });

    expect(answers).toEqual({
      placement: "正文下方",
      readingSpeedWpm: 200,
      emptyBodyBehavior: "显示 0 字"
    });
  });
});
