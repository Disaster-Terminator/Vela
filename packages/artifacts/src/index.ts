import type {
  ChangeArtifact,
  ContextManifest,
  DeliveryPlan,
  ExecutionPolicy,
  RequirementArtifact,
  RequirementDsl
} from "@vela/core";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const artifactsPackageName = "@vela/artifacts";

export type BuildRequirementArtifactInput = {
  rawRequirement: string;
  clarificationQuestions?: RequirementArtifact["clarificationQuestions"];
  clarificationAnswers?: RequirementArtifact["clarificationAnswers"];
};

export function buildRequirementArtifact(input: BuildRequirementArtifactInput): RequirementArtifact {
  return {
    schemaVersion: "vela.requirement.v1",
    rawRequirement: input.rawRequirement,
    clarificationQuestions: input.clarificationQuestions ?? [
      {
        slot: "placement",
        header: "展示位置",
        question: "统计信息展示在正文上方还是下方？",
        options: [
          { label: "正文下方", description: "推荐默认值" },
          { label: "正文上方", description: "" }
        ],
        custom: true
      },
      {
        slot: "readingSpeedWpm",
        header: "阅读速度",
        question: "预计阅读时间按多少字/分钟计算？",
        options: [{ label: "200", description: "推荐默认值" }],
        custom: true
      },
      {
        slot: "emptyBodyBehavior",
        header: "空正文",
        question: "正文为空时展示什么兜底文案？",
        options: [{ label: "显示 0 字，预计 0 分钟", description: "推荐默认值" }],
        custom: true
      }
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
    verify: { commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }] }
  };
}

export type BuildConduitContextManifestInput = {
  baseSha: string;
  fileShas: Record<string, string>;
};

export type ArtifactSkillContract = {
  id: string;
  planTemplate: Array<{
    title: string;
    layer: string;
    fileRoles: string[];
  }>;
  contextStrategy: {
    likelyFileGlobs: string[];
    excludeGlobs?: string[];
  };
  methodology?: {
    kind: string;
    rules: string[];
    evidenceChecklist: string[];
    riskChecklist?: string[];
  };
  verify: {
    commands: RequirementDsl["verify"]["commands"];
  };
};

export type SkillContextCandidate = {
  path: string;
  role: string;
  reason: string;
  confidence: number;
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

const conduitP0ContextCandidates: Record<string, SkillContextCandidate[]> = {
  "frontend-display-derived-field": [...articleContextFiles],
  "frontend-display-existing-api-field": [
    ...articleContextFiles,
    {
      path: "backend/controllers/articles.js",
      role: "article_update_controller",
      reason: "verifies whether backend update flows refresh existing Article API fields such as updatedAt",
      confidence: 0.8
    },
    {
      path: "backend/models/Article.js",
      role: "article_model",
      reason: "defines Article persistence timestamps and field mapping",
      confidence: 0.7
    }
  ],
  "frontend-highlight-list-items": [
    {
      path: "frontend/src/components/PopularTags/PopularTags.jsx",
      role: "popular_tags",
      reason: "renders the Popular Tags list and owns the list item visual treatment",
      confidence: 0.95
    },
    {
      path: "frontend/src/components/PopularTags/TagButton.jsx",
      role: "tag_item",
      reason: "renders each tag button item inside the Popular Tags list",
      confidence: 0.85
    },
    {
      path: "frontend/src/services/getTags.js",
      role: "tag_service",
      reason: "loads tag data consumed by the Popular Tags component",
      confidence: 0.65
    }
  ],
  "frontend-add-tab": [
    {
      path: "frontend/src/routes/Profile/Profile.jsx",
      role: "profile_page",
      reason: "renders the Profile page and owns the profile route surface",
      confidence: 0.95
    },
    {
      path: "frontend/src/routes/Profile/ProfileArticles.jsx",
      role: "profile_articles_tab",
      reason: "renders the authored articles profile tab content",
      confidence: 0.75
    },
    {
      path: "frontend/src/routes/Profile/ProfileFavArticles.jsx",
      role: "profile_favorites_tab",
      reason: "renders the favorited articles profile tab content",
      confidence: 0.7
    }
  ],
  "backend-comment-reactions": [
    {
      path: "backend/controllers/comments.js",
      role: "comment_controller",
      reason: "owns list/create/delete behavior for article comments and response shaping",
      confidence: 0.95
    },
    {
      path: "backend/routes/articles/comments.js",
      role: "comment_route",
      reason: "registers the article comment API routes that reaction endpoints should stay near",
      confidence: 0.85
    },
    {
      path: "backend/models/Comment.js",
      role: "comment_model",
      reason: "defines the persisted Comment model that reaction state extends",
      confidence: 0.85
    },
    {
      path: "backend/migrations/20220129141319-create-comment.js",
      role: "comment_migration",
      reason: "defines the comment persistence shape and database migration context",
      confidence: 0.8
    },
    {
      path: "frontend/src/components/CommentList/CommentList.jsx",
      role: "comment_list",
      reason: "renders comments and owns comment-level actions in the article UI",
      confidence: 0.75
    },
    {
      path: "frontend/src/services/getComments.js",
      role: "comment_service",
      reason: "loads comment response data consumed by the frontend comment list",
      confidence: 0.6
    }
  ]
};

const articlePreviewContextFiles = [
  {
    path: "frontend/src/components/ArticlesPreview/ArticlesPreview.jsx",
    role: "article_preview",
    reason: "renders article preview cards in feed/list surfaces",
    confidence: 0.95
  },
  {
    path: "frontend/src/routes/HomeArticles.jsx",
    role: "nearby_article_preview_context",
    reason: "hosts article preview feed composition when present",
    confidence: 0.6
  }
] as const;

export function buildConduitContextManifest(input: BuildConduitContextManifestInput): ContextManifest {
  const skill: ArtifactSkillContract = {
    id: "frontend-display-derived-field",
    planTemplate: [
      {
        title: "Locate the Article detail body rendering surface",
        layer: "frontend",
        fileRoles: ["article_detail"]
      }
    ],
    contextStrategy: {
      likelyFileGlobs: ["frontend/src/routes/Article/**", "frontend/src/components/Article*/**"],
      excludeGlobs: ["backend/**"]
    },
    methodology: frontendMethodology(),
    verify: {
      commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }]
    }
  };

  return buildSkillContextManifest({
    repo: "conduit",
    baseSha: input.baseSha,
    dsl: buildArticleWordCountDsl(),
    skill,
    fileShas: input.fileShas
  });
}

export type BuildSkillContextManifestInput = {
  repo?: string;
  baseSha: string;
  dsl: RequirementDsl;
  skill: ArtifactSkillContract;
  fileShas: Record<string, string>;
  candidates?: SkillContextCandidate[];
};

export function buildSkillContextManifest(input: BuildSkillContextManifestInput): ContextManifest {
  const candidates = input.candidates ?? conduitContextCandidatesFor(input.skill.id, input.dsl) ?? candidatesFromSkillHints(input.skill);
  const selectedBy = `skill:${input.skill.id}`;

  return {
    schemaVersion: "vela.context.v1",
    repo: input.repo ?? "conduit",
    baseSha: input.baseSha,
    files: candidates.flatMap((file) => {
      const sha = input.fileShas[file.path];
      if (!sha) {
        return [];
      }

      return [
        {
          ...file,
          sha,
          selectedBy
        }
      ];
    }),
    rejectedCandidates: globalRejectedCandidates(),
    missingEvidence: candidates
      .filter((file) => !input.fileShas[file.path])
      .map((file) => `Missing candidate file sha: ${file.path}`),
    unknowns: []
  };
}

export type BuildSkillContextManifestFromWorktreeInput = Omit<BuildSkillContextManifestInput, "baseSha" | "fileShas"> & {
  worktreePath: string;
};

export function buildSkillContextManifestFromWorktree(input: BuildSkillContextManifestFromWorktreeInput): ContextManifest {
  const candidates = input.candidates ?? conduitContextCandidatesFor(input.skill.id, input.dsl) ?? candidatesFromSkillHints(input.skill);
  const fileShas: Record<string, string> = {};

  for (const candidate of candidates) {
    if (!existsSync(join(input.worktreePath, candidate.path))) {
      continue;
    }
    fileShas[candidate.path] = git(input.worktreePath, "hash-object", candidate.path);
  }

  const primaryPath = candidates[0]?.path;
  if (!primaryPath || !fileShas[primaryPath]) {
    throw new Error(`Missing required Conduit context evidence: ${primaryPath ?? "no primary candidate"}`);
  }

  return buildSkillContextManifest({
    repo: input.repo,
    baseSha: git(input.worktreePath, "rev-parse", "HEAD"),
    dsl: input.dsl,
    skill: input.skill,
    fileShas,
    candidates
  });
}

function conduitContextCandidatesFor(skillId: string, dsl: RequirementDsl): SkillContextCandidate[] | undefined {
  if (dsl.surfaces.some((surface) => surface.kind === "article_preview")) {
    return [...articlePreviewContextFiles];
  }
  return conduitP0ContextCandidates[skillId];
}

function candidatesFromSkillHints(skill: ArtifactSkillContract): SkillContextCandidate[] {
  return skill.contextStrategy.likelyFileGlobs.map((glob, index) => ({
    path: glob.replace(/\/\*\*.*$/, "/README.md").replace(/\*+/g, "candidate"),
    role: skill.planTemplate[index]?.fileRoles[0] ?? "context_candidate",
    reason: `candidate derived from skill context hint ${glob}`,
    confidence: Math.max(0.35, 0.7 - index * 0.1)
  }));
}

const globalContextRejectGlobs = [".git/**", "node_modules/**", "**/node_modules/**"];

function globalRejectedCandidates(): ContextManifest["rejectedCandidates"] {
  return globalContextRejectGlobs.map((path) => ({ path, reason: "global safety context exclusion" }));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

export type BuildDeliveryPlanInput = {
  goal: string;
  dsl: RequirementDsl;
};

export function buildDeliveryPlan(input: BuildDeliveryPlanInput): DeliveryPlan {
  return buildSkillDeliveryPlan({
    goal: input.goal,
    dsl: input.dsl,
    skill: {
      id: "frontend-display-derived-field",
      planTemplate: [
        {
          title: "Compute word count and estimated reading minutes from Article.body in the Article detail view",
          layer: "frontend",
          fileRoles: ["article_detail"]
        },
        {
          title: "Render the derived reading stats below the article body without changing backend persistence",
          layer: "frontend",
          fileRoles: ["article_detail"]
        },
        {
          title: "Preserve empty-body layout with a stable fallback",
          layer: "frontend",
          fileRoles: ["article_detail"]
        },
        {
          title: "Run the configured Conduit verifier commands",
          layer: "test",
          fileRoles: ["verifier"]
        }
      ],
      contextStrategy: {
        likelyFileGlobs: ["frontend/src/routes/Article/**"],
        excludeGlobs: ["backend/**"]
      },
      methodology: frontendMethodology(),
      verify: {
        commands: input.dsl.verify.commands
      }
    },
    contextManifest: {
      schemaVersion: "vela.context.v1",
      repo: "conduit",
      baseSha: "unknown",
      files: [
        {
          path: "frontend/src/routes/Article/Article.jsx",
          role: "article_detail",
          reason: "legacy Article compatibility path",
          sha: "unknown",
          selectedBy: "skill:frontend-display-derived-field",
          confidence: 0.95
        }
      ],
      rejectedCandidates: [],
      missingEvidence: [],
      unknowns: []
    }
  });
}

export type BuildSkillDeliveryPlanInput = {
  goal: string;
  dsl: RequirementDsl;
  skill: ArtifactSkillContract;
  contextManifest?: ContextManifest;
};

export function buildSkillDeliveryPlan(input: BuildSkillDeliveryPlanInput): DeliveryPlan {
  const files = input.contextManifest?.files.map((file) => file.path) ?? [];

  return {
    schemaVersion: "vela.plan.v1",
    goal: input.goal,
    files: files.length > 0 ? files : filesFromSkillHints(input.skill),
    steps: [
      ...input.skill.planTemplate.map((step) => step.title),
      "新增或更新覆盖需求行为的测试；如果仓库没有可行测试入口，记录测试基础设施豁免和已检查入口"
    ],
    outOfScope: outOfScopeFor(),
    verifyCommands: input.skill.verify.commands,
    risks: [
      "Context evidence may be incomplete if expected Conduit files are missing",
      ...input.contextManifest?.unknowns ?? []
    ]
  };
}

function filesFromSkillHints(skill: ArtifactSkillContract): string[] {
  return candidatesFromSkillHints(skill).map((candidate) => candidate.path);
}

function outOfScopeFor(): string[] {
  return [];
}

export type ChangeAuditPolicy = {
  allowedFileGlobs?: string[];
  forbiddenFileGlobs: string[];
  maxFilesChanged?: number;
  requireHumanApprovalWhen?: string[];
};

export type BuildChangeArtifactFromDiffInput = {
  baseSha: string;
  headSha: string;
  diffStat: string;
  fullDiff: string;
  skillPolicy?: ChangeAuditPolicy | ExecutionPolicy;
};

export function buildChangeArtifactFromDiff(input: BuildChangeArtifactFromDiffInput): ChangeArtifact {
  const filesChanged = extractChangedFiles(input.fullDiff || input.diffStat);
  const policy = normalizeChangeAuditPolicy(input.skillPolicy) ?? {
    forbiddenFileGlobs: ["backend/**", "**/package-lock.json", "**/pnpm-lock.yaml"],
    maxFilesChanged: 4
  };
  const forbiddenFilesTouched = filesChanged
    .map((file) => file.path)
    .filter((path) => policy.forbiddenFileGlobs.some((glob) => matchesGlob(path, glob)));
  const outsideAllowedFiles = filesChanged
    .map((file) => file.path)
    .filter(
      (path) =>
        policy.allowedFileGlobs?.length &&
        !isTestPath(path) &&
        !policy.allowedFileGlobs.some((glob) => matchesGlob(path, glob))
    );
  const manualReviewTriggers = manualReviewTriggersFor(filesChanged.map((file) => file.path), policy.requireHumanApprovalWhen ?? []);
  const behaviorTestsMissing = hasProductionChanges(filesChanged.map((file) => file.path)) && !hasTestChanges(filesChanged.map((file) => file.path));
  const riskFlags = [
    ...(forbiddenFilesTouched.length > 0 ? ["forbidden_files_touched"] : []),
    ...(outsideAllowedFiles.length > 0 ? ["outside_allowed_file_globs"] : []),
    ...(policy.maxFilesChanged && filesChanged.length > policy.maxFilesChanged ? ["max_files_changed_exceeded"] : []),
    ...(behaviorTestsMissing ? ["behavior_tests_missing"] : []),
    ...manualReviewTriggers.map((trigger) => `manual_review_trigger:${trigger}`)
  ];
  const auditStatus =
    forbiddenFilesTouched.length > 0 || outsideAllowedFiles.length > 0
      ? "failed"
      : filesChanged.length === 0 ||
          (policy.maxFilesChanged && filesChanged.length > policy.maxFilesChanged) ||
          manualReviewTriggers.length > 0 ||
          behaviorTestsMissing
        ? "needs_human"
        : "passed";

  return {
    schemaVersion: "vela.change.v1",
    baseSha: input.baseSha,
    headSha: input.headSha,
    filesChanged,
    diffSummary: input.diffStat.trim() || "No git diff stat was produced",
    patch: input.fullDiff.trim(),
    forbiddenFilesTouched,
    riskFlags,
    auditStatus
  };
}

function normalizeChangeAuditPolicy(policy: ChangeAuditPolicy | ExecutionPolicy | undefined): ChangeAuditPolicy | undefined {
  if (!policy) return undefined;
  if ("plannedFiles" in policy) {
    return {
      allowedFileGlobs: policy.plannedFiles
        .filter((file) => !["inspect", "verify-only"].includes(file.operation))
        .map((file) => file.path),
      forbiddenFileGlobs: policy.safetyDenyGlobs,
      maxFilesChanged: undefined,
      requireHumanApprovalWhen: policy.requiresPlanRevisionWhen
    };
  }
  return policy;
}

function hasProductionChanges(paths: string[]): boolean {
  return paths.some((path) => !isTestPath(path) && !path.startsWith(".vela/"));
}

function hasTestChanges(paths: string[]): boolean {
  return paths.some(isTestPath);
}

function isTestPath(path: string): boolean {
  return /\b(test|spec)\.[A-Za-z0-9]+$/.test(path) || path.includes("__tests__/") || path.includes("/tests/");
}

function manualReviewTriggersFor(paths: string[], triggers: string[]): string[] {
  return triggers.filter((trigger) => {
    if (/package manifest touched/i.test(trigger)) {
      return paths.some((path) => /(^|\/)package\.json$/.test(path));
    }
    if (/backend file touched/i.test(trigger)) {
      return paths.some((path) => path.startsWith("backend/"));
    }
    return false;
  });
}

function frontendMethodology(): NonNullable<ArtifactSkillContract["methodology"]> {
  return {
    kind: "frontend",
    rules: ["Treat this match as a methodology guide, not a business file permission policy."],
    evidenceChecklist: ["Relevant code paths inspected"],
    riskChecklist: []
  };
}

function matchesGlob(path: string, glob: string): boolean {
  if (glob.endsWith("/**")) {
    return path.startsWith(glob.slice(0, -3));
  }
  if (glob.startsWith("**/")) {
    return path === glob.slice(3) || path.endsWith(`/${glob.slice(3)}`);
  }
  if (glob.includes("*")) {
    const pattern = glob
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*");
    return new RegExp(`^${pattern}$`).test(path);
  }
  return path === glob;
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
