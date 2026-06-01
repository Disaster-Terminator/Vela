export type OpenCodeStage = "context" | "task" | "execution";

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

const readOnlyRules: ReadonlyArray<PermissionRule> = Object.freeze([
  { permission: "read", pattern: "*", action: "allow" },
  { permission: "glob", pattern: "*", action: "allow" },
  { permission: "grep", pattern: "*", action: "allow" },
  { permission: "list", pattern: "*", action: "allow" },
  { permission: "lsp", pattern: "*", action: "allow" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "write", pattern: "*", action: "deny" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);

const planningRules: ReadonlyArray<PermissionRule> = Object.freeze([
  { permission: "read", pattern: "*", action: "allow" },
  { permission: "glob", pattern: "*", action: "allow" },
  { permission: "grep", pattern: "*", action: "allow" },
  { permission: "list", pattern: "*", action: "allow" },
  { permission: "lsp", pattern: "*", action: "allow" },
  { permission: "question", pattern: "*", action: "allow" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "write", pattern: "*", action: "deny" },
  { permission: "edit", pattern: ".vela/tasks/**", action: "allow" },
  { permission: "write", pattern: ".vela/tasks/**", action: "allow" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);

const executionRules: ReadonlyArray<PermissionRule> = Object.freeze([
  { permission: "edit", pattern: "*", action: "allow" },
  { permission: "write", pattern: "*", action: "allow" },
  { permission: "bash", pattern: "npm install*", action: "deny" },
  { permission: "bash", pattern: "npm i *", action: "deny" },
  { permission: "bash", pattern: "npm add *", action: "deny" },
  { permission: "bash", pattern: "pnpm install*", action: "deny" },
  { permission: "bash", pattern: "pnpm add *", action: "deny" },
  { permission: "bash", pattern: "npm run *", action: "allow" },
  { permission: "bash", pattern: "pnpm *", action: "allow" },
  { permission: "bash", pattern: "git status*", action: "allow" },
  { permission: "bash", pattern: "git diff*", action: "allow" },
  { permission: "bash", pattern: "git push*", action: "ask" },
  { permission: "bash", pattern: "rm *", action: "ask" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "todowrite", pattern: "*", action: "deny" }
]);

export const openCodePermissionProfiles: Readonly<Record<OpenCodeStage, OpenCodePermissionProfile>> = Object.freeze({
  context: Object.freeze({
    stage: "context",
    label: "Read-only context discovery",
    intent: "Let OpenCode inspect the task worktree without editing files, running shell commands, or spawning nested agents.",
    rules: readOnlyRules
  }),
  task: Object.freeze({
    stage: "task",
    label: "Single-agent Vela planning session",
    intent: "Let one OpenCode primary session inspect the worktree, ask questions, and write only Vela planning artifacts before user approval.",
    rules: planningRules
  }),
  execution: Object.freeze({
    stage: "execution",
    label: "Controlled worktree execution",
    intent: "Let OpenCode edit the task worktree, run known verification commands, and ask before risky shell operations.",
    rules: executionRules
  })
});

export function buildStagePermissionRules(stage: OpenCodeStage, options: { worktreePath?: string } = {}): PermissionRule[] {
  const rules = openCodePermissionProfiles[stage].rules.map((rule) => ({ ...rule }));
  if (stage !== "task") {
    return rules;
  }

  const worktreePath = options.worktreePath?.replace(/\/+$/g, "");
  if (!worktreePath) {
    return rules;
  }

  const artifactPattern = `${worktreePath}/.vela/tasks/**`;
  return [
    ...rules,
    { permission: "edit", pattern: artifactPattern, action: "allow" },
    { permission: "write", pattern: artifactPattern, action: "allow" },
    { permission: "external_directory", pattern: artifactPattern, action: "allow" }
  ];
}
