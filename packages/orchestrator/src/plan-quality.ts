import type { ContextManifest, DeliveryPlan, RequirementDsl } from "@vela/core";

export type PlanQualityIssueCode =
  | "missing_plan"
  | "missing_target_files"
  | "missing_context_evidence"
  | "missing_acceptance_criteria"
  | "missing_verify_commands"
  | "missing_behavior_test_contract"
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

  return result(issues);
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

function isNonConcreteTargetFile(file: string): boolean {
  const trimmed = file.trim();
  return (
    trimmed.length === 0 ||
    trimmed.includes("*") ||
    trimmed.endsWith("/") ||
    trimmed.includes("...") ||
    /^(unknown|todo|tbd|n\/a)$/i.test(trimmed)
  );
}

function result(issues: PlanQualityIssue[]): PlanQualityResult {
  return {
    status: issues.length === 0 ? "passed" : "failed",
    issues
  };
}
