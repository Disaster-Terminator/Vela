import { describe, expect, it } from "vitest";
import {
  getP0Skills,
  loadSkillPackage,
  loadSkillPackages,
  matchSkill,
  SkillDefinitionSchema
} from "../src/index.js";

describe("P0 skill registry and matcher", () => {
  it("loads the frozen P0 skills as valid declarative definitions", () => {
    const skills = getP0Skills();

    expect(skills.map((skill) => skill.id)).toEqual([
      "frontend-display-derived-field",
      "frontend-display-existing-api-field",
      "frontend-highlight-list-items",
      "frontend-add-tab",
      "article-persisted-field",
      "backend-comment-reactions"
    ]);

    for (const skill of skills) {
      expect(SkillDefinitionSchema.safeParse(skill).success).toBe(true);
      expect(skill.runtimeInstructions).toContain("# ");
      expect(skill.contextStrategy.evidenceRequired).toBe(true);
      expect(skill.verify.commands).toContainEqual({ command: "npm run build -w frontend", required: true });
    }
  });

  it("loads skills from contract.json plus SKILL.md packages", () => {
    const packages = loadSkillPackages();

    expect(packages.map((skill) => skill.id)).toEqual([
      "frontend-display-derived-field",
      "frontend-display-existing-api-field",
      "frontend-highlight-list-items",
      "frontend-add-tab",
      "article-persisted-field",
      "backend-comment-reactions"
    ]);
    expect(packages[0]?.runtimeInstructions).toContain("Display derived frontend metadata");
  });

  it("loads a single skill package by directory URL", () => {
    const skill = loadSkillPackage(new URL("../registry/frontend-add-tab/", import.meta.url));

    expect(skill.id).toBe("frontend-add-tab");
    expect(skill.runtimeInstructions).toContain("frontend-only tab");
  });

  it("matches the Article word-count DSL to the derived-field skill", () => {
    const match = matchSkill({
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_derived_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
      fields: [{ name: "wordCount", source: "derived:Article.body" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["正文下方展示字数"],
      verify: { commands: ["npm run test"] }
    });

    expect(match.skill.id).toBe("frontend-display-derived-field");
    expect(match.score).toBeGreaterThan(0);
    expect(match.reasons).toContain("intent:frontend.display_derived_field");
  });

  it("matches Popular Tags highlighting to the list-highlighting skill", () => {
    const match = matchSkill({
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.highlight_list_items",
      entity: "Tag",
      layers: ["frontend"],
      surfaces: [{ kind: "popular_tags", componentHint: "PopularTags" }],
      fields: [{ name: "highlightedTopFive", source: "derived:tags.slice(0,5)" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["前 5 个标签有视觉标识"],
      verify: { commands: ["npm run test"] }
    });

    expect(match.skill.id).toBe("frontend-highlight-list-items");
  });

  it("matches comment likes to the backend comment reactions skill", () => {
    const match = matchSkill({
      schemaVersion: "vela.dsl.v1",
      intent: "backend.add_comment_reaction",
      entity: "Comment",
      layers: ["backend", "db", "frontend"],
      surfaces: [
        { kind: "comment_api", route: "/api/articles/:slug/comments", componentHint: "comments controller" },
        { kind: "comment_list", componentHint: "CommentList" }
      ],
      fields: [
        { name: "liked", source: "persisted:CommentReaction.userId" },
        { name: "likesCount", source: "persisted:CommentReaction.count" }
      ],
      constraints: { backendChange: true, persistence: true, fakeDataAllowed: false },
      acceptanceCriteria: ["评论支持点赞"],
      verify: { commands: ["npm run test"] }
    });

    expect(match.skill.id).toBe("backend-comment-reactions");
    expect(match.reasons).toEqual(expect.arrayContaining(["intent:backend.add_comment_reaction", "entity:Comment", "layers:backend,db,frontend"]));
  });

  it("matches persisted Article fields to the full-stack Article field skill", () => {
    const match = matchSkill({
      schemaVersion: "vela.dsl.v1",
      intent: "article.add_persisted_field",
      entity: "Article",
      layers: ["backend", "db", "frontend"],
      surfaces: [
        { kind: "article_api", route: "/api/articles", componentHint: "articles controller" },
        { kind: "article_editor", componentHint: "ArticleEditorForm" },
        { kind: "article_preview", componentHint: "ArticlesPreview" },
        { kind: "article_detail", route: "/article/:slug", componentHint: "Article" }
      ],
      fields: [{ name: "coverImage", source: "persisted:Article.coverImage" }],
      constraints: { backendChange: true, persistence: true, fakeDataAllowed: false },
      acceptanceCriteria: ["Article supports persisted cover image URLs"],
      verify: { commands: ["npm run test"] }
    });

    expect(match.skill.id).toBe("article-persisted-field");
    expect(match.skill.methodology.rules.join("\n")).toContain("methodology guide");
    expect(JSON.stringify(match.skill)).not.toContain("allowedFileGlobs");
    expect(JSON.stringify(match.skill)).not.toContain("forbiddenFileGlobs");
    expect(match.reasons).toEqual(expect.arrayContaining(["intent:article.add_persisted_field", "entity:Article", "layers:backend,db,frontend"]));
  });

  it("matches existing Article API fields to the frontend existing-field skill", () => {
    const match = matchSkill({
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_existing_api_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
      fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["文章详情页展示最后编辑时间"],
      verify: { commands: ["npm run test"] }
    });

    expect(match.skill.id).toBe("frontend-display-existing-api-field");
    expect(match.skill.methodology.rules.join("\n")).toContain("Do not infer that backend files are forbidden");
    expect(JSON.stringify(match.skill)).not.toContain("allowedFileGlobs");
    expect(JSON.stringify(match.skill)).not.toContain("forbiddenFileGlobs");
    expect(match.reasons).toEqual(expect.arrayContaining(["intent:frontend.display_existing_api_field", "entity:Article", "layers:frontend"]));
  });

  it("does not match a skill on intent alone when the entity is wrong", () => {
    expect(() =>
      matchSkill({
        schemaVersion: "vela.dsl.v1",
        intent: "backend.add_comment_reaction",
        entity: "Article",
        layers: ["frontend"],
        surfaces: [{ kind: "article_detail", componentHint: "Article" }],
        fields: [{ name: "likesCount", source: "derived:Article" }],
        constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
        acceptanceCriteria: ["文章展示点赞数量"],
        verify: { commands: ["npm run test"] }
      })
    ).toThrow(/No matching skill/);
  });

  it("throws when no registered skill matches the DSL", () => {
    expect(() =>
      matchSkill({
        schemaVersion: "vela.dsl.v1",
        intent: "backend.add_payment_provider",
        entity: "Payment",
        layers: ["backend"],
        surfaces: [{ kind: "api" }],
        fields: [],
        constraints: { backendChange: true, persistence: true, fakeDataAllowed: false },
        acceptanceCriteria: ["unsupported"],
        verify: { commands: ["npm run test"] }
      })
    ).toThrow(/No matching skill/);
  });
});
