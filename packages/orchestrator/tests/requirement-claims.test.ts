import { describe, expect, it } from "vitest";
import type { RequirementArtifact } from "@vela/core";
import { buildRequirementBoundaryClaims } from "../src/index.js";

describe("requirement boundary claims", () => {
  it("extracts user-stated backend freshness and test obligations from the requirement", () => {
    const claims = buildRequirementBoundaryClaims(
      requirement("利用 updatedAt 在文章详情页展示最后编辑于 X 小时前，同时后端保证 update 会刷新该字段，并补充测试。")
    );

    expect(claims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "frontend_display",
          source: "user",
          strength: "must"
        }),
        expect.objectContaining({
          kind: "backend_api",
          source: "user",
          strength: "must"
        }),
        expect.objectContaining({
          kind: "data_freshness",
          source: "user",
          strength: "must"
        }),
        expect.objectContaining({
          kind: "test_required",
          source: "user",
          strength: "must"
        })
      ])
    );
  });

  it("keeps purely frontend display requests out of backend evidence claims", () => {
    const claims = buildRequirementBoundaryClaims(requirement("文章详情页展示最后编辑于 X 小时前，使用 updatedAt 字段"));

    expect(claims.map((claim) => claim.kind)).toContain("frontend_display");
    expect(claims.map((claim) => claim.kind)).not.toContain("backend_api");
    expect(claims.map((claim) => claim.kind)).not.toContain("data_freshness");
  });
});

function requirement(rawRequirement: string): RequirementArtifact {
  return {
    schemaVersion: "vela.requirement.v1",
    rawRequirement,
    clarificationQuestions: [],
    clarificationAnswers: [],
    summary: rawRequirement,
    inScope: [rawRequirement],
    outOfScope: [],
    acceptanceCriteria: [rawRequirement]
  };
}
