import { createHash } from "node:crypto";
import type { ArtifactRecord, DeliveryPlan, ExecutionContract, RequirementDsl, TaskRuntimeBinding } from "@vela/core";
import { matchSkill } from "@vela/skills";

export type BuildVelaExecutionContractInput = {
  taskId: string;
  binding: TaskRuntimeBinding;
  artifacts: {
    requirement: ArtifactRecord;
    dsl: ArtifactRecord;
    contextManifest: ArtifactRecord;
    plan: ArtifactRecord;
  };
  dsl?: RequirementDsl;
  deliveryPlan: DeliveryPlan;
};

export function buildVelaExecutionContract(input: BuildVelaExecutionContractInput): ExecutionContract {
  const matched = input.dsl ? matchSkill(input.dsl) : undefined;
  const executionPolicy = executionPolicyFromPlan(input.deliveryPlan);

  return {
    schemaVersion: "vela.execution.v1",
    taskId: input.taskId,
    worktreePath: input.binding.worktree.path,
    runtime: {
      kind: "opencode",
      bindingId: input.binding.id,
      worktreeId: input.binding.worktree.id,
      executionRunId: input.binding.runtime.currentExecutionRunId ?? "unknown",
      primarySessionRef: input.binding.runtime.primarySessionRef
    },
    runtimePolicy: {
      permissionMode: "accept_edits_with_escalation",
      subagentPolicy: "disabled",
      eventScope: "primary_session"
    },
    sourceArtifactVersions: {
      requirement: { id: input.artifacts.requirement.id, version: input.artifacts.requirement.version },
      dsl: { id: input.artifacts.dsl.id, version: input.artifacts.dsl.version },
      contextManifest: { id: input.artifacts.contextManifest.id, version: input.artifacts.contextManifest.version },
      plan: { id: input.artifacts.plan.id, version: input.artifacts.plan.version }
    },
    skillContract: {
      id: matched?.skill.id ?? "unknown",
      hash: `sha256:${hashText(stableJson(matched?.skill ?? executionPolicy))}`
    },
    requirementArtifactId: input.artifacts.requirement.id,
    dslArtifactId: input.artifacts.dsl.id,
    contextManifestArtifactId: input.artifacts.contextManifest.id,
    planArtifactId: input.artifacts.plan.id,
    executionPolicy,
    skillPolicy: executionPolicy,
    instructions: "Execute only the accepted delivery plan for this Vela task."
  };
}

function executionPolicyFromPlan(plan: DeliveryPlan): ExecutionContract["executionPolicy"] {
  const plannedFiles = plan.files
    .map((file) => ({
      path: file.trim(),
      operation: inferPlanFileOperation(file),
      reason: "Selected by the accepted Vela delivery plan."
    }))
    .filter((file) => file.path.length > 0);

  return {
    plannedFiles,
    safetyDenyGlobs: [
      ".git/**",
      "node_modules/**",
      "**/node_modules/**",
      "package-lock.json",
      "**/package-lock.json",
      "pnpm-lock.yaml",
      "**/pnpm-lock.yaml"
    ],
    requiresPlanRevisionWhen: [
      "touch_outside_planned_files",
      "add_dependency_or_lockfile",
      "modify_auth_or_security",
      "add_or_change_migration",
      "change_public_api_contract"
    ],
    maxUnplannedTestFiles: 2,
    source: "accepted_plan"
  };
}

function inferPlanFileOperation(path: string): ExecutionContract["executionPolicy"]["plannedFiles"][number]["operation"] {
  if (/\b(test|spec)\.[A-Za-z0-9]+$/.test(path) || path.includes("/tests/") || path.includes("__tests__/")) return "create";
  if (/migrations?\//i.test(path)) return "migration";
  if (path.startsWith("backend/")) return "inspect";
  if (/controllers|models|routes|services|components|src\//i.test(path)) return "modify";
  return "inspect";
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function stableJson(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJson(item));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entryValue]) => [key, sortJson(entryValue)])
    );
  }
  return value;
}
