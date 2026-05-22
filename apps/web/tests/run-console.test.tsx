import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomePage, TaskPage } from "../src/runConsole.js";
import type { TaskPageViewModel } from "../src/index.js";

describe("Vela React run console", () => {
  it("renders a single PM requirement entry without project dashboard controls", () => {
    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain("What should Vela deliver?");
    expect(html).toContain("/api/tasks");
    expect(html).toContain("Conduit sandbox");
    expect(html).not.toContain("GitHub Token");
    expect(html).not.toContain("Projects");
    expect(html).not.toContain("Supabase");
    expect(html).not.toContain("opencode");
  });

  it("renders the PM-to-PR evidence chain and review panel from a Vela snapshot view model", () => {
    const model = taskModel({
      stage: "verified",
      controls: { canAcceptPlan: true, canRun: true, canStop: true, canVerify: true, canRetry: true, canCreatePr: true }
    });

    const html = renderToStaticMarkup(<TaskPage model={model} />);

    expect(html).toContain("Requirement");
    expect(html).toContain("Skill Match");
    expect(html).toContain("Context Manifest");
    expect(html).toContain("Delivery Plan");
    expect(html).toContain("Change Artifact");
    expect(html).toContain("Verify Report");
    expect(html).toContain("Create PR");
    expect(html).toContain("data-action=\"accept-plan\"");
    expect(html).toContain("data-action=\"run\"");
    expect(html).toContain("data-action=\"stop\"");
    expect(html).toContain("data-panel-tab=\"diff\"");
    expect(html).toContain("data-panel-tab=\"logs\"");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).not.toContain("http://127.0.0.1:4096");
    expect(html).not.toContain("GITHUB_TOKEN");
  });

  it("maps clarifying and executing stages to different task input endpoints", () => {
    const clarifying = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "clarifying" })} />);
    const executing = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "executing", controls: { canStop: true } })} />);

    expect(clarifying).toContain("data-task-stage=\"clarifying\"");
    expect(clarifying).toContain("data-api-endpoint=\"/api/tasks/task-1/messages\"");
    expect(clarifying).toContain("data-api-clarifications=\"/api/tasks/task-1/clarifications\"");
    expect(executing).toContain("data-task-stage=\"executing\"");
    expect(executing).toContain("data-action=\"stop\"");
    expect(executing).toContain("data-api-endpoint=\"/api/tasks/task-1/abort\"");
  });

  it("opens the diff review panel by default for completed delivery stages", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "pr_ready" })} />);

    expect(html).toContain("data-review-panel=\"open\"");
    expect(html).toContain("data-active-tab=\"diff\"");
  });
});

function taskModel(input: {
  stage: TaskPageViewModel["task"]["stage"];
  controls?: Partial<TaskPageViewModel["controls"]>;
}): TaskPageViewModel {
  return {
    task: { id: "task-1", title: "Add word count", stage: input.stage },
    transcript: [
      { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
      { id: "event-2", role: "system", text: "Skill matched: frontend-display-derived-field" }
    ],
    artifacts: [
      { id: "artifact-1", kind: "requirement", status: "current" },
      { id: "artifact-2", kind: "dsl", status: "current" },
      { id: "artifact-3", kind: "skill_match", status: "current" },
      { id: "artifact-4", kind: "context_manifest", status: "current" },
      { id: "artifact-5", kind: "delivery_plan", status: "current" },
      { id: "artifact-6", kind: "change_artifact", status: "current" },
      { id: "artifact-7", kind: "verify_report", status: "current" }
    ],
    permissions: [{ id: "perm-1", title: "Approve write command", command: "npm test", risk: "Runs in worktree" }],
    controls: {
      canAcceptPlan: false,
      canRun: false,
      canStop: false,
      canVerify: false,
      canRetry: false,
      canCreatePr: false,
      ...input.controls
    },
    pr: { status: "ready", url: null },
    sidePanel: {
      open: true,
      activeTab: "diff",
      filesChanged: ["frontend/src/routes/Article/Article.jsx"],
      unifiedDiff: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+wordCount",
      logLines: ["executing prompt_async", "verification_completed passed"]
    }
  };
}
