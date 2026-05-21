import { describe, expect, it } from "vitest";
import {
  buildArticleWordCountDsl,
  buildChangeArtifactFromDiff,
  buildConduitContextManifest,
  buildDeliveryPlan,
  buildRequirementArtifact
} from "../src/index.js";

describe("P0 artifact builders", () => {
  it("builds the Article word-count and reading-time requirement and DSL artifacts", () => {
    const requirement = buildRequirementArtifact({
      rawRequirement: "文章详情页展示字数统计和预计阅读时间",
      clarificationAnswers: [
        { slot: "placement", value: "正文下方" },
        { slot: "reading_speed", value: "每分钟 200 字" }
      ]
    });
    const dsl = buildArticleWordCountDsl();

    expect(requirement.summary).toContain("字数统计");
    expect(requirement.acceptanceCriteria).toContain("正文下方展示字数");
    expect(dsl.fields.map((field) => field.name)).toEqual(["wordCount", "readingMinutes"]);
    expect(dsl.verify.commands).toEqual(["npm run test", "npm run build -w frontend"]);
  });

  it("builds a Conduit context manifest for the Article detail surface", () => {
    const manifest = buildConduitContextManifest({
      baseSha: "base-sha",
      fileShas: {
        "frontend/src/routes/Article/Article.jsx": "article-sha",
        "frontend/src/components/ArticleMeta/ArticleMeta.jsx": "meta-sha"
      }
    });

    expect(manifest.repo).toBe("conduit");
    expect(manifest.files[0]).toMatchObject({
      path: "frontend/src/routes/Article/Article.jsx",
      role: "article_detail",
      selectedBy: "skill:frontend-display-derived-field"
    });
    expect(manifest.rejectedCandidates).toContainEqual({
      path: "backend/controllers/articles.js",
      reason: "DSL constraints backendChange=false"
    });
  });

  it("builds a delivery plan constrained to frontend derived fields", () => {
    const dsl = buildArticleWordCountDsl();
    const plan = buildDeliveryPlan({ goal: "展示字数统计和阅读时间", dsl });

    expect(plan.files).toEqual(["frontend/src/routes/Article/Article.jsx"]);
    expect(plan.steps).toContain("Compute word count and estimated reading minutes from Article.body in the Article detail view");
    expect(plan.verifyCommands).toEqual(["npm run test", "npm run build -w frontend"]);
  });

  it("builds a change artifact from git diff output", () => {
    const change = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: " frontend/src/routes/Article/Article.jsx | 8 ++++++++\n 1 file changed, 8 insertions(+)",
      fullDiff: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n"
    });

    expect(change.filesChanged).toEqual([{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }]);
    expect(change.auditStatus).toBe("passed");
    expect(change.forbiddenFilesTouched).toEqual([]);
  });
});
