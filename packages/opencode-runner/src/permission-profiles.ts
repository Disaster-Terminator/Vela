import { resolve } from "node:path";
import { VELA_EXPLORER_AGENT, VELA_REVIEWER_AGENT } from "./workflow-ids.js";

export type OpenCodeStage = "planning" | "execution";
export type OpenCodePermissionMode = "pilot" | "legacy_planning";

export type PermissionAction = "allow" | "deny" | "ask";

export type PermissionRule = {
  permission: string;
  pattern: string;
  action: PermissionAction;
};

export type OpenCodePermissionProfile = {
  mode: OpenCodePermissionMode;
  label: string;
  intent: string;
  rules: ReadonlyArray<PermissionRule>;
};

const legacyPlanningRules: ReadonlyArray<PermissionRule> = Object.freeze([
  { permission: "read", pattern: "*", action: "allow" },
  { permission: "glob", pattern: "*", action: "allow" },
  { permission: "grep", pattern: "*", action: "allow" },
  { permission: "list", pattern: "*", action: "allow" },
  { permission: "lsp", pattern: "*", action: "allow" },
  { permission: "question", pattern: "*", action: "allow" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "write", pattern: "*", action: "deny" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);

const pilotRules: ReadonlyArray<PermissionRule> = Object.freeze([
  { permission: "question", pattern: "*", action: "allow" },
  { permission: "edit", pattern: "*", action: "allow" },
  { permission: "write", pattern: "*", action: "allow" },
  { permission: "bash", pattern: "npm install*", action: "ask" },
  { permission: "bash", pattern: "npm i *", action: "ask" },
  { permission: "bash", pattern: "npm add *", action: "ask" },
  { permission: "bash", pattern: "pnpm install*", action: "ask" },
  { permission: "bash", pattern: "pnpm add *", action: "ask" },
  { permission: "bash", pattern: "npm run *", action: "allow" },
  { permission: "bash", pattern: "pnpm *", action: "allow" },
  { permission: "bash", pattern: "git status*", action: "allow" },
  { permission: "bash", pattern: "git diff*", action: "allow" },
  { permission: "bash", pattern: "git push*", action: "ask" },
  { permission: "bash", pattern: "rm *", action: "ask" },
  { permission: "external_directory", pattern: "/tmp/opencode/**", action: "allow" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "task", pattern: VELA_EXPLORER_AGENT, action: "allow" },
  { permission: "task", pattern: VELA_REVIEWER_AGENT, action: "allow" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);

export const openCodePermissionProfiles: Readonly<Record<OpenCodePermissionMode, OpenCodePermissionProfile>> = Object.freeze({
  pilot: Object.freeze({
    mode: "pilot",
    label: "Vela Pilot",
    intent: "Let one OpenCode Pilot individual inspect, edit, verify, commit locally, and ask before risky shell operations throughout one task lineage.",
    rules: pilotRules
  }),
  legacy_planning: Object.freeze({
    mode: "legacy_planning",
    label: "Legacy Vela planner",
    intent: "Compatibility mode for the old separate planner profile; not the default Pilot path.",
    rules: legacyPlanningRules
  })
});

export function buildPilotPermissionRules(): PermissionRule[] {
  return openCodePermissionProfiles.pilot.rules.map((rule) => ({ ...rule }));
}

export function buildLegacyPlanningPermissionRules(options: { worktreePath?: string; taskId?: string } = {}): PermissionRule[] {
  const rules = openCodePermissionProfiles.legacy_planning.rules.map((rule) => ({ ...rule }));
  const worktreePath = options.worktreePath?.replace(/\/+$/g, "");
  const taskId = options.taskId?.trim();
  if (!worktreePath || !taskId) {
    return rules;
  }

  const artifactPattern = resolve(worktreePath, ".vela", "plan.md");
  const relativeArtifactPattern = ".vela/plan.md";
  return [
    ...rules,
    { permission: "edit", pattern: artifactPattern, action: "allow" },
    { permission: "write", pattern: artifactPattern, action: "allow" },
    { permission: "edit", pattern: relativeArtifactPattern, action: "allow" },
    { permission: "write", pattern: relativeArtifactPattern, action: "allow" }
  ];
}

export function buildStagePermissionRules(stage: OpenCodeStage, options: { worktreePath?: string; taskId?: string } = {}): PermissionRule[] {
  return stage === "planning" ? buildLegacyPlanningPermissionRules(options) : buildPilotPermissionRules();
}
