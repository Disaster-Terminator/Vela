import type { RuntimeTimelineItem } from "@vela/core";

export type RuntimeTimelineBlock = {
  item: RuntimeTimelineItem;
  label: string;
  wrap: "hard" | "soft";
};

const runtimeTimelineLabels: Record<RuntimeTimelineItem["kind"], string> = {
  assistant_message: "agent",
  thinking: "thinking",
  tool: "tool",
  permission: "permission",
  question: "question",
  verification: "verification",
  error: "error",
  pr: "pr",
  event: "event"
};

export function runtimeTimelineBlocks(items: RuntimeTimelineItem[]): RuntimeTimelineBlock[] {
  return items.map((item) => ({
    item,
    label: item.tool ?? runtimeTimelineLabels[item.kind],
    wrap: runtimeTimelineWrap(item.kind)
  }));
}

function runtimeTimelineWrap(kind: RuntimeTimelineItem["kind"]): "hard" | "soft" {
  return kind === "tool" || kind === "verification" || kind === "error" ? "hard" : "soft";
}
