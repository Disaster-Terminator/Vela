import type { ChangeArtifact, DeliveryPlan, ExecutionPolicy, RequirementBoundaryClaim, VerifyReport } from "@vela/core";

export type DeliveryEvidenceIssueCode =
  | "missing_change_artifact"
  | "missing_verify_report"
  | "missing_behavior_test_change"
  | "required_verifier_failed"
  | "unplanned_production_file_changed"
  | "missing_claim_evidence";

export type DeliveryEvidenceIssue = {
  code: DeliveryEvidenceIssueCode;
  message: string;
  claimId?: string;
  file?: string;
};

export type DeliveryEvidenceStatus = "passed" | "needs_repair" | "needs_plan_revision" | "failed";

export type ValidateDeliveryEvidenceInput = {
  plan?: DeliveryPlan | null;
  executionPolicy?: ExecutionPolicy | null;
  requirementClaims?: RequirementBoundaryClaim[];
  change?: ChangeArtifact | null;
  verify?: VerifyReport | null;
};

export function validateDeliveryEvidence(input: ValidateDeliveryEvidenceInput): { status: DeliveryEvidenceStatus; issues: DeliveryEvidenceIssue[] } {
  const issues: DeliveryEvidenceIssue[] = [];
  if (!input.change) {
    issues.push({ code: "missing_change_artifact", message: "Execution must produce a change artifact." });
  }
  if (!input.verify) {
    issues.push({ code: "missing_verify_report", message: "Execution must produce a verify report." });
  }
  if (input.verify?.commands.some((command) => command.required !== false && command.status !== "passed")) {
    issues.push({ code: "required_verifier_failed", message: "Every required verifier command must pass." });
  }
  for (const file of findUnplannedProductionFiles(input.change, input.executionPolicy)) {
    issues.push({
      code: "unplanned_production_file_changed",
      file,
      message: `Changed production file ${file} is outside the accepted plan and requires plan revision.`
    });
  }
  if (input.plan && input.change && touchesProductionCode(input.change.filesChanged.map((file) => file.path)) && !hasTestChange(input.change)) {
    const text = [input.plan.goal, ...input.plan.steps, ...input.plan.risks].join("\n");
    if (!hasExplicitTestExemption(text)) {
      issues.push({
        code: "missing_behavior_test_change",
        message: "Production behavior changes must include a test file change or an explicit test-infrastructure exemption in the accepted plan."
      });
    }
  }
  for (const claim of input.requirementClaims ?? []) {
    if (!claimEvidenceSatisfiedByChange(claim, input.change)) {
      issues.push({
        code: "missing_claim_evidence",
        claimId: claim.id,
        message: `Execution evidence does not satisfy requirement claim ${claim.id}: ${claim.text}`
      });
    }
  }

  if (issues.length === 0) return { status: "passed", issues };
  if (issues.some((issue) => issue.code === "missing_change_artifact" || issue.code === "missing_verify_report")) {
    return { status: "failed", issues };
  }
  if (issues.some((issue) => issue.code === "unplanned_production_file_changed")) {
    return { status: "needs_plan_revision", issues };
  }
  return { status: "needs_repair", issues };
}

function findUnplannedProductionFiles(change?: ChangeArtifact | null, policy?: ExecutionPolicy | null): string[] {
  if (!change || !policy) return [];
  const planned = new Set(
    policy.plannedFiles.filter((file) => !["inspect", "verify-only"].includes(file.operation)).map((file) => file.path)
  );
  return change.filesChanged.map((file) => file.path).filter((file) => touchesProductionCode([file]) && !planned.has(file));
}

function touchesProductionCode(files: string[]): boolean {
  return files.some(
    (file) =>
      !file.startsWith(".vela/") &&
      !/\b(test|spec)\.[A-Za-z0-9]+$/.test(file) &&
      !file.includes("/tests/") &&
      !file.includes("__tests__/")
  );
}

function hasTestChange(change: ChangeArtifact): boolean {
  return change.filesChanged.some(
    (file) => /\b(test|spec)\.[A-Za-z0-9]+$/.test(file.path) || file.path.includes("/tests/") || file.path.includes("__tests__/")
  );
}

function hasExplicitTestExemption(text: string): boolean {
  return /测试基础设施豁免[:：].*(?:检查|尝试|入口|package\.json|npm|pnpm|vitest|jest|playwright)/i.test(text);
}

function claimEvidenceSatisfiedByChange(claim: RequirementBoundaryClaim, change?: ChangeArtifact | null): boolean {
  if (claim.strength !== "must") return true;
  if (!change) return false;
  if (claim.kind === "test_required") return hasTestChange(change);
  if (["backend_api", "persistence", "data_freshness"].includes(claim.kind)) {
    return change.filesChanged.some((file) => /^(backend|server|api|controllers|models|routes|migrations|db)\//i.test(file.path));
  }
  return true;
}
