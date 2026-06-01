import { RequirementDslSchema, VerifyCommandSpecSchema, type RequirementDsl } from "@vela/core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { z } from "zod";

export const skillsPackageName = "@vela/skills";

const LayerSchema = z.enum(["frontend", "backend", "db", "test"]);
const PlanLayerSchema = z.enum(["frontend", "backend", "db", "test", "repo"]);
const ClarificationSlotSchema = z.object({
  name: z.string().min(1),
  header: z.string().min(1).optional(),
  question: z.string().min(1),
  required: z.boolean(),
  defaultValue: z.unknown().optional(),
  options: z
    .array(
      z.object({
        label: z.string().min(1),
        description: z.string().optional(),
        recommended: z.boolean().optional()
      })
    )
    .optional(),
  multiple: z.boolean().optional(),
  custom: z.boolean().optional()
});

export const SkillDefinitionSchema = z.object({
  id: z.string().min(1),
  schemaVersion: z.literal("vela.skill.v1"),
  version: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  match: z.object({
    intents: z.array(z.string()).min(1),
    entities: z.array(z.string()).min(1),
    layers: z.array(LayerSchema).min(1),
    examples: z.array(z.string()).min(1),
    keywords: z.array(z.string()).optional()
  }),
  clarificationSlots: z.array(ClarificationSlotSchema),
  dslSchema: z.object({
    schemaVersion: z.literal("vela.dsl.v1"),
    jsonSchema: z.record(z.unknown())
  }),
  contextStrategy: z.object({
    likelyFileGlobs: z.array(z.string()).min(1),
    symbolHints: z.array(z.string()),
    routeHints: z.array(z.string()).optional(),
    searchTerms: z.array(z.string()).optional(),
    excludeGlobs: z.array(z.string()).optional(),
    evidenceRequired: z.boolean()
  }),
  planTemplate: z.array(
    z.object({
      title: z.string().min(1),
      layer: PlanLayerSchema,
      fileRoles: z.array(z.string())
    })
  ),
  methodology: z.object({
    kind: z.enum(["general", "frontend", "backend", "fullstack", "test"]),
    rules: z.array(z.string().min(1)).min(1),
    evidenceChecklist: z.array(z.string().min(1)).min(1),
    riskChecklist: z.array(z.string().min(1)).default([])
  }),
  verify: z.object({
    commands: z.array(VerifyCommandSpecSchema).min(1),
    expectedSignals: z.array(z.string()).optional()
  }),
  runtimeInstructions: z.string().min(1).optional()
});

export type SkillDefinition = z.infer<typeof SkillDefinitionSchema>;

export type SkillMatch = {
  skill: SkillDefinition;
  score: number;
  reasons: string[];
};

const commonFrontendVerify = {
  commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }],
  expectedSignals: ["tests pass", "frontend build passes"]
};

const commonFullStackVerify = {
  commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }],
  expectedSignals: ["root tests attempted when configured", "frontend build passes"]
};

const frontendMethodology = {
  kind: "frontend" as const,
  rules: [
    "Treat this match as a workflow guide, not a file permission policy.",
    "Inspect repository code before deciding which layers need changes.",
    "Put every implementation file and behavior-test file in the accepted plan before execution."
  ],
  evidenceChecklist: ["Relevant route/controller/component files inspected", "Demand-level behavior test planned", "Verifier command planned"],
  riskChecklist: ["Early DSL classification may understate the implementation scope"]
};

const fullStackMethodology = {
  kind: "fullstack" as const,
  rules: [
    "Treat this match as a workflow guide, not a file permission policy.",
    "Inspect repository code before deciding which layers need changes.",
    "Put every implementation file and behavior-test file in the accepted plan before execution."
  ],
  evidenceChecklist: ["Relevant route/controller/component files inspected", "Demand-level behavior test planned", "Verifier command planned"],
  riskChecklist: ["Early DSL classification may understate the implementation scope"]
};

const frontendExistingFieldMethodology = {
  kind: "frontend" as const,
  rules: [
    "Treat this match as an initial hypothesis; inspect the actual API and backend update path before deciding scope.",
    "If the user asks for a backend/API/data guarantee, include backend context evidence or ask a blocking clarification.",
    "Do not infer that backend files are forbidden from this methodology."
  ],
  evidenceChecklist: [
    "Article detail component flow inspected",
    "API response field flow inspected",
    "Behavior-level test or explicit test-infrastructure exemption recorded"
  ],
  riskChecklist: ["Existing API field may not be refreshed by the backend path the user cares about"]
};

const dslJsonSchema = { type: "object", required: RequirementDslSchema.keyof().options };

const bundledSkillPackagesRoot = new URL("../registry/", import.meta.url);
const bundledP0SkillIds = [
  "frontend-display-derived-field",
  "frontend-display-existing-api-field",
  "frontend-highlight-list-items",
  "frontend-add-tab",
  "article-persisted-field",
  "backend-comment-reactions"
];

export type SkillPackageLoadOptions = {
  rootUrl?: URL;
};

export function loadSkillPackages(options: SkillPackageLoadOptions = {}): SkillDefinition[] {
  const root = options.rootUrl ?? bundledSkillPackagesRoot;
  if (!existsSync(root)) {
    return [];
  }

  const packageNames = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => skillPackageOrder(left) - skillPackageOrder(right) || left.localeCompare(right));

  return packageNames.map((name) => loadSkillPackage(new URL(`${name}/`, root)));
}

export function loadSkillPackage(packageUrl: URL): SkillDefinition {
  const contract = JSON.parse(readFileSync(new URL("contract.json", packageUrl), "utf8")) as unknown;
  const runtimeInstructionsUrl = new URL("SKILL.md", packageUrl);
  const runtimeInstructions = existsSync(runtimeInstructionsUrl) ? readFileSync(runtimeInstructionsUrl, "utf8").trim() : undefined;
  if (!isRecord(contract)) {
    throw new Error(`Skill contract must be a JSON object: ${packageUrl.href}`);
  }
  return SkillDefinitionSchema.parse({ ...contract, runtimeInstructions });
}

function skillPackageOrder(id: string): number {
  const index = bundledP0SkillIds.indexOf(id);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const fallbackP0Skills = [
  {
    id: "frontend-display-derived-field",
    schemaVersion: "vela.skill.v1",
    version: "0.1.0",
    name: "Frontend display derived field",
    description: "Display derived metadata on an existing frontend surface without backend persistence.",
    match: {
      intents: ["frontend.display_derived_field", "frontend.add_field"],
      entities: ["Article"],
      layers: ["frontend"],
      examples: ["文章详情页新增字数统计", "展示预计阅读时间"],
      keywords: ["字数", "阅读时间", "derived", "Article.body"]
    },
    clarificationSlots: [
      {
        name: "placement",
        question: "派生信息应该展示在页面的哪个位置？",
        required: true,
        defaultValue: "正文下方"
      },
      {
        name: "readingSpeedWpm",
        question: "预计阅读时间按每分钟多少字计算？",
        required: false,
        defaultValue: 200
      },
      {
        name: "emptyBodyBehavior",
        question: "正文为空时应该如何展示字数和预计阅读时间？",
        required: true,
        defaultValue: "显示 0 字，预计 0 分钟"
      }
    ],
    dslSchema: { schemaVersion: "vela.dsl.v1", jsonSchema: dslJsonSchema },
    contextStrategy: {
      likelyFileGlobs: ["frontend/src/routes/Article/**", "frontend/src/components/Article*/**"],
      symbolHints: ["Article", "Article.body"],
      routeHints: ["/article/:slug"],
      searchTerms: ["body", "Article", "article detail"],
      excludeGlobs: ["backend/**", "frontend/package.json"],
      evidenceRequired: true
    },
    planTemplate: [
      {
        title: "Locate the Article detail body rendering surface",
        layer: "frontend",
        fileRoles: ["article_detail"]
      },
      {
        title: "Render derived reading metadata without persistence",
        layer: "frontend",
        fileRoles: ["article_detail"]
      }
    ],
    methodology: frontendMethodology,
    verify: commonFrontendVerify
  },
  {
    id: "frontend-display-existing-api-field",
    schemaVersion: "vela.skill.v1",
    version: "0.1.0",
    name: "Frontend display existing API field",
    description: "Display an existing Article API response field on an existing frontend surface without backend or persistence changes.",
    match: {
      intents: ["frontend.display_existing_api_field"],
      entities: ["Article"],
      layers: ["frontend"],
      examples: ["文章详情页展示最后编辑时间", "展示 updatedAt"],
      keywords: ["updatedAt", "最后编辑", "last edited", "existing API field"]
    },
    clarificationSlots: [],
    dslSchema: { schemaVersion: "vela.dsl.v1", jsonSchema: dslJsonSchema },
    contextStrategy: {
      likelyFileGlobs: ["frontend/src/routes/Article/**", "frontend/src/components/Article*/**", "frontend/src/helpers/**"],
      symbolHints: ["Article", "ArticleMeta", "updatedAt"],
      routeHints: ["/article/:slug"],
      searchTerms: ["updatedAt", "createdAt", "ArticleMeta", "dateFormatter"],
      excludeGlobs: ["backend/**", "frontend/package.json"],
      evidenceRequired: true
    },
    planTemplate: [
      {
        title: "Locate the Article detail metadata rendering surface and existing API field flow",
        layer: "frontend",
        fileRoles: ["article_detail", "article_meta"]
      },
      {
        title: "Render the existing API field without adding backend persistence or fake data",
        layer: "frontend",
        fileRoles: ["article_meta"]
      }
    ],
    methodology: frontendExistingFieldMethodology,
    verify: commonFrontendVerify
  },
  {
    id: "frontend-highlight-list-items",
    schemaVersion: "vela.skill.v1",
    version: "0.1.0",
    name: "Frontend highlight list items",
    description: "Add visual emphasis to a deterministic subset of existing frontend list items.",
    match: {
      intents: ["frontend.highlight_list_items"],
      entities: ["Tag", "List"],
      layers: ["frontend"],
      examples: ["Popular Tags 侧边栏前 5 个打标"],
      keywords: ["Popular Tags", "前 5", "highlight", "tag"]
    },
    clarificationSlots: [
      {
        name: "highlightCount",
        question: "需要突出显示列表中的前几个项目？",
        required: true,
        defaultValue: 5
      },
      {
        name: "highlightStyle",
        question: "突出显示应该使用什么视觉语义？",
        required: true,
        defaultValue: "badge"
      }
    ],
    dslSchema: { schemaVersion: "vela.dsl.v1", jsonSchema: dslJsonSchema },
    contextStrategy: {
      likelyFileGlobs: ["frontend/src/components/PopularTags/**", "frontend/src/services/getTags.js"],
      symbolHints: ["PopularTags", "TagButton"],
      searchTerms: ["Popular Tags", "getTags", "TagButton"],
      excludeGlobs: ["backend/**"],
      evidenceRequired: true
    },
    planTemplate: [
      {
        title: "Locate Popular Tags list rendering",
        layer: "frontend",
        fileRoles: ["popular_tags"]
      },
      {
        title: "Apply deterministic visual state to the first items",
        layer: "frontend",
        fileRoles: ["tag_item"]
      }
    ],
    methodology: frontendMethodology,
    verify: commonFrontendVerify
  },
  {
    id: "frontend-add-tab",
    schemaVersion: "vela.skill.v1",
    version: "0.1.0",
    name: "Frontend add tab",
    description: "Add a frontend-only tab to an existing tabbed page using available data.",
    match: {
      intents: ["frontend.add_tab"],
      entities: ["User", "Profile"],
      layers: ["frontend"],
      examples: ["个人主页新增 About Me Tab"],
      keywords: ["About Me", "Tab", "Profile", "User.bio"]
    },
    clarificationSlots: [
      {
        name: "tabLabel",
        question: "新增 Tab 的展示名称是什么？",
        required: true,
        defaultValue: "About Me"
      },
      {
        name: "emptyState",
        question: "用户简介为空时展示什么空状态？",
        required: true,
        defaultValue: "No bio yet."
      }
    ],
    dslSchema: { schemaVersion: "vela.dsl.v1", jsonSchema: dslJsonSchema },
    contextStrategy: {
      likelyFileGlobs: ["frontend/src/routes/Profile/**"],
      symbolHints: ["Profile", "User.bio"],
      routeHints: ["/profile/:username"],
      searchTerms: ["My Articles", "Favorited Articles", "bio"],
      excludeGlobs: ["backend/**"],
      evidenceRequired: true
    },
    planTemplate: [
      {
        title: "Locate Profile tab navigation",
        layer: "frontend",
        fileRoles: ["profile_page"]
      },
      {
        title: "Add About Me tab backed by User.bio",
        layer: "frontend",
        fileRoles: ["profile_tab"]
      }
    ],
    methodology: frontendMethodology,
    verify: commonFrontendVerify
  },
  {
    id: "article-persisted-field",
    schemaVersion: "vela.skill.v1",
    version: "0.1.0",
    name: "Article persisted field",
    description: "Add a persisted Article field across the Conduit backend model, database migration, article API, editor form, preview card, and detail page.",
    match: {
      intents: ["article.add_persisted_field"],
      entities: ["Article"],
      layers: ["backend", "db", "frontend"],
      examples: ["Article 模型新增 coverImage 字段", "文章新增持久化封面图 URL"],
      keywords: ["Article", "coverImage", "封面图", "字段", "persisted"]
    },
    clarificationSlots: [],
    dslSchema: { schemaVersion: "vela.dsl.v1", jsonSchema: dslJsonSchema },
    contextStrategy: {
      likelyFileGlobs: [
        "backend/models/Article.js",
        "backend/controllers/articles.js",
        "backend/migrations/*article*.js",
        "frontend/src/services/setArticle.js",
        "frontend/src/components/ArticleEditorForm/ArticleEditorForm.jsx",
        "frontend/src/components/ArticlesPreview/ArticlesPreview.jsx",
        "frontend/src/routes/Article/Article.jsx"
      ],
      symbolHints: ["Article", "createArticle", "updateArticle", "ArticleEditorForm", "ArticlesPreview"],
      routeHints: ["/api/articles", "/article/:slug"],
      searchTerms: ["Article", "title", "description", "body", "tagList", "coverImage"],
      excludeGlobs: ["node_modules/**", "package.json", "package-lock.json", "frontend/package.json", "backend/package.json"],
      evidenceRequired: true
    },
    planTemplate: [
      {
        title: "Locate Article model, migration, and article controller ownership",
        layer: "backend",
        fileRoles: ["article_model", "article_migration", "article_controller"]
      },
      {
        title: "Persist the new Article field through backend create and update flows",
        layer: "db",
        fileRoles: ["article_model", "article_migration"]
      },
      {
        title: "Pass the persisted Article field through the editor form and service payload",
        layer: "frontend",
        fileRoles: ["article_editor", "article_service"]
      },
      {
        title: "Render the persisted Article field on preview and detail surfaces",
        layer: "frontend",
        fileRoles: ["article_preview", "article_detail"]
      }
    ],
    methodology: fullStackMethodology,
    verify: commonFullStackVerify
  },
  {
    id: "backend-comment-reactions",
    schemaVersion: "vela.skill.v1",
    version: "0.1.0",
    name: "Backend comment reactions",
    description: "Add persisted comment-level reaction state across Conduit backend, database model, API route, and frontend comment display.",
    match: {
      intents: ["backend.add_comment_reaction"],
      entities: ["Comment"],
      layers: ["backend", "db", "frontend"],
      examples: ["评论支持点赞", "给评论增加 like count", "comment likes"],
      keywords: ["comment", "comments", "like", "likes", "reaction", "评论", "点赞"]
    },
    clarificationSlots: [
      {
        name: "reactionType",
        question: "评论需要支持哪种互动？",
        required: true,
        defaultValue: "like"
      },
      {
        name: "authRequired",
        question: "点赞评论是否需要登录？",
        required: true,
        defaultValue: "需要登录"
      }
    ],
    dslSchema: { schemaVersion: "vela.dsl.v1", jsonSchema: dslJsonSchema },
    contextStrategy: {
      likelyFileGlobs: [
        "backend/controllers/comments.js",
        "backend/routes/articles/comments.js",
        "backend/models/Comment.js",
        "backend/migrations/20220129141319-create-comment.js",
        "frontend/src/components/CommentList/CommentList.jsx",
        "frontend/src/services/getComments.js"
      ],
      symbolHints: ["Comment", "allComments", "createComment", "deleteComment", "CommentList"],
      routeHints: ["/api/articles/:slug/comments"],
      searchTerms: ["comments", "commentId", "Comment", "deleteComment"],
      excludeGlobs: ["node_modules/**", "package-lock.json"],
      evidenceRequired: true
    },
    planTemplate: [
      {
        title: "Locate existing comment API, model, and route ownership",
        layer: "backend",
        fileRoles: ["comment_controller", "comment_route"]
      },
      {
        title: "Extend persisted comment reaction state without fake client data",
        layer: "db",
        fileRoles: ["comment_model", "comment_migration"]
      },
      {
        title: "Expose comment reaction fields through the existing comments response",
        layer: "backend",
        fileRoles: ["comment_controller"]
      },
      {
        title: "Render and update comment reaction state in the comment list UI",
        layer: "frontend",
        fileRoles: ["comment_list", "comment_service"]
      }
    ],
    methodology: fullStackMethodology,
    verify: commonFullStackVerify
  }
] satisfies SkillDefinition[];

export function getP0Skills(): SkillDefinition[] {
  const packageSkills = loadSkillPackages();
  if (packageSkills.length > 0) {
    return packageSkills;
  }
  return fallbackP0Skills.map((skill) => SkillDefinitionSchema.parse(skill));
}

export function matchSkill(dsl: RequirementDsl, skills: SkillDefinition[] = getP0Skills()): SkillMatch {
  const parsedDsl = RequirementDslSchema.parse(dsl);
  const matches = skills
    .map((skill) => scoreSkill(skill, parsedDsl))
    .filter(isViableSkillMatch)
    .sort((left, right) => right.score - left.score);

  const best = matches[0];
  if (!best) {
    throw new Error(`No matching skill for intent ${parsedDsl.intent}`);
  }

  return best;
}

function isViableSkillMatch(match: SkillMatch): boolean {
  return match.reasons.some((reason) => reason.startsWith("intent:")) && match.reasons.some((reason) => reason.startsWith("entity:"));
}

function scoreSkill(skill: SkillDefinition, dsl: RequirementDsl): SkillMatch {
  const reasons: string[] = [];
  let score = 0;

  if (skill.match.intents.includes(dsl.intent)) {
    score += 10;
    reasons.push(`intent:${dsl.intent}`);
  }

  if (skill.match.entities.includes(dsl.entity)) {
    score += 4;
    reasons.push(`entity:${dsl.entity}`);
  }

  const matchedLayers = dsl.layers.filter((layer) => skill.match.layers.includes(layer));
  if (matchedLayers.length > 0) {
    score += matchedLayers.length * 2;
    reasons.push(`layers:${matchedLayers.join(",")}`);
  }

  const surfaceText = dsl.surfaces.map((surface) => `${surface.kind} ${surface.route ?? ""} ${surface.componentHint ?? ""}`).join(" ");
  for (const keyword of skill.match.keywords ?? []) {
    if (surfaceText.toLowerCase().includes(keyword.toLowerCase())) {
      score += 1;
      reasons.push(`keyword:${keyword}`);
    }
  }

  return { skill, score, reasons };
}
