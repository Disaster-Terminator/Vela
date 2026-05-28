import { describe, expect, it } from "vitest";
import { runtimeOperationsFromTimeline } from "../src/runtimeTimelineView.js";

describe("runtimeOperationsFromTimeline", () => {
  it("merges shell lifecycle events into one readable operation", () => {
    const operations = runtimeOperationsFromTimeline([
      {
        id: "call-started",
        kind: "tool",
        title: "pnpm test",
        operationKey: "tool-shell",
        tool: "bash",
        command: "pnpm test",
        status: "running",
        stage: "executing",
        createdAt: "2026-05-28T00:00:00.000Z"
      },
      {
        id: "call-completed",
        kind: "tool",
        title: "pnpm test",
        operationKey: "tool-shell",
        tool: "bash",
        command: "pnpm test",
        status: "completed",
        structured: { exitCode: 0 },
        content: [{ type: "text", text: "42 passed" }],
        stage: "executing",
        createdAt: "2026-05-28T00:00:01.000Z"
      }
    ]);

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      kind: "shell",
      title: "Shell",
      label: "命令",
      command: "pnpm test",
      output: "42 passed",
      statusLabel: "exit 0"
    });
    expect(JSON.stringify(operations)).not.toContain("已执行");
  });

  it("renders edit operations with target files and diff preview", () => {
    const operations = runtimeOperationsFromTimeline([
      {
        id: "edit-completed",
        kind: "tool",
        title: "TagButton.jsx",
        operationKey: "tool-edit",
        tool: "edit",
        filePath: "frontend/src/components/PopularTags/TagButton.jsx",
        status: "completed",
        structured: {
          diff: "@@ -1,3 +1,3 @@\n-<button>\n+<button className=\"highlighted\">"
        },
        stage: "executing",
        createdAt: "2026-05-28T00:00:00.000Z"
      }
    ]);

    expect(operations[0]).toMatchObject({
      kind: "edit",
      title: "Edit",
      label: "文件变更",
      targetFiles: ["frontend/src/components/PopularTags/TagButton.jsx"]
    });
    expect(operations[0]?.diffPreview).toContain("+<button");
  });

  it("keeps reads compact and hides thinking", () => {
    const operations = runtimeOperationsFromTimeline([
      {
        id: "thinking",
        kind: "thinking",
        title: "Thinking",
        body: "private reasoning",
        stage: "executing",
        createdAt: "2026-05-28T00:00:00.000Z"
      },
      {
        id: "read",
        kind: "tool",
        title: "read",
        operationKey: "tool-read",
        tool: "read",
        filePath: "/home/raystorm/projects/Vela/.vela/worktrees/task/frontend/src/App.tsx",
        status: "completed",
        stage: "executing",
        createdAt: "2026-05-28T00:00:01.000Z"
      }
    ]);

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      kind: "read",
      title: "Read",
      label: "读取",
      targetFiles: ["frontend/src/App.tsx"]
    });
  });
});
