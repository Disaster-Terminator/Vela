import type { RuntimeTimelineItem } from "@vela/core";

export type RuntimeOperationKind =
  | "agent"
  | "shell"
  | "edit"
  | "read"
  | "search"
  | "glob"
  | "list"
  | "verification"
  | "permission"
  | "question"
  | "error"
  | "pr"
  | "event";

export type RuntimeOperation = {
  id: string;
  kind: RuntimeOperationKind;
  title: string;
  label: string;
  status?: string;
  statusLabel?: string;
  summary?: string;
  command?: string;
  output?: string;
  exitCode?: number;
  diffPreview?: string;
  targetFiles: string[];
  wrap: "hard" | "soft";
};

type ToolLike = {
  tool?: string;
  status?: string;
  command?: string;
  filePath?: string;
  targetFiles?: string[];
  input?: Record<string, unknown>;
  structured?: Record<string, unknown>;
  content?: Array<Record<string, unknown>>;
};

type OperationDraft = RuntimeOperation & { createdAt: string };

const runtimeTimelineLabels: Record<Exclude<RuntimeTimelineItem["kind"], "tool" | "thinking">, string> = {
  assistant_message: "助手",
  permission: "确认",
  question: "问题",
  verification: "检查",
  error: "错误",
  pr: "PR",
  event: "事件"
};

export function runtimeOperationsFromTimeline(items: RuntimeTimelineItem[]): RuntimeOperation[] {
  const toolGroups = new Map<string, RuntimeTimelineItem[]>();
  const drafts: OperationDraft[] = [];

  for (const item of items) {
    if (!isVisibleRuntimeTimelineItem(item)) {
      continue;
    }
    if (item.kind === "tool") {
      const key = item.operationKey ? `tool:${item.operationKey}` : `tool:${item.id}`;
      toolGroups.set(key, [...(toolGroups.get(key) ?? []), item]);
      continue;
    }
    drafts.push(operationFromTimelineItem(item));
  }

  for (const group of toolGroups.values()) {
    drafts.push(operationFromToolGroup(group));
  }

  return drafts
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
    .map(({ createdAt: _createdAt, ...operation }) => operation);
}

export function runtimeToolEventDescription(tool: { subtype?: string; status?: string; structured?: Record<string, unknown> }): string | undefined {
  return runtimeOperationStatusLabel(classifyTool(tool), tool.status, exitCodeFromRecord(tool.structured));
}

export function runtimeToolDisplayName(tool: string | undefined): string {
  const normalized = tool?.trim();
  if (!normalized) {
    return "工具";
  }
  if (isShellTool(normalized)) {
    return "终端";
  }
  if (/^read$/i.test(normalized)) {
    return "读取";
  }
  if (/^(edit|write|patch)$/i.test(normalized)) {
    return "编辑";
  }
  if (/^(glob|grep|search|list|ls)$/i.test(normalized)) {
    const lowered = normalized.toLowerCase();
    if (lowered === "grep" || lowered === "search") {
      return "搜索";
    }
    if (lowered === "glob") {
      return "枚举";
    }
    return "列表";
  }
  return normalized;
}

export function runtimeToolTargetFiles(tool: ToolLike): string[] {
  const files = [
    ...(tool.targetFiles ?? []),
    tool.filePath,
    stringFromRecord(tool.input, "filePath"),
    stringFromRecord(tool.input, "path"),
    stringFromRecord(tool.input, "file"),
    stringFromRecord(tool.structured, "filePath"),
    stringFromRecord(tool.structured, "path")
  ];
  for (const key of ["files", "paths", "targetFiles"]) {
    files.push(...stringArrayFromRecord(tool.input, key), ...stringArrayFromRecord(tool.structured, key));
  }
  return Array.from(new Set(files.map(normalizeWorkspaceTargetFile).filter((file): file is string => Boolean(file))));
}

function operationFromTimelineItem(item: RuntimeTimelineItem): OperationDraft {
  const kind = operationKindFromTimelineKind(item.kind);
  return {
    id: item.id,
    kind,
    title: item.kind === "assistant_message" ? "助手" : item.title,
    label: runtimeTimelineLabels[item.kind as Exclude<RuntimeTimelineItem["kind"], "tool" | "thinking">] ?? "事件",
    status: item.status,
    statusLabel: runtimeOperationStatusLabel(kind, item.status),
    summary: item.body,
    targetFiles: [],
    wrap: runtimeOperationWrap(kind),
    createdAt: item.createdAt
  };
}

function operationFromToolGroup(items: RuntimeTimelineItem[]): OperationDraft {
  const sorted = [...items].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  const latest = sorted[sorted.length - 1]!;
  const earliest = sorted[0]!;
  const kind = classifyTool(latest);
  const structured = latest?.structured ?? firstRecord(sorted, "structured");
  const input = latest?.input ?? firstRecord(sorted, "input");
  const content = latest?.content ?? firstContent(sorted);
  const command = latest?.command ?? stringFromRecord(input, "command");
  const exitCode = exitCodeFromRecord(structured);
  const output = outputFromTool({ content, structured });
  const diffPreview = diffPreviewFromTool({ content, input, structured });
  const targetFiles = runtimeToolTargetFiles({
    tool: latest?.tool,
    command,
    filePath: latest?.filePath,
    input,
    structured
  });

  return {
    id: earliest.id,
    kind,
    title: runtimeToolDisplayName(latest?.tool),
    label: operationLabelForTool(kind),
    status: latest?.status,
    statusLabel: runtimeOperationStatusLabel(kind, latest?.status, exitCode),
    summary: latest?.body,
    command: kind === "shell" ? command : undefined,
    output: kind === "shell" ? output : undefined,
    exitCode: kind === "shell" ? exitCode : undefined,
    diffPreview: kind === "edit" ? diffPreview : undefined,
    targetFiles,
    wrap: runtimeOperationWrap(kind),
    createdAt: earliest.createdAt
  };
}

function classifyTool(tool: ToolLike): RuntimeOperationKind {
  const name = tool.tool?.trim() ?? "";
  if (isShellTool(name)) {
    return "shell";
  }
  if (/^(edit|write|patch)$/i.test(name)) {
    return "edit";
  }
  if (/^read$/i.test(name)) {
    return "read";
  }
  if (/^(grep|search)$/i.test(name)) {
    return "search";
  }
  if (/^glob$/i.test(name)) {
    return "glob";
  }
  if (/^(list|ls)$/i.test(name)) {
    return "list";
  }
  return "event";
}

function operationKindFromTimelineKind(kind: RuntimeTimelineItem["kind"]): RuntimeOperationKind {
  if (kind === "assistant_message") {
    return "agent";
  }
  if (kind === "thinking" || kind === "tool") {
    return "event";
  }
  return kind;
}

function operationLabelForTool(kind: RuntimeOperationKind): string {
  if (kind === "shell") {
    return "命令";
  }
  if (kind === "edit") {
    return "文件变更";
  }
  if (kind === "read") {
    return "读取";
  }
  if (kind === "search") {
    return "搜索";
  }
  if (kind === "glob") {
    return "枚举";
  }
  if (kind === "list") {
    return "目录";
  }
  return "工具";
}

function runtimeOperationWrap(kind: RuntimeOperationKind): "hard" | "soft" {
  return kind === "shell" || kind === "edit" || kind === "verification" || kind === "error" ? "hard" : "soft";
}

function runtimeOperationStatusLabel(kind: RuntimeOperationKind, status: string | undefined, exitCode?: number): string | undefined {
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
    if (kind === "read") {
      return "读取中";
    }
    if (kind === "search") {
      return "搜索中";
    }
    if (kind === "glob") {
      return "枚举中";
    }
    if (kind === "list") {
      return "检索中";
    }
    return "运行中";
  }
  if (normalized === "completed" || normalized === "passed" || normalized === "success" || normalized === "ready") {
    if (kind === "verification") {
      return "通过";
    }
    if (kind === "pr") {
      return normalized === "ready" ? "可创建 PR" : "已创建";
    }
    if (kind === "shell" && typeof exitCode === "number") {
      return `exit ${exitCode}`;
    }
    return undefined;
  }
  if (normalized === "failed" || normalized === "error") {
    return "失败";
  }
  if (normalized === "cancelled" || normalized === "canceled" || normalized === "killed" || normalized === "rejected") {
    if (kind === "permission") {
      return "已拒绝";
    }
    return "已停止";
  }
  if (normalized === "not_configured") {
    return "未配置";
  }
  return undefined;
}

function isVisibleRuntimeTimelineItem(item: RuntimeTimelineItem): boolean {
  return item.kind !== "thinking";
}

function isShellTool(tool: string): boolean {
  return /^(bash|shell|terminal)$/i.test(tool);
}

function firstRecord(items: RuntimeTimelineItem[], key: "input" | "structured"): Record<string, unknown> | undefined {
  return items.find((item) => item[key])?.[key];
}

function firstContent(items: RuntimeTimelineItem[]): Array<Record<string, unknown>> | undefined {
  return items.find((item) => item.content)?.content;
}

function outputFromTool(tool: { content?: Array<Record<string, unknown>>; structured?: Record<string, unknown> }): string | undefined {
  const parts = [
    ...contentText(tool.content),
    stringFromRecord(tool.structured, "stdout"),
    stringFromRecord(tool.structured, "stderr"),
    stringFromRecord(tool.structured, "output")
  ].filter((part): part is string => Boolean(part));
  return trimPreview(parts.join("\n"), 3200);
}

function diffPreviewFromTool(tool: {
  content?: Array<Record<string, unknown>>;
  input?: Record<string, unknown>;
  structured?: Record<string, unknown>;
}): string | undefined {
  const candidates = [
    stringFromRecord(tool.structured, "diff"),
    stringFromRecord(tool.structured, "patch"),
    stringFromRecord(tool.structured, "unifiedDiff"),
    stringFromRecord(tool.input, "diff"),
    stringFromRecord(tool.input, "patch"),
    stringFromRecord(tool.input, "unifiedDiff"),
    ...contentText(tool.content)
  ].filter((part): part is string => Boolean(part));
  const diff = candidates.find((candidate) => /(^|\n)(diff --git|@@ |\+{3} |--- |\+[^\n]*\n-[^\n]*)/.test(candidate));
  return trimPreview(diff, 3600);
}

function contentText(content: Array<Record<string, unknown>> | undefined): string[] {
  if (!content) {
    return [];
  }
  return content
    .flatMap((item) => [stringFromRecord(item, "text"), stringFromRecord(item, "content"), stringFromRecord(item, "message"), stringFromRecord(item, "output")])
    .filter((part): part is string => Boolean(part));
}

function exitCodeFromRecord(record: Record<string, unknown> | undefined): number | undefined {
  const value = record?.exitCode ?? record?.code;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringFromRecord(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function stringArrayFromRecord(record: Record<string, unknown> | undefined, key: string): string[] {
  const value = record?.[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}

function trimPreview(value: string | undefined, maxLength: number): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength).trimEnd()}\n...`;
}

function normalizeWorkspaceTargetFile(filePath: string | undefined): string | undefined {
  const trimmed = filePath?.trim();
  if (!trimmed) {
    return undefined;
  }
  const worktreeRelative =
    trimmed.match(/(?:^|\/)\.vela-worktrees\/[^/]+\/(.+)$/)?.[1] ??
    trimmed.match(/(?:^|\/)\.vela\/worktrees\/[^/]+\/(.+)$/)?.[1];
  const normalized = worktreeRelative ?? trimmed;
  if (normalized.startsWith("/") || normalized.includes("..")) {
    return undefined;
  }
  return normalized;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
