import type { ContextManifest, DeliveryPlan, RequirementBoundaryClaim, RequirementDsl } from "@vela/core";

export type PlanQualityIssueCode =
  | "missing_plan"
  | "missing_target_files"
  | "missing_context_evidence"
  | "missing_acceptance_criteria"
  | "missing_verify_commands"
  | "missing_behavior_test_contract"
  | "missing_behavior_test_evidence"
  | "missing_requirement_boundary_evidence"
  | "missing_claim_evidence"
  | "unconfirmed_product_assumption"
  | "internal_prompt_leak"
  | "non_concrete_target_file";

export type PlanQualityIssue = {
  code: PlanQualityIssueCode;
  message: string;
};

export type PlanQualityResult = {
  status: "passed" | "failed";
  issues: PlanQualityIssue[];
};

export type ValidateVelaPlanQualityInput = {
  plan?: DeliveryPlan | null;
  dsl?: RequirementDsl | null;
  contextManifest?: ContextManifest | null;
  requirementClaims?: RequirementBoundaryClaim[] | null;
};

const internalPromptLeakPatterns = [
  /\byou are\b/i,
  /\bsystem prompt\b/i,
  /\bdeveloper message\b/i,
  /\binternal prompt\b/i,
  /\braw prompt\b/i,
  /\bexecute only the accepted delivery plan\b/i,
  /\bdelivery plan:\s*\{/i,
  /你是一个.*(agent|助手|代码|开发)/i
];

export function validateVelaPlanQuality(input: ValidateVelaPlanQualityInput): PlanQualityResult {
  const issues: PlanQualityIssue[] = [];
  const plan = input.plan;

  if (!plan) {
    issues.push({ code: "missing_plan", message: "Delivery plan artifact is required before execution." });
    return result(issues);
  }

  if (plan.files.length === 0) {
    issues.push({ code: "missing_target_files", message: "Delivery plan must name at least one target file." });
  }

  for (const file of plan.files) {
    if (isNonConcreteTargetFile(file)) {
      issues.push({ code: "non_concrete_target_file", message: `Delivery plan target is not a concrete workspace file: ${file}` });
    }
  }

  const contextFiles = new Set(input.contextManifest?.files.map((file) => file.path) ?? []);
  const hasContextEvidence = contextFiles.size > 0 && plan.files.every((file) => contextFiles.has(file));
  if (!hasContextEvidence) {
    issues.push({ code: "missing_context_evidence", message: "Every delivery plan target file must be backed by selected context evidence." });
  }

  if (!input.dsl?.acceptanceCriteria.length) {
    issues.push({ code: "missing_acceptance_criteria", message: "Requirement DSL acceptance criteria are required before execution." });
  }

  if (plan.verifyCommands.length === 0 || plan.verifyCommands.some((command) => commandText(command).trim().length === 0)) {
    issues.push({ code: "missing_verify_commands", message: "Delivery plan must include concrete verifier commands." });
  } else if (!hasBehaviorTestContract(plan.verifyCommands.map(commandText))) {
    issues.push({
      code: "missing_behavior_test_contract",
      message: "Delivery plan must include a behavior-level test command or an explicit test-infrastructure exemption; build/lint/syntax checks alone are not enough."
    });
  }

  const userFacingText = [
    plan.goal,
    ...plan.steps,
    ...plan.outOfScope,
    ...plan.risks,
    ...plan.verifyCommands.map(commandText)
  ].join("\n");
  if (internalPromptLeakPatterns.some((pattern) => pattern.test(userFacingText))) {
    issues.push({ code: "internal_prompt_leak", message: "Delivery plan contains internal prompt or agent scaffolding text." });
  }

  if (hasUnconfirmedProductAssumption(userFacingText)) {
    issues.push({
      code: "unconfirmed_product_assumption",
      message: "Delivery plan contains an implementation-affecting assumption that must be clarified before execution."
    });
  }

  if (
    touchesProductionCode(plan.files) &&
    hasBehaviorTestContract(plan.verifyCommands.map(commandText)) &&
    !hasTestTargetInPlan(plan) &&
    !hasBehaviorTestEvidence(userFacingText)
  ) {
    issues.push({
      code: "missing_behavior_test_evidence",
      message:
        "Production-change plans must add or update a behavior-level test, or record an explicit test-infrastructure exemption with checked entrypoints."
    });
  }

  const claimIssues = validateRequirementClaims(input.requirementClaims ?? [], plan, input.contextManifest ?? null, userFacingText);
  issues.push(...claimIssues);

  return result(issues);
}

function validateRequirementClaims(
  claims: RequirementBoundaryClaim[],
  plan: DeliveryPlan,
  contextManifest: ContextManifest | null,
  planText: string
): PlanQualityIssue[] {
  const issues: PlanQualityIssue[] = [];
  const strongClaims = claims.filter((claim) => claim.strength !== "maybe");
  const missingBackendEvidence = strongClaims
    .filter((claim) => backendEvidenceClaimKinds.has(claim.kind))
    .filter((claim) => !hasBackendOrApiEvidence(plan, contextManifest, planText) && !hasExplicitExemptionForClaim(claim, contextManifest, planText));
  const firstMissingBackendEvidence = missingBackendEvidence[0];
  if (firstMissingBackendEvidence) {
    issues.push({
      code: "missing_requirement_boundary_evidence",
      message: `Delivery plan does not include backend/API/data evidence for requirement claim: ${firstMissingBackendEvidence.text}`
    });
  }

  const missingClaimEvidence = strongClaims
    .filter((claim) => !backendEvidenceClaimKinds.has(claim.kind))
    .filter((claim) => !hasClaimEvidence(claim, plan, contextManifest, planText));
  const firstMissingClaimEvidence = missingClaimEvidence[0];
  if (firstMissingClaimEvidence) {
    issues.push({
      code: "missing_claim_evidence",
      message: `Delivery plan does not cover requirement claim: ${firstMissingClaimEvidence.text}`
    });
  }

  return issues;
}

const backendEvidenceClaimKinds = new Set<RequirementBoundaryClaim["kind"]>(["backend_api", "persistence", "data_freshness"]);

function hasClaimEvidence(
  claim: RequirementBoundaryClaim,
  plan: DeliveryPlan,
  contextManifest: ContextManifest | null,
  planText: string
): boolean {
  if (claim.kind === "frontend_display") {
    return plan.files.some(isFrontendPath) || contextManifestPaths(contextManifest).some(isFrontendPath) || /展示|页面|UI|frontend|前端/i.test(planText);
  }
  if (claim.kind === "test_required") {
    return hasTestTargetInPlan(plan) || hasBehaviorTestEvidence(planText);
  }
  if (claim.kind === "authz") {
    return plan.files.some(isAuthPath) || /权限|授权|auth|登录/i.test(planText);
  }
  if (claim.kind === "no_fake_data") {
    return /真实数据|非假数据|no fake|not fake|不使用.*(?:mock|fake|假数据)/i.test(planText);
  }
  return true;
}

function hasBackendOrApiEvidence(plan: DeliveryPlan, contextManifest: ContextManifest | null, planText: string): boolean {
  const planFiles = plan.files;
  const contextFiles = contextManifestPaths(contextManifest);
  const hasBackendFile = planFiles.some(isBackendOrApiPath);
  const hasBackendContext = contextFiles.some(isBackendOrApiPath);
  const mentionsBackendFreshness = /后端|API|接口|controller|model|update|更新|刷新|updatedAt|timestamps|Sequelize/i.test(planText);
  return hasBackendFile && hasBackendContext && mentionsBackendFreshness;
}

function hasExplicitExemptionForClaim(claim: RequirementBoundaryClaim, contextManifest: ContextManifest | null, planText: string): boolean {
  if (!backendEvidenceClaimKinds.has(claim.kind)) {
    return false;
  }
  const hasBackendContext = contextManifestPaths(contextManifest).some(isBackendOrApiPath);
  return (
    hasBackendContext &&
    /(?:豁免|无需|不需要|已确认|已经|默认|内建|自动).{0,40}(?:后端|API|update|updatedAt|timestamps|Sequelize|刷新|更新)/i.test(planText)
  );
}

function hasTestTargetInPlan(plan: DeliveryPlan): boolean {
  return plan.files.some((file) => /\b(test|spec)\.[A-Za-z0-9]+$/.test(file) || file.includes("__tests__/") || file.includes("/tests/"));
}

function contextManifestPaths(contextManifest: ContextManifest | null): string[] {
  return contextManifest?.files.map((file) => file.path) ?? [];
}

function isBackendOrApiPath(path: string): boolean {
  return /(^|\/)(backend|server|api|controllers?|models?|db|database|migrations?)(\/|$)/i.test(path);
}

function isFrontendPath(path: string): boolean {
  return /(^|\/)(frontend|src|components?|routes?|pages?|app)(\/|$)/i.test(path);
}

function isAuthPath(path: string): boolean {
  return /auth|session|permission|policy|acl|login/i.test(path);
}

function commandText(command: DeliveryPlan["verifyCommands"][number]): string {
  return typeof command === "string" ? command : command.command;
}

function hasBehaviorTestContract(commands: string[]): boolean {
  return commands.some((command) => {
    const normalized = command.trim().toLowerCase();
    return (
      /\b(?:test|vitest|jest|playwright|cypress|pytest)\b/.test(normalized) ||
      /\bgo\s+test\b/.test(normalized) ||
      /\bcargo\s+test\b/.test(normalized) ||
      /\bmvn\s+test\b/.test(normalized) ||
      /\bgradle\s+test\b/.test(normalized) ||
      /\bbun\s+test\b/.test(normalized)
    );
  });
}

function touchesProductionCode(files: string[]): boolean {
  return files.some((file) => {
    const normalized = file.trim();
    return (
      normalized.length > 0 &&
      !normalized.startsWith(".vela/") &&
      !/\b(test|spec)\.[A-Za-z0-9]+$/.test(normalized) &&
      !normalized.includes("__tests__/") &&
      !normalized.includes("/tests/")
    );
  });
}

function hasBehaviorTestEvidence(text: string): boolean {
  return (
    /(?:新增|更新|补充|添加|编写).{0,16}(?:测试|spec|test|用例|回归)/i.test(text) ||
    /(?:测试|spec|test|用例|回归).{0,16}(?:新增|更新|补充|添加|编写|覆盖)/i.test(text) ||
    /(?:测试|test)\s*\d+[:：].{4,}/i.test(text) ||
    /behavior[- ]level test/i.test(text) ||
    /测试基础设施豁免[:：].*(?:检查|尝试|入口|package\.json|npm|pnpm|vitest|jest|playwright)/i.test(text)
  );
}

function hasUnconfirmedProductAssumption(text: string): boolean {
  return /(?:比如|例如|合理阈值|某个合理|待确认|暂定|视情况|尚需确认|需要确认|假设)/i.test(text);
}

function isNonConcreteTargetFile(file: string): boolean {
  const trimmed = file.trim();
  return (
    trimmed.length === 0 ||
    trimmed.includes("*") ||
    trimmed.endsWith("/") ||
    trimmed.includes("...") ||
    /\[[^\]]+\]/.test(trimmed) ||
    /^(unknown|todo|tbd|n\/a)$/i.test(trimmed)
  );
}

function result(issues: PlanQualityIssue[]): PlanQualityResult {
  return {
    status: issues.length === 0 ? "passed" : "failed",
    issues
  };
}
