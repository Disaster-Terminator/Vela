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
  changePolicy: z.object({
    allowedFileGlobs: z.array(z.string()).min(1),
    forbiddenFileGlobs: z.array(z.string()),
    maxFilesChanged: z.number().int().positive(),
    requireHumanApprovalWhen: z.array(z.string()).optional()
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

const dslJsonSchema = { type: "object", required: RequirementDslSchema.keyof().options };

const bundledSkillPackagesRoot = new URL("../registry/", import.meta.url);
const bundledP0SkillIds = ["frontend-display-derived-field", "frontend-highlight-list-items", "frontend-add-tab"];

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
      intents: ["frontend.display_derived_field"],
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
    changePolicy: {
      allowedFileGlobs: ["frontend/src/**"],
      forbiddenFileGlobs: ["backend/**", "migrations/**", "package.json", "package-lock.json"],
      maxFilesChanged: 4,
      requireHumanApprovalWhen: ["backend file touched", "package manifest touched"]
    },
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
    changePolicy: {
      allowedFileGlobs: ["frontend/src/**"],
      forbiddenFileGlobs: ["backend/**", "migrations/**", "package.json", "package-lock.json"],
      maxFilesChanged: 4,
      requireHumanApprovalWhen: ["API sorting semantics changed"]
    },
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
    changePolicy: {
      allowedFileGlobs: ["frontend/src/**"],
      forbiddenFileGlobs: ["backend/**", "migrations/**", "package.json", "package-lock.json"],
      maxFilesChanged: 5,
      requireHumanApprovalWhen: ["backend user model changed"]
    },
    verify: commonFrontendVerify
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
    .filter((match) => match.score > 0)
    .sort((left, right) => right.score - left.score);

  const best = matches[0];
  if (!best) {
    throw new Error(`No matching skill for intent ${parsedDsl.intent}`);
  }

  return best;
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
