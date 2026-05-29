import { createHash } from "node:crypto";
import type { ArtifactRecord, ExecutionContract, RequirementDsl, TaskRuntimeBinding } from "@vela/core";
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
};

export function buildVelaExecutionContract(input: BuildVelaExecutionContractInput): ExecutionContract {
  const matched = input.dsl ? matchSkill(input.dsl) : undefined;
  const skillPolicy = matched
    ? {
        allowedFileGlobs: matched.skill.changePolicy.allowedFileGlobs,
        forbiddenFileGlobs: matched.skill.changePolicy.forbiddenFileGlobs,
        maxFilesChanged: matched.skill.changePolicy.maxFilesChanged,
        requireHumanApprovalWhen: matched.skill.changePolicy.requireHumanApprovalWhen
      }
    : {
        allowedFileGlobs: ["frontend/**"],
        forbiddenFileGlobs: ["backend/**", "**/package-lock.json", "**/pnpm-lock.yaml"],
        maxFilesChanged: 4
      };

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
      hash: `sha256:${hashText(stableJson(matched?.skill ?? skillPolicy))}`
    },
    requirementArtifactId: input.artifacts.requirement.id,
    dslArtifactId: input.artifacts.dsl.id,
    contextManifestArtifactId: input.artifacts.contextManifest.id,
    planArtifactId: input.artifacts.plan.id,
    skillPolicy,
    instructions: "Execute only the accepted delivery plan for this Vela task."
  };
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
