import { describe, expect, it } from "vitest";
import { buildTaskListSearchPath, filterTasksByKeyword, type SearchableTaskListItem } from "../src/taskSearch.js";

describe("task search helpers", () => {
  it("builds a task list path with view and keyword search", () => {
    expect(buildTaskListSearchPath("active")).toBe("/api/tasks?view=active");
    expect(buildTaskListSearchPath("archived", "draft article")).toBe("/api/tasks?view=archived&search=draft%20article");
  });

  it("matches tasks against title, branch, environment, and id keywords", () => {
    const tasks: SearchableTaskListItem[] = [
      {
        id: "7a242267",
        title: "Support article drafts",
        stage: "planning",
        createdAt: "2026-06-03T00:00:00.000Z",
        updatedAt: "2026-06-03T00:00:00.000Z",
        branch: "feature/drafts",
        environmentLabel: "Conduit sandbox"
      },
      {
        id: "3774073b",
        title: "Show author/date below article title",
        stage: "planning",
        createdAt: "2026-06-03T00:00:00.000Z",
        updatedAt: "2026-06-03T00:00:00.000Z",
        branch: "main",
        environmentLabel: "RAG-System sandbox"
      }
    ];

    expect(filterTasksByKeyword(tasks, "draft").map((task) => task.id)).toEqual(["7a242267"]);
    expect(filterTasksByKeyword(tasks, "feature/drafts").map((task) => task.id)).toEqual(["7a242267"]);
    expect(filterTasksByKeyword(tasks, "rag-system").map((task) => task.id)).toEqual(["3774073b"]);
    expect(filterTasksByKeyword(tasks, "article 3774").map((task) => task.id)).toEqual(["3774073b"]);
  });
});
