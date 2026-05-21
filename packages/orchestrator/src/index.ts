import type { ArtifactKind, ArtifactRecord, ArtifactRecordMap, TaskStage } from "@vela/core";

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
  verifying: ["verified", "audit_passed", "failed", "cancelled"],
  verified: ["pr_ready", "verifying", "failed", "cancelled"],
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

const artifactOrder: readonly ArtifactKind[] = [
  "requirement",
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
