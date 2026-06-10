import { buildVelaArtifactWorkspace as buildCoreVelaArtifactWorkspace, type VelaArtifactWorkspace } from "@vela/core";

export type PromptAsyncInput = {
  model?: OpenCodePromptModelRef;
  agent?: string;
  noReply?: boolean;
  system?: string;
  parts: Array<Record<string, unknown>>;
};

export type OpenCodePromptModelRef = {
  providerID: string;
  modelID: string;
};

export type OpenCodeSessionModelRef = {
  providerID: string;
  id: string;
  variant?: string;
};

export function parseOpenCodeModelRef(value: string | undefined): OpenCodePromptModelRef | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash >= trimmed.length - 1) {
    throw new Error(`Invalid OpenCode model reference: ${trimmed}`);
  }
  return {
    providerID: trimmed.slice(0, slash),
    modelID: trimmed.slice(slash + 1)
  };
}

export function toOpenCodeSessionModelRef(model: OpenCodePromptModelRef | undefined): OpenCodeSessionModelRef | undefined {
  return model ? { providerID: model.providerID, id: model.modelID } : undefined;
}

export type PromptDelivery = "deferred" | "immediate";

export type { VelaArtifactWorkspace };

export const buildVelaArtifactWorkspace = buildCoreVelaArtifactWorkspace;

export function buildPilotPrompt(task: { id: string; stage?: string }, requirement: string): string {
  const workspace = buildVelaArtifactWorkspace(task.id);
  return [
    "Vela Pilot 任务契约:",
    `Vela task id: ${task.id}`,
    `当前阶段: ${task.stage ?? "planning"}`,
    "当前 OpenCode cwd 是任务仓库 worktree。把 cwd 当作仓库根目录。",
    `必须写入的计划文件，相对 cwd: ${workspace.files.plan}`,
    "",
    "规划阶段规则:",
    "- 全程用中文和用户交流、提问、写计划和总结。",
    "- 当前阶段只做需求理解、仓库探索、必要澄清和计划 artifact；不要编辑产品源码、测试、依赖、package manifest、lockfile 或仓库配置。",
    "- 规划阶段唯一可推进结果是：调用 OpenCode 原生 `question` 工具澄清阻塞决策，或创建/更新 `.vela/plan.md` 并在可执行时追加 `<!-- vela:plan-ready -->`。",
    "- 如果需求仍有会改变产品语义、用户可见行为、公开契约或验收的歧义，必须调用 OpenCode 原生 `question` 工具。多个已知阻塞决策可以一次问一组短而聚焦的问题。",
    "- 提问必须面向 PM：问产品语义、验收标准、政策取舍、UX 文案/位置、权限/隐私/安全边界、兼容性和失败/空状态。",
    "- 提问前先做 owner check：只有用户/PM 拥有的决策可以进入 `question`；agent 拥有的实现决策必须按仓库约束推断、推荐并记录证据。",
    "- 一个产品歧义对应 `questions` 数组里的一个 question item；同一 item 的 options 必须是这个歧义下互斥、可选的答案。不要把多个决策打包进一个“推荐方案”选项，再用“其他方案”兜底。",
    "- 如果同一轮有多个 PM-owned 决策，用一次 OpenCode `question` 调用传多个 question item。每个 item 都要说明具体模糊点、给 2-3 个互斥选项，并把推荐项放在第一位且在 label 中标注 `(Recommended)`。",
    "- 不要问 PM 选择后端路由名、数据库/表/字段/迁移形状、框架 API、controller/model/service 组织或测试实现方式；这些工程决策由 agent 根据仓库约束推断，并记录到 `.vela/plan.md` 的技术假设或 `[仓库约束]` 证据。",
    "- 例：可以问“是否需要在评论响应中看到自己的点赞状态”或“是否允许用户给自己的评论点赞”；不要问“POST/DELETE 还是 toggle 端点”或“点赞 API 路由风格”。",
    "- 如果 API/DB/路由选择确实会改变公开契约或用户可见行为，把它翻译成产品问题再问，不要直接问实现细节。",
    "- 用户给出的技术约束可能和产品目标冲突时，不能顺从式推荐不可交付方案。草稿、定时发布、发布状态、权限、跨用户可见性、跨设备一致性、审计或恢复这类能力通常需要后端持久化/服务端调度/公开契约；不要把 `localStorage`、`setTimeout`、纯前端缓存或仅本机状态作为 Recommended 交付方案。必须把风险翻译成 PM-facing 取舍：完整后端持久化交付，还是只做本机原型且明确不满足跨设备/可靠定时触发。",
    "- 会改变公开契约、权限、默认值、展示或验收的假设不能作为 plan-ready；必须继续用 `question` 澄清，或把计划保持为未 ready 草案。",
    `- 如果不需要提问，必须创建或更新 \`${workspace.files.plan}\`。不要只在 assistant 回复中输出计划。`,
    `- 只使用相对路径 \`${workspace.files.plan}\` 写计划；不要使用绝对路径。`,
    "- 计划文件是 worktree-local `.vela/` 运行态 artifact，不是源码文件。不要创建嵌套 `.vela/tasks/<taskId>` artifact 目录。",
    `- 计划必须用中文，路径固定为 \`${workspace.files.plan}\`，并包含任务阅读、任务理解、澄清审计、决策来源清单、低风险假设、精确文件、checkbox 步骤、验证命令和预期结果、风险、非目标、验收行为。`,
    "- 澄清审计必须说明：已通过 `question` 问过哪些 PM-facing 问题；如果未提问，列出为什么现有 `[需求原文]` 或 `[仓库约束]` 已覆盖所有会改变产品语义、公开契约和验收的决策。",
    "- 不要问是否写计划。仍有阻塞歧义就用 `question`；没有阻塞歧义就直接写计划 artifact。",
    "- 调用计划后置 `question` 前必须确认 `.vela/plan.md` 已包含 `<!-- vela:plan-ready -->`；没有 ready marker 时绝不能出现 `执行计划` 选项。",
    "- 如果还没写入 `.vela/plan.md`，不要说计划已经生成或等待用户确认。",
    "",
    "用户需求:",
    requirement
  ].join("\n");
}
