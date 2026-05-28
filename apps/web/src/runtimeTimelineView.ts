import type { RuntimeTimelineItem } from "@vela/core";

export type RuntimeTimelineBlock = {
  item: RuntimeTimelineItem;
  label: string;
  title: string;
  stateLabel?: string;
  targetFiles: string[];
  wrap: "hard" | "soft";
};

const runtimeTimelineLabels: Record<RuntimeTimelineItem["kind"], string> = {
  assistant_message: "Agent",
  thinking: "思考",
  tool: "工具",
  permission: "确认",
  question: "问题",
  verification: "检查",
  error: "错误",
  pr: "PR",
  event: "事件"
};

export function runtimeTimelineBlocks(items: RuntimeTimelineItem[]): RuntimeTimelineBlock[] {
  return items.filter(isVisibleRuntimeTimelineItem).map((item) => ({
    item,
    label: runtimeTimelineLabels[item.kind],
    title: runtimeTimelineTitle(item),
    stateLabel: runtimeTimelineStateLabel(item.kind, item.status),
    targetFiles: runtimeTimelineTargetFiles(item),
    wrap: runtimeTimelineWrap(item.kind)
  }));
}

export function runtimeToolEventDescription(tool: { subtype?: string; status?: string }): string {
  const stateLabel = runtimeTimelineStateLabel("tool", tool.status);
  if (stateLabel) {
    return stateLabel;
  }
  if (tool.subtype?.includes("started") || tool.subtype?.includes("delta")) {
    return "正在执行";
  }
  if (tool.subtype?.includes("completed") || tool.subtype?.includes("success")) {
    return "已执行";
  }
  return "工具调用";
}

export function runtimeToolDisplayName(tool: string | undefined): string {
  const normalized = tool?.trim();
  if (!normalized) {
    return "工具";
  }
  if (/^(bash|shell|terminal)$/i.test(normalized)) {
    return "Shell";
  }
  if (/^read$/i.test(normalized)) {
    return "Read";
  }
  if (/^(edit|write|patch)$/i.test(normalized)) {
    return "Edit";
  }
  return normalized;
}

export function runtimeToolTargetFiles(tool: { filePath?: string; targetFiles?: string[] }): string[] {
  const files = [...(tool.targetFiles ?? []), tool.filePath].filter((file): file is string => Boolean(file));
  return Array.from(new Set(files.map(normalizeWorkspaceTargetFile).filter((file): file is string => Boolean(file))));
}

function runtimeTimelineWrap(kind: RuntimeTimelineItem["kind"]): "hard" | "soft" {
  return kind === "tool" || kind === "verification" || kind === "error" ? "hard" : "soft";
}

function isVisibleRuntimeTimelineItem(item: RuntimeTimelineItem): boolean {
  return item.kind !== "thinking";
}

function runtimeTimelineTitle(item: RuntimeTimelineItem): string {
  if (item.kind === "tool") {
    return runtimeToolDisplayName(item.tool);
  }
  return item.title;
}

function runtimeTimelineTargetFiles(item: RuntimeTimelineItem): string[] {
  if (item.kind !== "tool") {
    return [];
  }
  return runtimeToolTargetFiles({ filePath: item.filePath });
}

function runtimeTimelineStateLabel(kind: RuntimeTimelineItem["kind"], status: string | undefined): string | undefined {
  if (!status) {
    return undefined;
  }
  const normalized = status.toLowerCase();
  if (normalized === "pending" || normalized === "running" || normalized === "started" || normalized === "in_progress") {
    if (kind === "permission") {
      return "等待确认";
    }
    if (kind === "question") {
      return "等待回答";
    }
    if (kind === "verification") {
      return "检查中";
    }
    if (kind === "tool") {
      return "正在执行";
    }
    return "进行中";
  }
  if (normalized === "completed" || normalized === "passed" || normalized === "success" || normalized === "ready") {
    if (kind === "verification") {
      return "检查通过";
    }
    if (kind === "permission") {
      return "已允许";
    }
    if (kind === "question") {
      return "已回答";
    }
    if (kind === "pr") {
      return normalized === "ready" ? "可创建 PR" : "PR 已创建";
    }
    if (kind === "tool") {
      return "已执行";
    }
    return "已完成";
  }
  if (normalized === "failed" || normalized === "error") {
    if (kind === "verification") {
      return "检查失败";
    }
    if (kind === "tool") {
      return "执行失败";
    }
    if (kind === "pr") {
      return "PR 创建失败";
    }
    return "失败";
  }
  if (normalized === "cancelled" || normalized === "canceled" || normalized === "killed" || normalized === "rejected") {
    if (kind === "permission") {
      return "已拒绝";
    }
    return "已停止";
  }
  if (normalized === "not_configured") {
    return "未配置检查";
  }
  return undefined;
}

function normalizeWorkspaceTargetFile(filePath: string | undefined): string | undefined {
  const trimmed = filePath?.trim();
  if (!trimmed) {
    return undefined;
  }
  const worktreeRelative = trimmed.match(/(?:^|\/)\.vela\/worktrees\/[^/]+\/(.+)$/)?.[1];
  const normalized = worktreeRelative ?? trimmed;
  if (normalized.startsWith("/") || normalized.includes("..")) {
    return undefined;
  }
  return normalized;
}
