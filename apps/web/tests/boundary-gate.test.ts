import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sourceFiles = [
  "src/apiClient.ts",
  "src/index.ts",
  "src/main.tsx",
  "src/runConsole.tsx",
  "src/components/DiffViewer.tsx",
  "src/components/ui/badge.tsx",
  "src/components/ui/button.tsx",
  "src/components/ui/card.tsx",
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
    expect(combined).not.toContain("/task-status");
    expect(combined).not.toContain("Supabase");
    expect(combined).not.toContain("next/navigation");
    expect(combined).not.toContain("next-themes");
  });
});
