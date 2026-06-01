import type { ArtifactKind, ArtifactRecord, ArtifactRecordMap, TaskStage } from "@vela/core";

export { buildVelaExecutionContract, type BuildVelaExecutionContractInput } from "./execution-contract.js";
export { buildRequirementBoundaryClaims } from "./requirement-claims.js";
export * from "./delivery-evidence.js";
export {
  validateVelaPlanQuality,
  type PlanQualityIssue,
  type PlanQualityIssueCode,
  type PlanQualityResult,
  type ValidateVelaPlanQualityInput
} from "./plan-quality.js";
export {
  buildVelaClarificationQuestions,
  buildVelaPlanningArtifactsFromWorktree,
  buildVelaSkillMatchPacket,
  type BuildVelaPlanningArtifactsInput,
  type VelaPlanningArtifacts,
  type VelaSkillMatchPacket
} from "./planning-artifacts.js";

export const orchestratorPackageName = "@vela/orchestrator";

export type TaskState = {
  taskId: string;
  stage: TaskStage;
  artifacts: ArtifactRecordMap;
};

export function createInitialTaskState(taskId: string): TaskState {
  return {
    taskId,
    stage: "created",
    artifacts: {}
  };
}

const allowedTransitions: Readonly<Record<TaskStage, readonly TaskStage[]>> = {
  created: ["clarifying", "failed", "cancelled"],
  clarifying: ["requirement_ready", "failed", "cancelled"],
  requirement_ready: ["dsl_ready", "clarifying", "failed", "cancelled"],
  dsl_ready: ["skill_matched", "requirement_ready", "failed", "cancelled"],
  skill_matched: ["context_ready", "dsl_ready", "failed", "cancelled"],
  context_ready: ["plan_ready", "skill_matched", "failed", "cancelled"],
  plan_ready: ["waiting_user", "context_ready", "failed", "cancelled"],
  waiting_user: ["executing", "plan_ready", "failed", "cancelled"],
  executing: ["waiting_permission", "diff_ready", "failed", "cancelled"],
  waiting_permission: ["executing", "failed", "cancelled"],
  diff_ready: ["auditing", "executing", "failed", "cancelled"],
  auditing: ["audit_passed", "diff_ready", "failed", "cancelled"],
  audit_passed: ["verifying", "auditing", "failed", "cancelled"],
  verifying: ["verified", "audit_passed", "needs_repair", "needs_plan_revision", "failed", "cancelled"],
  verified: ["pr_ready", "needs_repair", "needs_plan_revision", "verifying", "failed", "cancelled"],
  needs_repair: ["executing", "failed", "cancelled"],
  needs_plan_revision: ["waiting_user", "failed", "cancelled"],
  pr_ready: ["pr_created", "verified", "failed", "cancelled"],
  pr_created: [],
  failed: ["executing"],
  cancelled: []
};

export function transitionTaskStage(state: TaskState, nextStage: TaskStage): TaskState {
  const allowed = allowedTransitions[state.stage] ?? [];
  if (!allowed.includes(nextStage)) {
    throw new Error(`Illegal stage transition: ${state.stage} -> ${nextStage}`);
  }

  return {
    ...state,
    stage: nextStage
  };
}

export type TaskCommand =
  | { type: "accept_plan" }
  | { type: "abort_execution" }
  | { type: "retry_from_failed" }
  | { type: "resolve_permission" }
  | { type: "create_pr" };

const commandTargets: Readonly<Record<TaskCommand["type"], TaskStage>> = {
  accept_plan: "executing",
  abort_execution: "cancelled",
  retry_from_failed: "executing",
  resolve_permission: "executing",
  create_pr: "pr_created"
};

const commandSources: Readonly<Record<TaskCommand["type"], readonly TaskStage[]>> = {
  accept_plan: ["waiting_user"],
  abort_execution: ["executing", "waiting_permission"],
  retry_from_failed: ["failed"],
  resolve_permission: ["waiting_permission"],
  create_pr: ["pr_ready"]
};

export class IllegalTaskCommandError extends Error {
  readonly code = "precondition_failed";

  constructor(
    readonly command: TaskCommand["type"],
    readonly stage: TaskStage
  ) {
    super(`Illegal task command: ${command} from ${stage}`);
    this.name = "IllegalTaskCommandError";
  }
}

export function executeTaskCommand(state: TaskState, command: TaskCommand): TaskState {
  if (!commandSources[command.type].includes(state.stage)) {
    throw new IllegalTaskCommandError(command.type, state.stage);
  }

  const target = commandTargets[command.type];
  try {
    return transitionTaskStage(state, target);
  } catch {
    throw new IllegalTaskCommandError(command.type, state.stage);
  }
}

const artifactOrder: readonly ArtifactKind[] = [
  "requirement",
  "requirement_boundary_claims",
  "dsl",
  "skill_match",
  "context_manifest",
  "delivery_plan",
  "opencode_execution",
  "change_artifact",
  "verify_report",
  "pr_artifact"
];

export function recordArtifact(state: TaskState, artifact: ArtifactRecord): TaskState {
  const artifacts: ArtifactRecordMap = { ...state.artifacts };
  const existing = artifacts[artifact.kind];
  const isNewerVersion = existing !== undefined && artifact.version > existing.version;

  artifacts[artifact.kind] = artifact;

  if (isNewerVersion) {
    markDownstreamStale(artifacts, artifact.kind);
  }

  return {
    ...state,
    artifacts
  };
}

function markDownstreamStale(artifacts: ArtifactRecordMap, changedKind: ArtifactKind): void {
  const changedIndex = artifactOrder.indexOf(changedKind);
  for (const downstreamKind of artifactOrder.slice(changedIndex + 1)) {
    const downstream = artifacts[downstreamKind];
    if (downstream !== undefined) {
      artifacts[downstreamKind] = { ...downstream, status: "stale" };
    }
  }
}
