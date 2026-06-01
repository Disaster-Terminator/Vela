import { describe, expect, it } from "vitest";
import type { ContextManifest, DeliveryPlan, RequirementBoundaryClaim, RequirementDsl } from "@vela/core";
import { validateVelaPlanQuality } from "../src/index.js";

describe("requirement-aware plan quality", () => {
  it("rejects a plan that ignores a user-stated backend freshness guarantee", () => {
    const result = validateVelaPlanQuality({
      plan: plan({
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["在文章详情页展示 updatedAt", "新增或更新行为测试覆盖展示"]
      }),
      dsl: articleDsl,
      contextManifest: contextManifestFor(["frontend/src/routes/Article/Article.jsx"]),
      requirementClaims: [
        claim("backend_api", "后端保证 update 会刷新 updatedAt 字段"),
        claim("data_freshness", "updatedAt 必须来自真实更新后的数据")
      ]
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("missing_requirement_boundary_evidence");
  });

  it("passes when the plan includes backend evidence and behavior-test coverage for the claim", () => {
    const result = validateVelaPlanQuality({
      plan: plan({
        files: ["frontend/src/routes/Article/Article.jsx", "backend/controllers/articles.js", "backend/tests/articles.test.js"],
        steps: ["检查后端 update 路径确认 updatedAt 刷新", "添加后端行为测试", "在文章详情页展示 updatedAt"]
      }),
      dsl: articleDsl,
      contextManifest: contextManifestFor([
        "frontend/src/routes/Article/Article.jsx",
        "backend/controllers/articles.js",
        "backend/tests/articles.test.js"
      ]),
      requirementClaims: [
        claim("backend_api", "后端保证 update 会刷新 updatedAt 字段"),
        claim("data_freshness", "updatedAt 必须来自真实更新后的数据"),
        claim("test_required", "补充测试")
      ]
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });
});

const articleDsl: RequirementDsl = {
  schemaVersion: "vela.dsl.v1",
  intent: "frontend.display_existing_api_field",
  entity: "Article",
  layers: ["frontend"],
  surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
  fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
  constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
  acceptanceCriteria: ["文章详情页展示最后编辑时间"],
  verify: { commands: [{ command: "npm run test", required: true }] }
};

function plan(input: Pick<DeliveryPlan, "files" | "steps">): DeliveryPlan {
  return {
    schemaVersion: "vela.plan.v1",
    goal: "展示最后编辑时间",
    files: input.files,
    steps: input.steps,
    outOfScope: [],
    verifyCommands: [{ command: "npm run test", required: true }],
    risks: []
  };
}

function claim(kind: RequirementBoundaryClaim["kind"], text: string): RequirementBoundaryClaim {
  return {
    id: `${kind}:1`,
    kind,
    text,
    source: "user",
    strength: "must"
  };
}

function contextManifestFor(files: string[]): ContextManifest {
  return {
    schemaVersion: "vela.context.v1",
    repo: "conduit",
    baseSha: "base",
    files: files.map((path) => ({
      path,
      role: "target",
      reason: "test context evidence",
      sha: "sha",
      selectedBy: "requirement-claim",
      confidence: 0.9
    })),
    rejectedCandidates: [],
    missingEvidence: [],
    unknowns: []
  };
}
