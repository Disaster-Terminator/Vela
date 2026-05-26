export type RuntimeLogBlockType = "shell" | "permission" | "verification" | "error" | "message" | "event";

export type RuntimeLogBlock = {
  id: string;
  type: RuntimeLogBlockType;
  label: string;
  wrap: "hard" | "soft";
  lines: string[];
};

const runtimeLogLabels: Record<RuntimeLogBlockType, string> = {
  shell: "shell",
  permission: "permission",
  verification: "verification",
  error: "error",
  message: "message",
  event: "event"
};

export function buildRuntimeLogBlocks(lines: string[]): RuntimeLogBlock[] {
  const blocks: RuntimeLogBlock[] = [];
  for (const line of lines) {
    const text = compactRuntimeLogLine(line);
    if (!text) {
      continue;
    }

    const type = runtimeLogBlockType(text);
    const previous = blocks[blocks.length - 1];
    if (previous?.type === type) {
      previous.lines.push(text);
      continue;
    }

    blocks.push({
      id: `${blocks.length}:${type}`,
      type,
      label: runtimeLogLabels[type],
      wrap: runtimeLogWrap(type),
      lines: [text]
    });
  }
  return blocks;
}

function runtimeLogWrap(type: RuntimeLogBlockType): "hard" | "soft" {
  return type === "shell" || type === "verification" || type === "error" ? "hard" : "soft";
}

function runtimeLogBlockType(line: string): RuntimeLogBlockType {
  const normalized = line.toLowerCase();
  if (/error|failed|exception|traceback|abort/.test(normalized)) {
    return "error";
  }
  if (/permission|question|waiting_user|waiting_permission|approval|confirm/.test(normalized)) {
    return "permission";
  }
  if (/runtime\.tool|session\.next\.tool|shell|bash|zsh|powershell|cmd\.exe|(?:^|\s)(?:rtk\s+)?(?:pnpm|npm|uv|git)\s/.test(normalized)) {
    return "shell";
  }
  if (/verify|verification|passed|pytest|vitest|playwright|test|typecheck|build|lint/.test(normalized)) {
    return "verification";
  }
  if (/message\.part|transcript\.assistant|thinking/.test(normalized)) {
    return "message";
  }
  return "event";
}

function compactRuntimeLogLine(line: string): string {
  return line.replace(/\s+/g, " ").trim();
}
