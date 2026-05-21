import type {
  ChangeArtifact,
  ContextManifest,
  DeliveryPlan,
  RequirementArtifact,
  RequirementDsl
} from "@vela/core";

export const artifactsPackageName = "@vela/artifacts";

export type BuildRequirementArtifactInput = {
  rawRequirement: string;
  clarificationQuestions?: string[];
  clarificationAnswers?: RequirementArtifact["clarificationAnswers"];
};

export function buildRequirementArtifact(input: BuildRequirementArtifactInput): RequirementArtifact {
  return {
    schemaVersion: "vela.requirement.v1",
    rawRequirement: input.rawRequirement,
    clarificationQuestions: input.clarificationQuestions ?? [
      "统计信息展示在正文上方还是下方？",
      "预计阅读时间按多少字/分钟计算？",
      "正文为空时展示什么兜底文案？"
    ],
    clarificationAnswers: input.clarificationAnswers ?? [],
    summary: "在文章详情页正文下方展示字数统计和预计阅读时间，基于 Article.body 前端派生计算。",
    inScope: ["计算 Article.body 的字数", "展示预计阅读时间", "正文为空时不破版"],
    outOfScope: ["后端持久化字段", "数据库 schema 变更", "文章列表卡片改造"],
    acceptanceCriteria: ["正文下方展示字数", "展示预计阅读时间", "正文为空时不破版"]
  };
}

export function buildArticleWordCountDsl(): RequirementDsl {
  return {
    schemaVersion: "vela.dsl.v1",
    intent: "frontend.display_derived_field",
    entity: "Article",
    layers: ["frontend"],
    surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
    fields: [
      { name: "wordCount", source: "derived:Article.body" },
      { name: "readingMinutes", source: "derived:Article.body" }
    ],
    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
    acceptanceCriteria: ["正文下方展示字数", "展示预计阅读时间", "正文为空时不破版"],
    verify: { commands: ["npm run test", "npm run build -w frontend"] }
  };
}

export type BuildConduitContextManifestInput = {
  baseSha: string;
  fileShas: Record<string, string>;
};

const articleContextFiles = [
  {
    path: "frontend/src/routes/Article/Article.jsx",
    role: "article_detail",
    reason: "renders Article.body and owns the article-detail body surface",
    confidence: 0.95
  },
  {
    path: "frontend/src/components/ArticleMeta/ArticleMeta.jsx",
    role: "nearby_article_detail_context",
    reason: "renders adjacent article metadata and confirms page composition",
    confidence: 0.7
  },
  {
    path: "frontend/src/components/ArticleTags/ArticleTags.jsx",
    role: "nearby_article_detail_context",
    reason: "renders Article tag context below the body",
    confidence: 0.55
  },
  {
    path: "frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx",
    role: "nearby_article_detail_context",
    reason: "renders authenticated article actions near the detail surface",
    confidence: 0.45
  }
] as const;

export function buildConduitContextManifest(input: BuildConduitContextManifestInput): ContextManifest {
  return {
    schemaVersion: "vela.context.v1",
    repo: "conduit",
    baseSha: input.baseSha,
    files: articleContextFiles.flatMap((file) => {
      const sha = input.fileShas[file.path];
      if (!sha) {
        return [];
      }

      return [
        {
          ...file,
          sha,
          selectedBy: "skill:frontend-display-derived-field"
        }
      ];
    }),
    rejectedCandidates: [{ path: "backend/controllers/articles.js", reason: "DSL constraints backendChange=false" }],
    missingEvidence: articleContextFiles
      .filter((file) => !input.fileShas[file.path])
      .map((file) => `Missing candidate file sha: ${file.path}`),
    unknowns: []
  };
}

export type BuildDeliveryPlanInput = {
  goal: string;
  dsl: RequirementDsl;
};

export function buildDeliveryPlan(input: BuildDeliveryPlanInput): DeliveryPlan {
  return {
    schemaVersion: "vela.plan.v1",
    goal: input.goal,
    files: ["frontend/src/routes/Article/Article.jsx"],
    steps: [
      "Compute word count and estimated reading minutes from Article.body in the Article detail view",
      "Render the derived reading stats below the article body without changing backend persistence",
      "Preserve empty-body layout with a stable fallback",
      "Run the configured Conduit verifier commands"
    ],
    outOfScope: ["backend API changes", "database migrations", "fake article data"],
    verifyCommands: input.dsl.verify.commands,
    risks: ["Article.body may be empty", "Markdown/HTML body content may affect word-count semantics"]
  };
}

export type BuildChangeArtifactFromDiffInput = {
  baseSha: string;
  headSha: string;
  diffStat: string;
  fullDiff: string;
};

export function buildChangeArtifactFromDiff(input: BuildChangeArtifactFromDiffInput): ChangeArtifact {
  const filesChanged = extractChangedFiles(input.fullDiff || input.diffStat);
  const forbiddenFilesTouched = filesChanged
    .map((file) => file.path)
    .filter((path) => path.startsWith("backend/") || path.includes("package-lock.json") || path.includes("pnpm-lock.yaml"));

  return {
    schemaVersion: "vela.change.v1",
    baseSha: input.baseSha,
    headSha: input.headSha,
    filesChanged,
    diffSummary: input.diffStat.trim() || "No git diff stat was produced",
    forbiddenFilesTouched,
    riskFlags: forbiddenFilesTouched.length > 0 ? ["forbidden_files_touched"] : [],
    auditStatus: forbiddenFilesTouched.length > 0 || filesChanged.length === 0 ? "needs_human" : "passed"
  };
}

function extractChangedFiles(diffText: string): ChangeArtifact["filesChanged"] {
  const fromDiffHeaders = [...diffText.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((match) => ({
    path: match[2] ?? match[1] ?? "",
    changeType: "modify" as const
  }));

  if (fromDiffHeaders.length > 0) {
    return fromDiffHeaders.filter((file) => file.path.length > 0);
  }

  return diffText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("|"))
    .map((line) => line.split("|")[0]?.trim() ?? "")
    .filter((path) => path.length > 0 && path !== "file")
    .map((path) => ({ path, changeType: "modify" as const }));
}
