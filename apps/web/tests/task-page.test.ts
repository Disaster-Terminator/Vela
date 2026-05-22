import { describe, expect, it } from "vitest";
import { renderHomePage, renderTaskPage, taskPageViewModelFromSnapshot, type TaskPageViewModel } from "../src/index.js";

describe("Codex-like Vela web shell", () => {
  it("renders a home page with a single requirement input that posts to Vela API", () => {
    const html = renderHomePage();

    expect(html).toContain("textarea");
    expect(html).toContain("/api/tasks");
    expect(html).not.toContain("opencode");
    expect(html).not.toContain("GITHUB_TOKEN");
  });

  it("renders task transcript, steering controls, side panel tabs, and PR control using Vela DTOs", () => {
    const model: TaskPageViewModel = {
      task: { id: "task-1", title: "Add word count", stage: "verified" },
      transcript: [
        { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
        { id: "event-2", role: "system", text: "Skill matched: frontend-display-derived-field" }
      ],
      artifacts: [
        { id: "artifact-1", kind: "requirement", status: "current" },
        { id: "artifact-2", kind: "dsl", status: "current" },
        { id: "artifact-3", kind: "skill_match", status: "current" }
      ],
      permissions: [
        {
          id: "perm-1",
          title: "Approve write command",
          command: "pnpm test",
          risk: "Runs project tests in task worktree"
        }
      ],
      controls: { canStop: true, canVerify: true, canRetry: true, canCreatePr: true },
      sidePanel: {
        open: true,
        activeTab: "diff",
        filesChanged: ["frontend/src/routes/Article/Article.jsx"],
        unifiedDiff: "+ <span>{wordCount}</span>",
        logLines: ["executing prompt_async", "verification_completed passed"]
      }
    };

    const html = renderTaskPage(model);

    expect(html).toContain("请求更改或提出问题");
    expect(html).toContain("data-action=\"stop\"");
    expect(html).toContain("data-action=\"verify\"");
    expect(html).toContain("data-action=\"create-pr\"");
    expect(html).toContain("data-panel-tab=\"diff\"");
    expect(html).toContain("data-panel-tab=\"logs\"");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).toContain("data-permission-id=\"perm-1\"");
    expect(html).toContain("data-action=\"allow-permission\"");
    expect(html).toContain("data-action=\"deny-permission\"");
    expect(html).toContain("+ &lt;span&gt;{wordCount}&lt;/span&gt;");
    expect(html).toContain("verification_completed passed");
    expect(html).not.toContain("http://127.0.0.1:4096");
    expect(html).not.toContain("GITHUB_TOKEN");
  });

  it("maps the Vela task snapshot DTO into the Codex-like task page model without raw runtime ids", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:01.000Z"
      },
      artifacts: [{ id: "artifact-1", kind: "dsl", version: 1, status: "current", payload: { hidden: "payload" } }],
      permissions: [{ id: "perm-1", title: "bash", command: "git push", risk: "git push" }],
      diff: {
        files: ["frontend/src/routes/Article/Article.jsx"],
        unifiedDiff: "modified Article.jsx",
        source: "change_artifact"
      },
      logs: { lines: ["2026-05-21T00:00:01.000Z executing stage_transitioned"] },
      controls: { canStop: true, canVerify: false, canRetry: false, canCreatePr: true },
      events: [
        {
          id: "event-1",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-21T00:00:00.000Z",
          payload: { requirement: "文章详情页新增字数统计" }
        },
        {
          id: "event-2",
          taskId: "task-1",
          type: "stage_transitioned",
          stage: "executing",
          createdAt: "2026-05-21T00:00:01.000Z",
          payload: { reason: "runtime_bound", rawSessionId: "ses_primary_secret" }
        }
      ],
      runtime: {
        status: "executing",
        worktree: { branch: "vela/task-1" },
        controls: { canSteer: true, canStop: true, canCreatePr: false }
      }
    });

    expect(model.task).toEqual({ id: "task-1", title: "Add word count", stage: "executing" });
    expect(model.controls).toEqual({ canStop: true, canVerify: false, canRetry: false, canCreatePr: true });
    expect(model.permissions[0]?.id).toBe("perm-1");
    expect(model.sidePanel.filesChanged).toEqual(["frontend/src/routes/Article/Article.jsx"]);
    expect(model.sidePanel.unifiedDiff).toBe("modified Article.jsx");
    expect(model.sidePanel.logLines).toEqual(["2026-05-21T00:00:01.000Z executing stage_transitioned"]);
    expect(model.transcript.map((entry) => entry.text)).toContain("文章详情页新增字数统计");
    expect(JSON.stringify(model)).not.toContain("ses_primary_secret");
  });
});
