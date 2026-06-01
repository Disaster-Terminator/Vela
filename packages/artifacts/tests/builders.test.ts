import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RequirementDsl } from "@vela/core";
import { getP0Skills, type SkillDefinition } from "../../skills/src/index.js";
import {
  buildArticleWordCountDsl,
  buildChangeArtifactFromDiff,
  buildConduitContextManifest,
  buildSkillContextManifestFromWorktree,
  buildDeliveryPlan,
  buildSkillContextManifest,
  buildSkillDeliveryPlan,
  buildRequirementArtifact
} from "../src/index.js";

const p0SkillDsls: Record<string, RequirementDsl> = {
  "frontend-display-derived-field": buildArticleWordCountDsl(),
  "frontend-display-existing-api-field": {
    schemaVersion: "vela.dsl.v1",
    intent: "frontend.display_existing_api_field",
    entity: "Article",
    layers: ["frontend"],
    surfaces: [{ kind: "article_detail", componentHint: "Article" }],
    fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
    acceptanceCriteria: ["文章详情页展示最后编辑时间"],
    verify: { commands: [{ command: "npm run test", required: true }] }
  },
  "frontend-highlight-list-items": {
    schemaVersion: "vela.dsl.v1",
    intent: "frontend.highlight_list_items",
    entity: "Tag",
    layers: ["frontend"],
    surfaces: [{ kind: "popular_tags", componentHint: "PopularTags" }],
    fields: [{ name: "highlightBadge", source: "derived:tag.index" }],
    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
    acceptanceCriteria: ["Popular Tags 前 5 个展示 badge"],
    verify: { commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }] }
  },
  "frontend-add-tab": {
    schemaVersion: "vela.dsl.v1",
    intent: "frontend.add_tab",
    entity: "Profile",
    layers: ["frontend"],
    surfaces: [{ kind: "profile_page", route: "/profile/:username", componentHint: "Profile" }],
    fields: [{ name: "aboutMe", source: "User.bio" }],
    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
    acceptanceCriteria: ["个人主页新增 About Me Tab", "bio 为空时展示空状态"],
    verify: { commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }] }
  },
  "backend-comment-reactions": {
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
    acceptanceCriteria: ["评论支持登录用户点赞", "评论响应包含点赞状态和数量"],
    verify: { commands: [{ command: "npm run test", required: true }, { command: "npm run build -w frontend", required: true }] }
  }
};

const frontendVerifyCommands = [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }];

const p0SkillFileShas = {
  "frontend/src/routes/Article/Article.jsx": "article-sha",
  "frontend/src/components/ArticleMeta/ArticleMeta.jsx": "article-meta-sha",
  "frontend/src/components/ArticleTags/ArticleTags.jsx": "article-tags-sha",
  "frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx": "article-buttons-sha",
  "backend/controllers/articles.js": "articles-controller-sha",
  "backend/models/Article.js": "article-model-sha",
  "frontend/src/components/PopularTags/PopularTags.jsx": "popular-tags-sha",
  "frontend/src/components/PopularTags/TagButton.jsx": "tag-button-sha",
  "frontend/src/services/getTags.js": "get-tags-sha",
  "frontend/src/routes/Profile/Profile.jsx": "profile-sha",
  "frontend/src/routes/Profile/ProfileArticles.jsx": "profile-articles-sha",
  "frontend/src/routes/Profile/ProfileFavArticles.jsx": "profile-favorites-sha",
  "backend/controllers/comments.js": "comments-controller-sha",
  "backend/routes/articles/comments.js": "comments-route-sha",
  "backend/models/Comment.js": "comment-model-sha",
  "backend/migrations/20220129141319-create-comment.js": "comment-migration-sha",
  "frontend/src/components/CommentList/CommentList.jsx": "comment-list-sha",
  "frontend/src/services/getComments.js": "get-comments-sha"
};

function p0Skill(id: string): SkillDefinition {
  const skill = getP0Skills().find((candidate) => candidate.id === id);
  if (!skill) {
    throw new Error(`missing P0 skill: ${id}`);
  }
  return skill;
}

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
    expect(dsl.verify.commands).toEqual(frontendVerifyCommands);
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
    expect(manifest.rejectedCandidates.map((candidate) => candidate.path)).not.toContain("backend/controllers/articles.js");
  });

  it("builds a delivery plan constrained to frontend derived fields", () => {
    const dsl = buildArticleWordCountDsl();
    const plan = buildDeliveryPlan({ goal: "展示字数统计和阅读时间", dsl });

    expect(plan.files).toEqual(["frontend/src/routes/Article/Article.jsx"]);
    expect(plan.steps).toContain("Compute word count and estimated reading minutes from Article.body in the Article detail view");
    expect(plan.verifyCommands).toEqual(frontendVerifyCommands);
  });

  it.each([
    ["frontend-display-derived-field", "frontend/src/routes/Article/Article.jsx", "article_detail"],
    ["frontend-highlight-list-items", "frontend/src/components/PopularTags/PopularTags.jsx", "popular_tags"],
    ["frontend-add-tab", "frontend/src/routes/Profile/Profile.jsx", "profile_page"],
    ["backend-comment-reactions", "backend/controllers/comments.js", "comment_controller"]
  ])("builds a skill-driven context manifest for %s", (skillId, primaryPath, primaryRole) => {
    const manifest = buildSkillContextManifest({
      repo: "conduit",
      baseSha: "base-sha",
      skill: p0Skill(skillId),
      dsl: p0SkillDsls[skillId],
      fileShas: p0SkillFileShas
    });

    expect(manifest.repo).toBe("conduit");
    expect(manifest.files[0]).toMatchObject({
      path: primaryPath,
      role: primaryRole,
      selectedBy: `skill:${skillId}`
    });
    expect(manifest.files.every((file) => file.path.includes("/") && file.sha.length > 0)).toBe(true);
    expect(manifest.missingEvidence).toEqual([]);
    if (!skillId.startsWith("backend-")) {
      expect(manifest.rejectedCandidates.map((candidate) => candidate.path)).not.toContain("backend/controllers/articles.js");
    }
  });

  it("keeps backend Article files eligible when an updatedAt requirement may need freshness evidence", () => {
    const manifest = buildSkillContextManifest({
      repo: "conduit",
      baseSha: "base-sha",
      skill: p0Skill("frontend-display-existing-api-field"),
      dsl: p0SkillDsls["frontend-display-existing-api-field"],
      fileShas: p0SkillFileShas
    });

    expect(manifest.files.map((file) => file.path)).toEqual(
      expect.arrayContaining(["frontend/src/routes/Article/Article.jsx", "backend/controllers/articles.js", "backend/models/Article.js"])
    );
    expect(manifest.rejectedCandidates.map((candidate) => candidate.path)).not.toContain("backend/controllers/articles.js");
  });

  it("keeps P0 Conduit candidate paths aligned to the current sandbox layout", () => {
    const popularTagsManifest = buildSkillContextManifest({
      repo: "conduit",
      baseSha: "base-sha",
      skill: p0Skill("frontend-highlight-list-items"),
      dsl: p0SkillDsls["frontend-highlight-list-items"],
      fileShas: p0SkillFileShas
    });
    expect(popularTagsManifest.files.map((file) => file.path)).toEqual([
      "frontend/src/components/PopularTags/PopularTags.jsx",
      "frontend/src/components/PopularTags/TagButton.jsx",
      "frontend/src/services/getTags.js"
    ]);

    const profileSkill = p0Skill("frontend-add-tab");
    const profileManifest = buildSkillContextManifest({
      repo: "conduit",
      baseSha: "base-sha",
      skill: profileSkill,
      dsl: p0SkillDsls["frontend-add-tab"],
      fileShas: p0SkillFileShas
    });
    expect(profileSkill.contextStrategy.likelyFileGlobs).not.toContain("frontend/src/components/Profile*/**");
    expect(profileManifest.files.map((file) => file.path)).toEqual([
      "frontend/src/routes/Profile/Profile.jsx",
      "frontend/src/routes/Profile/ProfileArticles.jsx",
      "frontend/src/routes/Profile/ProfileFavArticles.jsx"
    ]);
    expect(profileManifest.missingEvidence).toEqual([]);

    const commentManifest = buildSkillContextManifest({
      repo: "conduit",
      baseSha: "base-sha",
      skill: p0Skill("backend-comment-reactions"),
      dsl: p0SkillDsls["backend-comment-reactions"],
      fileShas: p0SkillFileShas
    });
    expect(commentManifest.files.map((file) => file.path)).toEqual([
      "backend/controllers/comments.js",
      "backend/routes/articles/comments.js",
      "backend/models/Comment.js",
      "backend/migrations/20220129141319-create-comment.js",
      "frontend/src/components/CommentList/CommentList.jsx",
      "frontend/src/services/getComments.js"
    ]);
    expect(commentManifest.rejectedCandidates).not.toContainEqual({
      path: "backend/**",
      reason: "DSL constraints backendChange=false"
    });
  });

  it.each(["frontend-display-derived-field", "frontend-highlight-list-items", "frontend-add-tab", "backend-comment-reactions"])(
    "builds a skill-driven delivery plan for %s from manifest evidence",
    (skillId) => {
      const skill = p0Skill(skillId);
      const manifest = buildSkillContextManifest({
        repo: "conduit",
        baseSha: "base-sha",
        skill,
        dsl: p0SkillDsls[skillId],
        fileShas: p0SkillFileShas
      });
      const plan = buildSkillDeliveryPlan({
        goal: `P0 goal for ${skillId}`,
        dsl: p0SkillDsls[skillId],
        skill,
        contextManifest: manifest
      });

      expect(plan.files).toEqual(manifest.files.map((file) => file.path));
      expect(plan.steps).toEqual([
        ...skill.planTemplate.map((step) => step.title),
        "新增或更新覆盖需求行为的测试；如果仓库没有可行测试入口，记录测试基础设施豁免和已检查入口"
      ]);
      expect(plan.verifyCommands).toEqual(skill.verify.commands);
      expect(JSON.stringify(plan.outOfScope)).not.toContain("backend");
      expect(plan.risks).toContain("Context evidence may be incomplete if expected Conduit files are missing");
    }
  );

  it("marks production-only diffs without test changes as needing human review", () => {
    const change = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: "",
      fullDiff: [
        "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx",
        "--- a/frontend/src/routes/Article/Article.jsx",
        "+++ b/frontend/src/routes/Article/Article.jsx",
        "@@ -1 +1 @@",
        "+export default function Article() {}"
      ].join("\n"),
      skillPolicy: {
        allowedFileGlobs: ["frontend/src/**"],
        forbiddenFileGlobs: ["backend/**"],
        maxFilesChanged: 4
      }
    });

    expect(change.riskFlags).toContain("behavior_tests_missing");
    expect(change.auditStatus).toBe("needs_human");
  });

  it.each([
    [
      "Article detail",
      "frontend-display-derived-field",
      p0SkillDsls["frontend-display-derived-field"],
      "frontend/src/routes/Article/Article.jsx"
    ],
    [
      "Popular Tags",
      "frontend-highlight-list-items",
      p0SkillDsls["frontend-highlight-list-items"],
      "frontend/src/components/PopularTags/PopularTags.jsx"
    ],
    ["Profile About tab", "frontend-add-tab", p0SkillDsls["frontend-add-tab"], "frontend/src/routes/Profile/Profile.jsx"],
    ["Comment likes", "backend-comment-reactions", p0SkillDsls["backend-comment-reactions"], "backend/controllers/comments.js"],
    [
      "article preview",
      "frontend-display-derived-field",
      {
        ...p0SkillDsls["frontend-display-derived-field"],
        surfaces: [{ kind: "article_preview", componentHint: "ArticlesPreview" }]
      } satisfies RequirementDsl,
      "frontend/src/components/ArticlesPreview/ArticlesPreview.jsx"
    ]
  ])("resolves real Conduit file evidence for %s", (_label, skillId, dsl, primaryPath) => {
    const worktreePath = createConduitWorktreeFixture();
    const manifest = buildSkillContextManifestFromWorktree({
      repo: "conduit",
      worktreePath,
      skill: p0Skill(skillId),
      dsl
    });

    expect(manifest.baseSha).toBe(git(worktreePath, "rev-parse", "HEAD"));
    expect(manifest.files[0]).toMatchObject({
      path: primaryPath,
      selectedBy: `skill:${skillId}`
    });
    expect(manifest.files[0]?.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.files[0]?.sha).toBe(git(worktreePath, "hash-object", primaryPath));
    expect(manifest.missingEvidence).toEqual([]);
  });

  it.skipIf(!existsSync(localConduitSandboxPath()))(
    "probes the local Conduit sandbox for current P0 context evidence",
    () => {
      const worktreePath = localConduitSandboxPath();
      for (const [label, skillId, dsl] of [
        ["Article detail", "frontend-display-derived-field", p0SkillDsls["frontend-display-derived-field"]],
        ["Popular Tags", "frontend-highlight-list-items", p0SkillDsls["frontend-highlight-list-items"]],
        ["Profile About tab", "frontend-add-tab", p0SkillDsls["frontend-add-tab"]],
        ["Comment likes", "backend-comment-reactions", p0SkillDsls["backend-comment-reactions"]],
        [
          "article preview",
          "frontend-display-derived-field",
          {
            ...p0SkillDsls["frontend-display-derived-field"],
            surfaces: [{ kind: "article_preview", componentHint: "ArticlesPreview" }]
          } satisfies RequirementDsl
        ]
      ] as const) {
        const manifest = buildSkillContextManifestFromWorktree({
          repo: "conduit",
          worktreePath,
          skill: p0Skill(skillId),
          dsl
        });
        expect(manifest.missingEvidence, label).toEqual([]);
        expect(manifest.files.length, label).toBeGreaterThan(0);
      }
    }
  );

  it("throws a deterministic missing-file error when primary Conduit evidence is absent", () => {
    const worktreePath = createConduitWorktreeFixture({ omit: ["frontend/src/routes/Article/Article.jsx"] });

    expect(() =>
      buildSkillContextManifestFromWorktree({
        repo: "conduit",
        worktreePath,
        skill: p0Skill("frontend-display-derived-field"),
        dsl: p0SkillDsls["frontend-display-derived-field"]
      })
    ).toThrow(/Missing required Conduit context evidence: frontend\/src\/routes\/Article\/Article\.jsx/);
  });

  it("builds a change artifact from git diff output", () => {
    const change = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: [
        " frontend/src/routes/Article/Article.jsx | 8 ++++++++",
        " frontend/src/routes/Article/Article.test.jsx | 3 +++",
        " 2 files changed, 11 insertions(+)"
      ].join("\n"),
      fullDiff: [
        "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx",
        "diff --git a/frontend/src/routes/Article/Article.test.jsx b/frontend/src/routes/Article/Article.test.jsx"
      ].join("\n")
    });

    expect(change.filesChanged).toEqual([
      { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
      { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "modify" }
    ]);
    expect(change.patch).toContain("diff --git");
    expect(change.auditStatus).toBe("passed");
    expect(change.forbiddenFilesTouched).toEqual([]);
  });

  it("audits changed files against an explicit accepted-plan policy", () => {
    const policy = {
      allowedFileGlobs: ["frontend/src/**"],
      forbiddenFileGlobs: ["backend/**"],
      maxFilesChanged: 4
    };
    const allowed = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: [
        " frontend/src/routes/Article/Article.jsx | 8 ++++++++",
        " frontend/src/routes/Article/Article.test.jsx | 3 +++",
        " 2 files changed, 11 insertions(+)"
      ].join("\n"),
      fullDiff: [
        "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx",
        "diff --git a/frontend/src/routes/Article/Article.test.jsx b/frontend/src/routes/Article/Article.test.jsx"
      ].join("\n"),
      skillPolicy: policy
    });
    const forbidden = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: " backend/controllers/articles.js | 2 ++\n 1 file changed, 2 insertions(+)",
      fullDiff: "diff --git a/backend/controllers/articles.js b/backend/controllers/articles.js\n",
      skillPolicy: policy
    });

    expect(allowed.auditStatus).toBe("passed");
    expect(forbidden.auditStatus).toBe("failed");
    expect(forbidden.forbiddenFilesTouched).toEqual(["backend/controllers/articles.js"]);
    expect(forbidden.riskFlags).toContain("forbidden_files_touched");
  });

  it("requires human review when explicit audit policy caps or trigger rules match", () => {
    const policy = {
      allowedFileGlobs: ["frontend/src/**"],
      forbiddenFileGlobs: ["backend/**"],
      maxFilesChanged: 4
    };
    const overLimit = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: "5 files changed",
      fullDiff: [
        "diff --git a/frontend/src/a.jsx b/frontend/src/a.jsx",
        "diff --git a/frontend/src/b.jsx b/frontend/src/b.jsx",
        "diff --git a/frontend/src/c.jsx b/frontend/src/c.jsx",
        "diff --git a/frontend/src/d.jsx b/frontend/src/d.jsx",
        "diff --git a/frontend/src/e.jsx b/frontend/src/e.jsx"
      ].join("\n"),
      skillPolicy: policy
    });
    const manual = buildChangeArtifactFromDiff({
      baseSha: "base",
      headSha: "head",
      diffStat: " frontend/src/routes/Article/Article.jsx | 8 ++++++++\n package.json | 1 +\n 2 files changed",
      fullDiff: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n"
        + "diff --git a/package.json b/package.json\n",
      skillPolicy: {
        ...policy,
        allowedFileGlobs: ["frontend/src/**", "package.json"],
        forbiddenFileGlobs: ["backend/**"],
        requireHumanApprovalWhen: ["package manifest touched"]
      }
    });

    expect(overLimit.auditStatus).toBe("needs_human");
    expect(overLimit.riskFlags).toContain("max_files_changed_exceeded");
    expect(manual.auditStatus).toBe("needs_human");
    expect(manual.riskFlags).toContain("manual_review_trigger:package manifest touched");
  });
});

function createConduitWorktreeFixture(options: { omit?: string[] } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "vela-context-fixture-"));
  const files = {
    "frontend/src/routes/Article/Article.jsx": "export default function Article(){return article.body;}\n",
    "frontend/src/components/ArticleMeta/ArticleMeta.jsx": "export function ArticleMeta(){return null;}\n",
    "frontend/src/components/ArticleTags/ArticleTags.jsx": "export function ArticleTags(){return null;}\n",
    "frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx": "export function ArticleAuthorButtons(){return null;}\n",
    "frontend/src/components/ArticlesPreview/ArticlesPreview.jsx": "export function ArticlesPreview(){return null;}\n",
    "frontend/src/routes/HomeArticles.jsx": "export default function HomeArticles(){return null;}\n",
    "frontend/src/components/PopularTags/PopularTags.jsx": "export function PopularTags(){return null;}\n",
    "frontend/src/components/PopularTags/TagButton.jsx": "export function TagButton(){return null;}\n",
    "frontend/src/services/getTags.js": "export async function getTags(){return [];}\n",
    "frontend/src/routes/Profile/Profile.jsx": "export default function Profile(){return null;}\n",
    "frontend/src/routes/Profile/ProfileArticles.jsx": "export function ProfileArticles(){return null;}\n",
    "frontend/src/routes/Profile/ProfileFavArticles.jsx": "export function ProfileFavArticles(){return null;}\n",
    "backend/controllers/comments.js": "exports.allComments = async function allComments(){};\n",
    "backend/routes/articles/comments.js": "const router = require('express').Router(); module.exports = router;\n",
    "backend/models/Comment.js": "module.exports = (sequelize, DataTypes) => sequelize.define('Comment', { body: DataTypes.STRING });\n",
    "backend/migrations/20220129141319-create-comment.js": "module.exports = { up: async () => {}, down: async () => {} };\n",
    "frontend/src/components/CommentList/CommentList.jsx": "export function CommentList(){return null;}\n",
    "frontend/src/services/getComments.js": "export async function getComments(){return [];}\n"
  };
  const omitted = new Set(options.omit ?? []);
  for (const [path, contents] of Object.entries(files)) {
    if (omitted.has(path)) {
      continue;
    }
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  git(root, "init");
  git(root, "config", "user.email", "vela@example.test");
  git(root, "config", "user.name", "Vela Test");
  git(root, "add", ".");
  git(root, "commit", "-m", "initial");
  return root;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function localConduitSandboxPath(): string {
  return process.env.VELA_SANDBOX_REPO_PATH ?? fileURLToPath(new URL("../../../../conduit-realworld-example-app", import.meta.url));
}
