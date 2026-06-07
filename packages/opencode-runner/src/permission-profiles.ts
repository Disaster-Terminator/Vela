import { resolve } from "node:path";

export type OpenCodeStage = "planning" | "execution";

export type PermissionAction = "allow" | "deny" | "ask";

export type PermissionRule = {
  permission: string;
  pattern: string;
  action: PermissionAction;
};

export type OpenCodePermissionProfile = {
  stage: OpenCodeStage;
  label: string;
  intent: string;
  rules: ReadonlyArray<PermissionRule>;
};

const planningRules: ReadonlyArray<PermissionRule> = Object.freeze([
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

const executionRules: ReadonlyArray<PermissionRule> = Object.freeze([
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
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);

export const openCodePermissionProfiles: Readonly<Record<OpenCodeStage, OpenCodePermissionProfile>> = Object.freeze({
  planning: Object.freeze({
    stage: "planning",
    label: "Vela planner",
    intent: "Let one OpenCode planner session inspect the worktree, ask questions, and write only the current task plan before user approval.",
    rules: planningRules
  }),
  execution: Object.freeze({
    stage: "execution",
    label: "Controlled worktree execution",
    intent: "Let OpenCode edit the task worktree, run known verification commands, and ask before risky shell operations.",
    rules: executionRules
  })
});

export function buildStagePermissionRules(stage: OpenCodeStage, options: { worktreePath?: string; taskId?: string } = {}): PermissionRule[] {
  const rules = openCodePermissionProfiles[stage].rules.map((rule) => ({ ...rule }));
  if (stage !== "planning") {
    return rules;
  }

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
