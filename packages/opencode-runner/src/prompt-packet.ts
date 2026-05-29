import type { ContextManifest, DeliveryPlan, ExecutionContract, RequirementDsl } from "@vela/core";

export type PromptAsyncInput = {
  model?: string;
  agent?: string;
  noReply?: boolean;
  system?: string;
  parts: Array<Record<string, unknown>>;
};

export type PromptDelivery = "deferred" | "immediate";

export type VelaExecutionPromptInput = {
  taskId: string;
  executionContract: ExecutionContract;
  contextManifest?: ContextManifest | null;
  deliveryPlan?: DeliveryPlan | null;
  dsl: RequirementDsl;
  agent?: string;
};

export function buildVelaExecutionPrompt(input: VelaExecutionPromptInput): PromptAsyncInput {
  const agent = input.agent ?? "build";
  return {
    agent,
    parts: [
      {
        type: "text",
        text: [
          "You are executing a Vela PM-to-PR task in the configured git worktree.",
          "请用中文与用户沟通。面向用户的总结、进度、问题和最终答复必须使用自然中文；代码标识符、文件路径和命令可以保留原文。",
          "Apply only the accepted delivery plan. Do not create commits or PRs.",
          "You must satisfy every acceptance criterion in the DSL and delivery plan before stopping.",
          "Do not run the final verifier commands yourself. Vela will run the verifier after you stop; use the plan's verify commands as acceptance context, not as shell commands to execute.",
          "Never install dependencies, change package manifests, or change lockfiles. If verification fails because the repository environment is missing a dependency or setup prerequisite, report that verifier environment issue instead of installing packages.",
          "For the article word-count task, implement both the word count and the estimated reading time; do not stop after only one of them.",
          `Task: ${input.taskId}`,
          `Execution contract: ${JSON.stringify(input.executionContract)}`,
          `Context manifest: ${JSON.stringify(input.contextManifest ?? null)}`,
          `Delivery plan: ${JSON.stringify(input.deliveryPlan ?? null)}`,
          `DSL: ${JSON.stringify(input.dsl)}`,
          input.executionContract.instructions
        ].join("\n\n")
      }
    ],
    system: "Vela owns verification, audit, and PR handoff. You only edit the worktree. Communicate with the user in Chinese by default."
  };
}
