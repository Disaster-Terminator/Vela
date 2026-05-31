import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sourceFiles = [
  "src/apiClient.ts",
  "src/homePendingTasks.ts",
  "src/homeViewPreference.ts",
  "src/index.ts",
  "src/main.tsx",
  "src/runConsole.tsx",
  "src/components/ai-event-card.tsx",
  "src/components/DiffViewer.tsx",
  "src/components/task-status-badge.tsx",
  "src/components/pr-status-badge.tsx",
  "src/components/ui/badge.tsx",
  "src/components/ui/button.tsx",
  "src/components/ui/card.tsx",
  "src/components/ui/dialog.tsx",
  "src/components/ui/dropdown-menu.tsx",
  "src/components/ui/input.tsx",
  "src/components/ui/label.tsx",
  "src/components/ui/separator.tsx",
  "src/components/ui/textarea.tsx",
  "src/lib/utils.ts"
];

describe("web boundary gate", () => {
  it("keeps the React console on Vela API and away from raw backend credentials/control surfaces", () => {
    const combined = sourceFiles.map((file) => readFileSync(join(process.cwd(), file), "utf8")).join("\n");

    expect(combined).not.toContain("http://127.0.0.1:4096");
    expect(combined).not.toContain("GITHUB_TOKEN");
    expect(combined).not.toContain("github-token");
    expect(combined).not.toContain("localStorage.setItem");
    expect(combined).not.toContain("/start-task");
    expect(combined).not.toMatch(/["'`]\/task-status["'`]/);
    expect(combined).not.toContain("Supabase");
    expect(combined).not.toContain("next/navigation");
    expect(combined).not.toContain("next-themes");
  });

  it("keeps the Vela-owned frontend on public OSS primitives for the Codex Web-like shell", () => {
    const combined = sourceFiles.map((file) => readFileSync(join(process.cwd(), file), "utf8")).join("\n");

    expect(combined).toContain("@codemirror/merge");
    expect(combined).toContain("unifiedMergeView");
    expect(combined).toContain("TaskStatusBadge");
    expect(combined).toContain("PRStatusBadge");
    expect(combined).toContain("tailwind-merge");
    expect(combined).toContain("class-variance-authority");
  });

  it("subscribes to every Vela stream event that mutates the task view model", () => {
    const mainSource = readFileSync(join(process.cwd(), "src/main.tsx"), "utf8");

    for (const eventName of ["runtime_event", "question_requested", "question_answered", "question_rejected", "permission_requested", "permission_resolved"]) {
      expect(mainSource).toContain(`addEventListener("${eventName}"`);
    }
  });

  it("keeps home view preference storage as a pure browser-adapter-free helper", () => {
    const source = readFileSync(join(process.cwd(), "src/homeViewPreference.ts"), "utf8");

    expect(source).not.toContain("from \"react\"");
    expect(source).not.toContain("window.");
    expect(source).not.toContain("document.");
    expect(source).not.toContain("GITHUB_TOKEN");
  });
});
