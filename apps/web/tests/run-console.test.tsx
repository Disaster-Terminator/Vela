import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  HomePage,
  TaskPage,
  resolveThemeMode,
  themeToggleMeta,
  voiceButtonProps,
  homeExampleTasks,
  homeComposerSubmitState,
  nextReviewPanelState,
  stopComposerDraftState,
  shouldSubmitComposerKey
} from "../src/runConsole.js";
import { InlineWaveform } from "../src/components/InlineWaveform.js";
import type { TaskPageViewModel } from "../src/index.js";

describe("Vela React run console", () => {
  it("renders a Codex Web-shaped home composer with recent tasks and no dashboard controls", () => {
    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain("接下来我们需要编写什么代码？");
    expect(html).toContain("data-home-composer=\"vela-task-composer\"");
    expect(html).not.toContain("aria-current=\"page\" href=\"/\">任务</a>");
    expect(html).not.toContain("href=\"/api/workbench-target\"");
    expect(html).not.toContain("工作台");
    expect(html).toContain("data-recent-tasks");
    expect(html).toContain("data-composer-expanded=\"false\"");
    expect(html).toContain("/api/tasks");
    expect(html).toContain("描述任务");
    expect(html).toContain("开始你的第一个任务");
    expect(html).not.toContain("代码审查");
    expect(html).not.toContain("GitHub Token");
    expect(html).not.toContain("Projects");
    expect(html).not.toContain("Settings");
    expect(html).not.toContain("Supabase");
    expect(html).not.toContain("opencode");
  });

  it("shows the Conduit fork target in the home composer without the mock version selector", () => {
    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain("Disaster-Terminator/conduit-realworld-example-app");
    expect(html).not.toContain("Disaster-Terminator/R...");
    expect(html).not.toContain(">1x<");
  });

  it("uses L2 full-stack scenarios as the default home examples", () => {
    expect(homeExampleTasks).toHaveLength(3);
    expect(homeExampleTasks.join("\n")).toContain("后端");
    expect(homeExampleTasks.join("\n")).toContain("Article");
    expect(homeExampleTasks.join("\n")).toContain("模型");
    expect(homeExampleTasks.join("\n")).toContain("updatedAt");
    expect(homeExampleTasks.join("\n")).not.toContain("静态前端");
  });

  it("keeps home composer icon controls on a shared button box for visual alignment", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const iconButtonBlock = css.match(/\.composer-icon-button\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(iconButtonBlock).toContain("width: 36px;");
    expect(iconButtonBlock).toContain("height: 36px;");
    expect(iconButtonBlock).toContain("justify-content: center;");
    expect(iconButtonBlock).toContain("padding: 0;");
  });

  it("keeps recent task status badges from wrapping inside the home row", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const textColumnBlock = css.match(/\.recent-task-link > span:first-child\s*\{[^}]+\}/s)?.[0] ?? "";
    const statusBlock = css.match(/\.recent-task-diff\s*\{[^}]+\}/s)?.[0] ?? "";
    const statusBadgeBlock = css.match(/\.recent-task-diff \[data-slot="badge"\]\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(textColumnBlock).toContain("min-width: 0;");
    expect(statusBlock).toContain("flex: 0 0 auto;");
    expect(statusBlock).toContain("white-space: nowrap;");
    expect(statusBadgeBlock).toContain("white-space: nowrap;");
  });

  it("maps voice button states to clear labels, tooltips, and variants", () => {
    expect(voiceButtonProps("idle")).toMatchObject({ ariaLabel: "开始语音输入", tooltip: "语音输入", disabled: false, variant: "default" });
    expect(voiceButtonProps("starting")).toMatchObject({ ariaLabel: "正在启动语音识别", tooltip: "正在启动...", disabled: false, variant: "default" });
    expect(voiceButtonProps("listening")).toMatchObject({ ariaLabel: "停止语音输入", tooltip: "点击停止", disabled: false, variant: "active" });
    expect(voiceButtonProps("transcribing")).toMatchObject({ ariaLabel: "正在处理语音结果", tooltip: "处理中...", disabled: true, variant: "default" });
    expect(voiceButtonProps("denied")).toMatchObject({ ariaLabel: "麦克风权限被拒绝", tooltip: "请授权麦克风权限", disabled: false, variant: "error" });
    expect(voiceButtonProps("unsupported")).toMatchObject({ ariaLabel: "浏览器不支持语音识别", tooltip: "浏览器不支持，点击关闭", disabled: false, variant: "error" });
    expect(voiceButtonProps("error")).toMatchObject({ ariaLabel: "语音识别错误", tooltip: "语音识别出错，点击重试", disabled: false, variant: "error" });
  });

  it("aligns expanded home composer side actions on the controls row", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const formBlock = css.match(/\.home-task-form\s*\{[^}]+\}/s)?.[0] ?? "";
    const expandedFormBlock = css.match(/\.home-task-form-expanded\s*\{[^}]+\}/s)?.[0] ?? "";
    const leadingBaseBlock = css.match(/\.composer-leading-action\s*\{[^}]+\}/s)?.[0] ?? "";
    const quickActionsBaseBlock = css.match(/\.composer-quick-actions\s*\{[^}]+\}/s)?.[0] ?? "";
    const leadingBlock = css.match(/\.home-task-form-expanded \.composer-leading-action\s*\{[^}]+\}/s)?.[0] ?? "";
    const quickActionsBlock = css.match(/\.home-task-form-expanded \.composer-quick-actions\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(formBlock).toContain("--composer-actions-shift: -28px;");
    expect(expandedFormBlock).toContain("--composer-actions-shift: 0px;");
    expect(leadingBaseBlock).toContain("transform: translateY(var(--composer-actions-shift));");
    expect(quickActionsBaseBlock).toContain("transform: translateY(var(--composer-actions-shift));");
    expect(leadingBlock).not.toContain("grid-row: 1;");
    expect(quickActionsBlock).not.toContain("grid-row: 1;");
  });

  it("renders the home composer voice control with an accessible label and waveform", () => {
    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toMatch(/<button[^>]+aria-label="[^"]*语音[^"]*"[^>]+data-voice-active="false"/);
    expect(html).toContain('class="inline-waveform"');
    expect(html).toContain('data-active="false"');
    expect(html).toContain('class="composer-quick-actions"');
    expect(html).toContain('name="requirement"');
  });

  it("submits the home composer on Enter and keeps Shift+Enter for multiline input", () => {
    expect(shouldSubmitComposerKey({ key: "Enter", shiftKey: false, isComposing: false })).toBe(true);
    expect(shouldSubmitComposerKey({ key: "Enter", shiftKey: true, isComposing: false })).toBe(false);
    expect(shouldSubmitComposerKey({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
    expect(shouldSubmitComposerKey({ key: "a", shiftKey: false, isComposing: false })).toBe(false);
  });

  it("maps home composer submission state to immediate button feedback", () => {
    expect(homeComposerSubmitState(false)).toEqual({ ariaLabel: "开始任务", label: "发送", icon: "arrow", disabled: false });
    expect(homeComposerSubmitState(true)).toEqual({ ariaLabel: "正在创建任务", label: "发送中", icon: "loading", disabled: true });
  });

  it("resolves persisted theme mode and the next toggle action", () => {
    expect(resolveThemeMode("light")).toBe("light");
    expect(resolveThemeMode("dark")).toBe("dark");
    expect(resolveThemeMode("graphite")).toBe("dark");
    expect(resolveThemeMode(null)).toBe("dark");

    expect(themeToggleMeta("dark")).toEqual({
      ariaLabel: "切换到浅色模式",
      title: "浅色模式",
      nextMode: "light",
      icon: "sun"
    });
    expect(themeToggleMeta("light")).toEqual({
      ariaLabel: "切换到深色模式",
      title: "深色模式",
      nextMode: "dark",
      icon: "moon"
    });
  });

  it("keeps home task/archive switching anchored to the list surface", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const htmlBlock = css.match(/html\s*\{[^}]+\}/s)?.[0] ?? "";
    const listBlock = css.match(/\.recent-task-list\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(htmlBlock).toContain("scrollbar-gutter: stable;");
    expect(listBlock).toContain("min-height:");
    expect(listBlock).toContain("overflow-anchor: none;");
  });

  it("constrains the home composer to a max height with internal scroll for long text", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const textareaBlock = css.match(/\.home-task-form \[data-slot="textarea"\]\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(textareaBlock).toContain("overflow-y: auto;");
    expect(textareaBlock).toContain("max-height: 200px;");
  });

  it("keeps blocking question cards compact enough to live in the bottom composer dock", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const blockedQuestionBlock = css.match(/\.task-input-blocked \.question-request\s*\{[^}]+\}/s)?.[0] ?? "";
    const blockedPermissionBlock = css.match(/\.task-input-blocked \.permission-request\s*\{[^}]+\}/s)?.[0] ?? "";
    const questionHeaderBlock = css.match(/\.question-request > \[data-slot="card-header"\]\s*\{[^}]+\}/s)?.[0] ?? "";
    const questionContentBlock = css.match(/\.question-request > \[data-slot="card-content"\]\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(blockedQuestionBlock).toContain("width: min(100%, 860px);");
    expect(blockedQuestionBlock).not.toContain("overflow-y:");
    expect(blockedPermissionBlock).toContain("width: min(100%, 860px);");
    expect(blockedPermissionBlock).toContain("height: clamp(");
    expect(blockedPermissionBlock).toContain("display: flex;");
    expect(blockedPermissionBlock).not.toContain("overflow-y:");
    expect(questionHeaderBlock).toContain("padding: 12px 16px 6px;");
    expect(questionContentBlock).toContain("padding: 6px 16px 14px;");
  });

  it("keeps task cards readable in light theme", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const taskCardLightBlock = css.match(/:root\[data-theme="light"\] \.delivery-plan-card,[\s\S]*?:root\[data-theme="light"\] \.runtime-relaunch\s*\{[^}]+\}/s)?.[0] ?? "";
    const homeExampleLightBlock = css.match(/:root\[data-theme="light"\] \.delivery-plan-card,[\s\S]*?:root\[data-theme="light"\] \.home-example-card,[\s\S]*?:root\[data-theme="light"\] \.runtime-relaunch\s*\{[^}]+\}/s)?.[0] ?? "";
    const homeExampleHoverLightBlock = css.match(/:root\[data-theme="light"\] \.home-example-card:hover\s*\{[^}]+\}/s)?.[0] ?? "";
    const questionOptionLightBlock = css.match(/:root\[data-theme="light"\] \.question-option,[\s\S]*?:root\[data-theme="light"\] \.tool-event code\s*\{[^}]+\}/s)?.[0] ?? "";
    const toolTitleLightBlock = css.match(/:root\[data-theme="light"\] \.ai-tool-event-title strong,[\s\S]*?:root\[data-theme="light"\] \.delivery-elapsed-link:hover\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(taskCardLightBlock).toContain("background: #ffffff;");
    expect(taskCardLightBlock).toContain("color: var(--text);");
    expect(homeExampleLightBlock).toContain(":root[data-theme=\"light\"] .home-example-card");
    expect(homeExampleLightBlock).toContain("background: #ffffff;");
    expect(homeExampleLightBlock).toContain("color: var(--text);");
    expect(homeExampleHoverLightBlock).toContain("background: var(--surface-panel-muted);");
    expect(questionOptionLightBlock).toContain("background: var(--surface-panel-muted);");
    expect(questionOptionLightBlock).toContain("color: var(--code-text);");
    expect(toolTitleLightBlock).toContain("color: var(--text);");
  });

  it("renders recent tasks from Vela API data instead of a hardcoded sample", () => {
    const archiveCalls: string[] = [];
    const html = renderToStaticMarkup(
      <HomePage
        tasks={[
          {
            id: "task-1",
            title: "文章详情页新增字数统计",
            stage: "skill_matched",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z"
          }
        ]}
        onArchiveTask={(taskId) => archiveCalls.push(taskId)}
      />
    );

    expect(html).toContain("/tasks/task-1");
    expect(html).toContain("文章详情页新增字数统计");
    expect(html).toContain("过去 7 天 · 1");
    expect(html).toContain("task-1");
    expect(html).toContain("已匹配");
    expect(html).toContain("data-action=\"archive-task\"");
    expect(html).toContain("aria-label=\"归档任务\"");
    expect(html).toContain("Conduit sandbox");
    expect(html).not.toContain("Audit and tighten documentation");
    expect(archiveCalls).toEqual([]);
  });

  it("routes completed active runtime tasks through the OpenCode shell", () => {
    const html = renderToStaticMarkup(
      <HomePage
        tasks={[
          {
            id: "task-pr-ready",
            title: "最后编辑时间任务",
            stage: "pr_ready",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z"
          }
        ]}
      />
    );

    expect(html).toContain('href="/tasks/task-pr-ready/run"');
    expect(html).not.toContain('href="/tasks/task-pr-ready"');
  });

  it("renders archived tasks in the archive view with an unarchive hover action", () => {
    const html = renderToStaticMarkup(
      <HomePage
        taskView="archived"
        taskTotal={33}
        tasks={[
          {
            id: "task-1",
            title: "文章详情页新增字数统计",
            stage: "pr_created",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z",
            archivedAt: "2026-05-24T00:00:00.000Z"
          }
        ]}
      />
    );

    expect(html).toContain("aria-current=\"page\">归档");
    expect(html).toContain("归档 · 33");
    expect(html).toContain('href="/tasks/task-1"');
    expect(html).not.toContain('href="/tasks/task-1/run"');
    expect(html).toContain("data-action=\"unarchive-task\"");
    expect(html).toContain("data-action=\"delete-task\"");
    expect(html).toContain("aria-label=\"取消归档\"");
    expect(html).toContain("aria-label=\"删除归档任务\"");
    expect(html).not.toContain("开始你的第一个任务");
  });

  it("does not render stale list rows whose archive state does not match the selected view", () => {
    const html = renderToStaticMarkup(
      <HomePage
        taskView="active"
        taskTotal={2}
        tasks={[
          {
            id: "active-task",
            title: "Active task",
            stage: "created",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z",
            archivedAt: null
          },
          {
            id: "stale-archived-task",
            title: "Stale archived task",
            stage: "created",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z",
            archivedAt: "2026-05-24T00:00:00.000Z"
          }
        ]}
      />
    );

    expect(html).toContain("Active task");
    expect(html).not.toContain("Stale archived task");
  });

  it("does not render active rows from a stale response in the archive view", () => {
    const html = renderToStaticMarkup(
      <HomePage
        taskView="archived"
        taskTotal={2}
        tasks={[
          {
            id: "active-task",
            title: "Active task",
            stage: "created",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z",
            archivedAt: null
          },
          {
            id: "archived-task",
            title: "Archived task",
            stage: "created",
            createdAt: "2026-05-23T00:00:00.000Z",
            updatedAt: "2026-05-23T00:00:00.000Z",
            archivedAt: "2026-05-24T00:00:00.000Z"
          }
        ]}
      />
    );

    expect(html).not.toContain("Active task");
    expect(html).toContain("Archived task");
  });

  it("does not flash first-task example cards while recent tasks are still loading", () => {
    const html = renderToStaticMarkup(<HomePage tasks={[]} tasksLoaded={false} />);

    expect(html).not.toContain("开始你的第一个任务");
    expect(html).not.toContain("文章详情页新增字数统计，并展示预计阅读时间。");
    expect(html).toContain("data-recent-tasks-loading=\"true\"");
  });

  it("renders task search as an inline tabs control instead of a separate modal", () => {
    const html = renderToStaticMarkup(<HomePage taskSearch="draft" />);

    expect(html).toContain('data-task-search="true"');
    expect(html).toContain('placeholder="按标题、分支或环境搜索"');
    expect(html).toContain('data-search-expanded="true"');
    expect(html).not.toContain(">搜索任务<");
  });

  it("renders a Codex Web-shaped completed delivery report and review panel from a Vela snapshot view model", () => {
    const model = taskModel({
      stage: "verified",
      controls: { canCreatePr: true }
    });

    const html = renderToStaticMarkup(<TaskPage model={model} />);

    expect(html).toContain("创建 PR");
    expect(html).toContain("data-vela-task-shell=\"true\"");
    expect(html).toContain("data-task-shell=\"true\"");
    expect(html).toContain("data-task-mode=\"completed\"");
    expect(html).toContain("data-task-transcript");
    expect(html).toContain("data-delivery-report");
    expect(html).toContain("data-delivery-section=\"summary\"");
    expect(html).toContain("data-delivery-section=\"testing\"");
    expect(html).toContain("总结");
    expect(html).toContain("验证");
    expect(html).not.toContain("Summary");
    expect(html).not.toContain("Testing");
    expect(html).toContain("完成请求：文章详情页新增字数统计");
    expect(html).toContain("更新 1 个文件：frontend/src/routes/Article/Article.jsx（+1 -0）。");
    expect(html).not.toContain("任务已完成，变更摘要等待运行时产物补全。");
    expect(html).toContain("data-delivery-files-card");
    expect(html).not.toContain("data-artifact-gate-card");
    expect(html).not.toContain("Requirement DSL");
    expect(html).not.toContain("Delivery Plan");
    expect(html).not.toContain("data-stage-rail=\"true\"");
    expect(html).toContain("data-task-resizable-split=\"true\"");
    expect(html).toContain("data-group=\"true\"");
    expect(html).toContain("id=\"task-task-1-review-layout\"");
    expect(html).toContain("data-testid=\"task-transcript\"");
    expect(html).toContain("data-testid=\"task-review\"");
    expect(html).toContain("data-testid=\"task-review-resizer\"");
    expect(html).toContain("role=\"separator\"");
    expect(html).toContain("data-scroll-region=\"left\"");
    expect(html).toContain("data-scroll-region=\"right\"");
    expect(html).toContain("data-review-panel-min=\"50\"");
    expect(html).toContain("data-open-diff-trigger");
    expect(html).not.toContain("data-action=\"accept-plan\"");
    expect(html).toContain("data-panel-tab=\"diff\"");
    expect(html).toContain("data-panel-tab=\"logs\"");
    expect(html).not.toContain("data-panel-tab=\"verify\"");
    expect(html).not.toContain("data-panel-tab=\"artifact\"");
    expect(html).not.toContain("data-panel-content=\"verify\"");
    expect(html).not.toContain("data-panel-content=\"artifact\"");
    expect(html).not.toContain("data-artifact-open-panel");
    expect(html).not.toContain("data-artifact-actions=\"delivery_plan\"");
    expect(html).not.toContain("data-action=\"revise-plan\"");
    expect(html).not.toContain("data-artifact-actions=\"verify_report\"");
    expect(html).not.toContain("data-artifact-actions=\"pr_artifact\"");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).not.toContain("http://127.0.0.1:4096");
    expect(html).not.toContain("GITHUB_TOKEN");
    expect(html).not.toContain("data-run-progress-notice");
    expect(html).not.toContain("evidence-chain");
  });

  it("renders a working theme toggle in the task header", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "verified" })} />);

    expect(html).toContain('data-theme-toggle="true"');
    expect(html).toContain('aria-label="切换到浅色模式"');
    expect(html).toContain('title="浅色模式"');
  });

  it("replaces mock delivery versions with an elapsed-time logs shortcut", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "verified" })} />);

    expect(html).toContain('data-delivery-elapsed-link="true"');
    expect(html).toContain('data-action="open-logs"');
    expect(html).toContain("已工作");
    expect(html).not.toContain("data-delivery-version=");
    expect(html).not.toContain("版本 1");
  });

  it("keeps the delivery report out of running task transcripts", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "executing", controls: { canStop: true }, sidePanel: { activeTab: "logs" } })} />);

    expect(html).not.toContain("data-delivery-report");
    expect(html).not.toContain("data-artifact-gate-card");
    expect(html).toContain("data-role=\"user\"");
  });

  it("renders running OpenCode output inline without opening the review drawer", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "executing",
          controls: { canStop: true },
          transcript: [
            { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
            { id: "event-2", role: "system", text: "shell npm run build -w frontend" },
            {
              id: "event-3",
              role: "assistant",
              text: "正在修改 frontend/src/routes/Article/Article.jsx",
              tool: {
                subtype: "runtime.tool.started",
                tool: "shell",
                command: "npm run build -w frontend",
                targetFiles: ["frontend/src/routes/Article/Article.jsx"],
                status: "running"
              }
            }
          ],
          sidePanel: { open: false, activeTab: "logs", logLines: ["shell npm run build -w frontend"] }
        })}
      />
    );

    expect(html).toContain('data-runtime-live-log="true"');
    expect(html).toContain("终端");
    expect(html).toContain("执行中");
    expect(html).not.toContain(">Shell<");
    expect(html).not.toContain(">executing<");
    expect(html).toContain("npm run build -w frontend");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).toContain('data-task-layout="single"');
    expect(html).not.toContain('data-review-panel="open"');
    expect(html).not.toContain('data-testid="task-review"');
  });

  it("shows the accepted delivery plan inline before execution starts", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "waiting_user",
          controls: { canAcceptPlan: true },
          plan: {
            goal: "文章详情页新增字数统计",
            files: ["frontend/src/routes/Article/Article.jsx"],
            steps: ["计算正文中文章字数", "展示预计阅读时间"],
            verifyCommands: ["pnpm test"],
            risks: ["Markdown body may be empty"]
          },
          sidePanel: { open: false, activeTab: "logs" }
        })}
      />
    );

    expect(html).toContain('data-delivery-plan-card="true"');
    expect(html).toContain("文章详情页新增字数统计");
    expect(html).toContain("计算正文中文章字数");
    expect(html).toContain("展示预计阅读时间");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).toContain("pnpm test");
    expect(html).toContain("Markdown body may be empty");
    expect(html).toContain('data-action="accept-plan"');
    expect(html).toContain('data-action="revise-plan"');
  });

  it("does not keep the delivery plan as a persistent running card after execution starts", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "executing",
          controls: { canStop: true },
          plan: {
            goal: "文章详情页新增字数统计",
            files: ["frontend/src/routes/Article/Article.jsx"],
            steps: ["计算正文中文章字数"],
            verifyCommands: ["pnpm test"],
            risks: []
          },
          transcript: [{ id: "event-agent", role: "assistant", text: "I am applying the accepted plan." }],
          sidePanel: { open: false, activeTab: "logs" }
        })}
      />
    );

    expect(html).toContain("I am applying the accepted plan.");
    expect(html).not.toContain('data-delivery-plan-card="true"');
    expect(html).not.toContain('data-action="run"');
    expect(html).toContain('data-action="stop"');
  });

  it("keeps internal stage and diagnostic messages out of running task transcripts", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "waiting_user",
          transcript: [
            { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
            { id: "event-2", role: "system", text: "Stage: clarifying" },
            { id: "event-3", role: "system", text: "DSL fallback: model DSL failed validation: intent: Required" },
            { id: "event-4", role: "system", text: "Context evidence: frontend/src/routes/Article/Article.jsx" }
          ]
        })}
      />
    );

    expect(html).toContain("文章详情页新增字数统计");
    expect(html).toContain("Context evidence");
    expect(html).not.toContain("Stage: clarifying");
    expect(html).not.toContain("DSL fallback");
  });

  it("keeps failed and cancelled tasks in the completed delivery layout with logs open", () => {
    const failed = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "failed" })} />);
    const cancelled = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "cancelled" })} />);

    expect(failed).toContain("data-task-mode=\"completed\"");
    expect(failed).toContain("data-delivery-report");
    expect(failed).toContain("data-active-tab=\"logs\"");
    expect(cancelled).toContain("data-task-mode=\"completed\"");
    expect(cancelled).toContain("data-delivery-report");
    expect(cancelled).toContain("data-active-tab=\"logs\"");
  });

  it("does not promote raw runtime stage markers into the completed delivery summary", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "verified",
          transcript: [
            { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
            { id: "event-2", role: "system", text: "clarifying stage_transitioned" },
            { id: "event-3", role: "assistant", text: "新增了字数统计和预计阅读时间。" }
          ]
        })}
      />
    );

    expect(html).toContain("新增了字数统计和预计阅读时间。");
    expect(html).not.toContain("stage_transitioned");
  });

  it("keeps internal diagnostics and stage labels out of the completed delivery report", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "pr_created",
          transcript: [
            { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
            { id: "event-2", role: "system", text: "Stage: verified" },
            { id: "event-3", role: "system", text: "DSL fallback: model DSL failed validation: intent: Required" },
            { id: "event-4", role: "assistant", text: "新增了字数统计和预计阅读时间。" }
          ],
          sidePanel: {
            logLines: [
              "2026-05-26 created message_received DSL fallback: model DSL failed validation: intent: Required",
              "2026-05-26 executing runtime.tool.completed bash npm run build",
              "2026-05-26 verifying verification_completed passed"
            ]
          }
        })}
      />
    );

    expect(html).toContain("新增了字数统计和预计阅读时间。");
    expect(html).not.toContain("npm run build");
    expect(html).toContain("verification_completed");
    expect(html).not.toContain("verification_completed passed");
    expect(html).not.toContain("DSL fallback");
    expect(html).not.toContain("Stage: verified");
  });

  it("renders archived logs from semantic runtime timeline instead of raw log strings", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "failed",
          sidePanel: {
            open: true,
            activeTab: "logs",
            runtimeTimeline: [
              {
                id: "timeline-tool",
                kind: "tool",
                title: "pnpm test",
                command: "pnpm test",
                filePath: "frontend/src/routes/Article/Article.jsx",
                tool: "bash",
                status: "completed",
                stage: "executing",
                createdAt: "2026-05-27T00:00:00.000Z"
              },
              {
                id: "timeline-permission",
                kind: "permission",
                title: "Approve shell command",
                command: "rm -rf dist",
                body: "Deletes build output",
                status: "pending",
                stage: "waiting_permission",
                createdAt: "2026-05-27T00:00:01.000Z"
              },
              {
                id: "timeline-error",
                kind: "error",
                title: "execution_failed",
                body: "构建失败",
                stage: "failed",
                createdAt: "2026-05-27T00:00:02.000Z"
              }
            ],
            logLines: [
              "2026-05-26 executing message.part.updated bash cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && pnpm test completed",
              "2026-05-26 waiting_permission permission_requested bash rm -rf dist",
              "2026-05-26 failed error execution_failed"
            ]
          }
        })}
      />
    );

    expect(html).toContain('data-runtime-operation-kind="shell"');
    expect(html).toContain("终端");
    expect(html).not.toContain(">Shell<");
    expect(html).toContain("pnpm test");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).toContain("Approve shell command");
    expect(html).toContain("Deletes build output");
    expect(html).toContain("等待确认");
    expect(html).toContain('data-runtime-operation-kind="error"');
    expect(html).not.toContain("已执行");
    expect(html).not.toContain(">completed<");
    expect(html).not.toContain(">pending<");
    expect(html).toContain("失败");
    expect(html).not.toContain(">failed<");
    expect(html).not.toContain("message.part.updated");
    expect(html).not.toContain("/home/raystorm/projects/Vela/.vela-worktrees/task-1");
    expect(html).not.toContain('data-log-group=');
    expect(html).not.toContain("Decisions");
    expect(html).not.toContain("Lifecycle");
    expect(html).not.toContain('data-log-line="true"');
  });

  it("keeps OpenCode execution prompt and operational chatter out of completed delivery summaries", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "pr_created",
          transcript: [
            { id: "event-1", role: "user", text: "在 Profile 页面新增 About Me 标签页，展示用户简介。" },
            {
              id: "event-2",
              role: "assistant",
              text: "2026-05-26T13:38:56.437Z executing message.part.updated You are executing a Vela PM-to-PR task in the configured git worktree.\n\nExecution contract: {...}\n\nDelivery plan: {...}"
            },
            { id: "event-3", role: "assistant", text: "2026-05-26T13:39:36.044Z executing message.part.updated Running frontend build command for verification." },
            { id: "event-4", role: "assistant", text: "2026-05-26T13:39:43.008Z executing message.part.updated Installing frontend dependencies first then running the build:" },
            {
              id: "event-5",
              role: "assistant",
              text: "Done. Modified `frontend/src/components/Profile/AboutMe.jsx` to add the About Me tab and verified the frontend build."
            }
          ]
        })}
      />
    );

    expect(html).toContain("Done. Modified");
    expect(html).not.toContain("You are executing a Vela PM-to-PR task");
    expect(html).not.toContain("Execution contract");
    expect(html).not.toContain("Running frontend build command");
    expect(html).not.toContain("Installing frontend dependencies");
  });

  it("keeps completed report testing lines compact without mining raw tool logs", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "failed",
          sidePanel: {
            open: true,
            activeTab: "logs",
            logLines: [
              "2026-05-26T13:38:56.437Z executing message.part.updated You are executing a Vela PM-to-PR task in the configured git worktree. Apply only the accepted delivery plan.",
              "2026-05-26T13:39:36.044Z executing message.part.updated Running frontend build command for verification.",
              "2026-05-26T13:39:43.008Z executing message.part.updated Installing frontend dependencies first then running the build:",
              "2026-05-26 executing message.part.updated bash cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && npm run build -w frontend",
              "2026-05-26 executing message.part.updated bash cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && rtk npm run build -w frontend",
              "2026-05-26T13:39:52.955Z executing message.part.updated Frontend build passed, the task is completed.",
              "2026-05-26 verifying verification_completed"
            ]
          }
        })}
      />
    );
    const testingHtml = deliveryTestingSection(html);

    expect(testingHtml).not.toContain("npm run build -w frontend");
    expect(testingHtml).toContain("verification_completed");
    expect(testingHtml).not.toContain("/home/raystorm");
    expect(testingHtml).not.toContain("You are executing a Vela PM-to-PR task");
    expect(testingHtml).not.toContain("Running frontend build command");
    expect(testingHtml).not.toContain("Installing frontend dependencies");
    expect(testingHtml).not.toContain("Frontend build passed");
    expect(html).not.toContain("/home/raystorm/projects/Vela/.vela-worktrees/task-1");
  });

  it("summarizes completed runtime output from the accepted requirement and diff when no assistant final text exists", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "pr_created",
          transcript: [{ id: "event-1", role: "user", text: "文章详情页新增字数统计，并展示预计阅读时间。" }],
          sidePanel: {
            filesChanged: ["frontend/src/routes/Article/Article.jsx"],
            unifiedDiff: [
              "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx",
              "+++ b/frontend/src/routes/Article/Article.jsx",
              "+  const wordCount = 0;",
              "+  const readingTimeMinutes = 0;"
            ].join("\n"),
            logLines: ["2026-05-26 verifying verification_completed"]
          },
          pr: { status: "created", url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/6" }
        })}
      />
    );

    expect(html).toContain("完成请求：文章详情页新增字数统计，并展示预计阅读时间。");
    expect(html).toContain("更新 1 个文件：frontend/src/routes/Article/Article.jsx（+2 -0）。");
    expect(html).toContain("PR 已创建，可在页面右上角查看。");
    expect(html).not.toContain("任务已完成，变更摘要等待运行时产物补全。");
  });

  it("uses Chinese labels for PR creation and viewing controls", () => {
    const createHtml = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "pr_ready", controls: { canCreatePr: true } })} />);
    const viewHtml = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "pr_created",
          pr: { status: "created", url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/7" }
        })}
      />
    );

    expect(createHtml).toContain("创建 PR");
    expect(createHtml).not.toContain("Create PR");
    expect(viewHtml).toContain("查看 PR");
    expect(viewHtml).toContain("#7");
    expect(viewHtml).not.toContain("#1");
    expect(viewHtml).not.toContain("View PR");
  });

  it("renders PR-ready gate reasons when PR creation is blocked", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "executing",
          controls: { canCreatePr: false },
          pr: { status: "not_ready", url: null },
          prReadyGate: {
            ready: false,
            reasons: ["missing_pr_handoff", "verification_missing"]
          }
        })}
      />
    );

    expect(html).toContain("data-pr-ready-gate");
    expect(html).toContain("PR 未就绪：缺少 .vela/pr.md、缺少验证通过证据");
    expect(html).not.toContain("创建 PR");
  });

  it("renders repair reasons without exposing PR creation", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "needs_repair",
          controls: { canCreatePr: false },
          repair: {
            reason: "plugin_verification_failed",
            message: "代码改动后没有重新运行验证，已阻止进入 PR-ready。"
          },
          pr: { status: "not_ready", url: null }
        })}
      />
    );

    expect(html).toContain("代码改动后没有重新运行验证，已阻止进入 PR-ready。");
    expect(html).not.toContain("创建 PR");
  });

  it("renders OpenCode event surfaces through reusable AI event cards", () => {
    const model = taskModel({
      stage: "executing",
      controls: { canStop: true },
      permissions: [{ id: "perm-1", title: "Approve write command", command: "npm test", risk: "Runs in worktree", patterns: ["npm test"] }],
      transcript: [
        { id: "event-user", role: "user", text: "文章详情页新增字数统计" },
        {
          id: "event-question",
          role: "system",
          text: "哪些页面需要改？",
          question: {
            questionId: "public-question-1",
            questions: [
              {
                header: "Scope",
                question: "哪些页面需要改？",
                options: [
                  { label: "Article", description: "文章详情页" },
                  { label: "Profile", description: "个人页" }
                ],
                multiple: true,
                custom: true
              }
            ]
          }
        },
        {
          id: "event-tool",
          role: "system",
          text: "pnpm test",
          tool: {
            subtype: "runtime.tool.completed",
            tool: "bash",
            title: "pnpm test",
            command: "pnpm test",
            targetFiles: ["apps/web/src/runConsole.tsx"],
            status: "completed"
          }
        }
      ]
    });

    const html = renderToStaticMarkup(<TaskPage model={model} />);

    expect(html).toContain('data-ai-event-card="question"');
    expect(html).toContain('data-ai-event-card="tool"');
    expect(html).toContain('data-task-input-blocked="question"');
    expect(html).toContain('data-question-id="public-question-1"');
    expect(html).toContain('data-api-endpoint="/api/tasks/task-1/questions/public-question-1/respond"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain("手动输入答案");
    expect(html).toContain('data-tool-status="completed"');
    expect(html).not.toContain("已执行");
    expect(html).toContain("apps/web/src/runConsole.tsx");
    expect(html).toContain("pnpm test");
    expect(html).not.toContain("runtime.tool.completed");
    expect(html).not.toContain(">completed<");
    expect(html).not.toContain('data-permission-id="perm-1"');
    expect(html).not.toContain("backend-question");
    expect(html).not.toContain("ses_secret");
  });

  it("renders OpenCode question requests as a one-question wizard instead of stacked fields", () => {
    const model = taskModel({
      stage: "executing",
      transcript: [
        { id: "event-user", role: "user", text: "文章详情页新增字数统计" },
        {
          id: "event-question",
          role: "system",
          text: "需要确认两个细节",
          question: {
            questionId: "public-question-1",
            questions: [
              {
                header: "Scope",
                question: "派生信息展示在哪里？",
                options: [
                  { label: "Article header", description: "放在标题和作者信息附近" },
                  { label: "Article footer", description: "放在正文结束后" }
                ],
                multiple: false,
                custom: true
              },
              {
                header: "Empty content",
                question: "正文为空时如何展示？",
                options: [
                  { label: "Show zero", description: "字数为 0，阅读时间为 1 分钟" },
                  { label: "Hide metadata", description: "不展示派生信息" }
                ],
                multiple: false,
                custom: true
              }
            ]
          }
        }
      ]
    });

    const html = renderToStaticMarkup(<TaskPage model={model} />);

    expect(html).toContain('data-question-wizard="true"');
    expect(html).toContain('data-current-question-index="0"');
    expect(html).toContain('data-question-progress-segment="0"');
    expect(html).toContain('data-question-progress-segment="1"');
    expect(html).toContain('data-question-progress-segment="review"');
    expect(html).toContain('aria-label="确认答案"');
    expect(html).toContain("派生信息展示在哪里？");
    expect(html).toContain("Article header");
    expect(html).toContain("放在标题和作者信息附近");
    expect(html).toContain('data-action="open-custom-answer"');
    expect(html).toContain("手动输入答案");
    expect(html).not.toContain('name="question-0-custom"');
    expect(html).not.toContain("正文为空时如何展示？");
    expect(html).not.toContain("Hide metadata");
  });

  it("maps clarifying and executing stages to different task input endpoints", () => {
    const clarifying = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "clarifying", sidePanel: { open: false } })} />);
    const executing = renderToStaticMarkup(
      <TaskPage model={taskModel({ stage: "executing", controls: { canStop: true }, sidePanel: { activeTab: "logs" } })} />
    );

    expect(clarifying).toContain("data-task-stage=\"clarifying\"");
    expect(clarifying).toContain("data-task-mode=\"running\"");
    expect(clarifying).toContain("data-task-layout=\"single\"");
    expect(clarifying).toContain("data-scroll-region=\"page\"");
    expect(clarifying).toContain("data-api-endpoint=\"/api/tasks/task-1/messages\"");
    expect(clarifying).toContain("data-api-clarifications=\"/api/tasks/task-1/clarifications\"");
    expect(executing).toContain("data-task-stage=\"executing\"");
    expect(executing).toContain("data-task-mode=\"running\"");
    expect(executing).toContain("data-task-layout=\"single\"");
    expect(executing).toContain("data-scroll-region=\"page\"");
    expect(executing).not.toContain("data-scroll-region=\"right\"");
    expect(executing).not.toContain("data-review-panel=\"open\"");
    expect(executing).toContain("data-action=\"stop\"");
    expect(executing).toContain("data-api-endpoint=\"/api/tasks/task-1/abort\"");
  });

  it("renders task action failures inline instead of replacing the task page", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "clarifying", sidePanel: { open: false } })} actionError="操作失败：task has no runtime binding" />);

    expect(html).toContain("data-task-action-error");
    expect(html).toContain("操作失败：task has no runtime binding");
    expect(html).toContain("data-vela-api=\"task-input\"");
  });

  it("warns when a task cannot continue because it has no runtime binding", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "clarifying",
          runtimeNotice: "这个历史任务缺少运行时绑定，需要用同一需求创建新的 runtime 任务。",
          sidePanel: { open: false }
        })}
      />
    );

    expect(html).toContain("data-runtime-binding-warning");
    expect(html).toContain("这个历史任务缺少运行时绑定");
    expect(html).toContain("data-runtime-relaunch=\"true\"");
    expect(html).toContain("重新创建 runtime 任务");
    expect(html).not.toContain("data-vela-api=\"task-input\"");
  });

  it("blocks task creation when the connected API is not runtime-capable", () => {
    const html = renderToStaticMarkup(<HomePage runtimeStatus={{ mode: "chat_only", missing: [] }} />);

    expect(html).toContain("data-runtime-mode=\"chat_only\"");
    expect(html).not.toContain("data-runtime-mode-warning");
    expect(html).not.toContain("当前连接的 Vela API 不是 runtime 模式");
    expect(html).toContain("disabled=\"\"");
  });

  it("blocks task creation when the OpenCode server endpoint is unreachable", () => {
    const html = renderToStaticMarkup(
      <HomePage runtimeStatus={{ mode: "unreachable", missing: [], runtimeUnavailableReason: "OpenCode server is unreachable: fetch failed" }} />
    );

    expect(html).toContain("data-runtime-mode=\"unreachable\"");
    expect(html).toContain("aria-label=\"运行时不可用\"");
    expect(html).toContain("disabled=\"\"");
  });

  it("does not flash a runtime warning while the home runtime check is still loading", () => {
    const html = renderToStaticMarkup(<HomePage runtimeStatus={{ mode: "checking", missing: [] }} />);

    expect(html).toContain("data-runtime-mode=\"checking\"");
    expect(html).not.toContain("data-runtime-mode-warning");
    expect(html).not.toContain("正在确认 Vela runtime 连接");
  });

  it("does not expose a second Run action after the plan has been accepted", () => {
    const html = renderToStaticMarkup(
      <TaskPage model={taskModel({ stage: "executing", controls: { canRun: true, canStop: false }, sidePanel: { open: false } })} />
    );

    expect(html).not.toContain('data-action="run"');
    expect(html).not.toContain('data-api-endpoint="/api/tasks/task-1/run"');
    expect(html).not.toContain('data-action="stop"');
    expect(html).not.toContain('data-api-endpoint="/api/tasks/task-1/abort"');
  });

  it("renders the task input voice control with accessible mic and stable waveform cluster", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "executing", controls: { canStop: true } })} />);

    expect(html).toContain('class="task-input-voice-actions"');
    expect(html).toMatch(/<button[^>]+aria-label="[^"]*语音[^"]*"[^>]+data-voice-active="false"/);
    expect(html).toContain('class="inline-waveform"');
    expect(html).toContain('aria-label="任务语音输入波形"');
    expect(html).toContain('name="message"');
    expect(html).toContain('data-primary-action-empty="stop"');
    expect(html).toContain('data-primary-action-draft="send"');
    expect(html).toContain('data-action="stop"');
    expect(html).toContain("停止");
    expect(html).not.toContain('>Send</button>');
    expect(html).not.toContain('>Stop</button>');
    expect(html.match(/data-action="stop"/g)).toHaveLength(1);
  });

  it("blocks the task input while native OpenCode permission is pending", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "waiting_permission",
          permissions: [
            {
              id: "perm-1",
              title: "Approve write command",
              command: "npm test",
              risk: "Runs in worktree",
              patterns: ["npm test"],
              always: ["npm *"]
            }
          ]
        })}
      />
    );

    expect(html).toContain('data-task-input-blocked="permission"');
    expect(html).toContain('data-action="allow-permission-once"');
    expect(html).toContain('data-api-endpoint="/api/tasks/task-1/permissions/perm-1/respond"');
    expect(html).toContain('data-action="open-permission-always"');
    expect(html).toContain('data-action="open-permission-reject"');
    expect(html).not.toContain('name="permission-reject-message"');
    expect(html).not.toContain('name="message"');
    expect(html).not.toContain('data-action="stop"');
  });

  it("keeps persistent progress surfaces out of the scrolling transcript", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "executing", sidePanel: { activeTab: "logs" } })} />);

    expect(html).not.toContain("data-run-progress-notice");
    expect(html).not.toContain("evidence-chain");
    expect(html).not.toContain("run-summary-grid");
    expect(html).not.toContain("Artifacts");
    expect(html).not.toContain("Permissions");
  });

  it("keeps the task transcript scroll region separate from the bottom composer dock", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "waiting_question" })} />);

    expect(html).toContain('class="task-transcript-scroll"');
    expect(html).toContain('data-task-transcript-scroll="true"');
    expect(html).toContain('class="task-composer-dock"');
    expect(html).toContain('data-task-composer-dock="true"');
    expect(html.indexOf('data-task-transcript-scroll="true"')).toBeLessThan(html.indexOf('data-task-composer-dock="true"'));
  });

  it("keeps blocking question cards in the composer dock without inner scrollbars or horizontal options", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const transcriptBlock = css.match(/\.task-transcript\s*\{[^}]+\}/s)?.[0] ?? "";
    const scrollBlock = css.match(/\.task-transcript-scroll\s*\{[^}]+\}/s)?.[0] ?? "";
    const blockedQuestionScrollBlock = css.match(/\.task-transcript:has\(\[data-task-input-blocked="question"\]\) \.task-transcript-scroll\s*\{[^}]+\}/s)?.[0] ?? "";
    const blockedPermissionScrollBlock = css.match(/\.task-transcript:has\(\[data-task-input-blocked="permission"\]\) \.task-transcript-scroll\s*\{[^}]+\}/s)?.[0] ?? "";
    const dockBlock = css.match(/\.task-composer-dock\s*\{[^}]+\}/s)?.[0] ?? "";
    const dockInnerBlock = css.match(/\.task-composer-dock > \.task-input\s*\{[^}]+\}/s)?.[0] ?? "";
    const transcriptChildBlock = css.match(/\.task-transcript-scroll > \*\s*\{[^}]+\}/s)?.[0] ?? "";
    const blockedQuestionBlock = css.match(/\.task-input-blocked \.question-request\s*\{[^}]+\}/s)?.[0] ?? "";
    const blockedPermissionBlock = css.match(/\.task-input-blocked \.permission-request\s*\{[^}]+\}/s)?.[0] ?? "";
    const optionListBlock = css.match(/\.question-dock-item \.question-option-list\s*\{[^}]+\}/s)?.[0] ?? "";
    const reviewListBlock = css.match(/\.question-review-list\s*\{[^}]+\}/s)?.[0] ?? "";
    const blockingTextareaBlock = css.match(/\.question-request textarea,[\s\S]*?\.permissions textarea\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(transcriptBlock).toContain("height: calc(100vh - 68px);");
    expect(transcriptBlock).toContain("max-width: none;");
    expect(scrollBlock).toContain("overflow-y: auto;");
    expect(scrollBlock).toContain("scrollbar-gutter: stable;");
    expect(blockedQuestionScrollBlock).toContain("padding-bottom: clamp(348px, calc(44vh + 48px), 404px);");
    expect(blockedPermissionScrollBlock).toContain("padding-bottom: clamp(300px, calc(36vh + 48px), 368px);");
    expect(dockBlock).toContain("flex: 0 0 auto;");
    expect(dockBlock).toContain("right: var(--task-scrollbar-reserve);");
    expect(dockBlock).toContain("background: var(--background);");
    expect(dockBlock).not.toContain("linear-gradient");
    expect(dockInnerBlock).toContain("width: min(860px, calc(100% - 48px));");
    expect(transcriptChildBlock).toContain("width: min(860px, calc(100% - 48px));");
    expect(blockedQuestionBlock).not.toContain("overflow-y:");
    expect(blockedQuestionBlock).not.toContain("max-height:");
    expect(blockedPermissionBlock).not.toContain("overflow-y:");
    expect(blockedPermissionBlock).not.toContain("max-height:");
    expect(optionListBlock).toContain("grid-template-columns: 1fr;");
    expect(reviewListBlock).not.toContain("overflow-y:");
    expect(blockingTextareaBlock).toContain("field-sizing: content;");
    expect(blockingTextareaBlock).toContain("overflow: hidden;");
    expect(blockingTextareaBlock).not.toContain("max-height:");
  });

  it("keeps review overflow local to diff blocks while logs render as semantic operation blocks", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
    const reviewPanelBlock = css.match(/\.review-panel\s*\{[^}]+\}/s)?.[0] ?? "";
    const runtimeOperationBlock = css.match(/\.runtime-operation\s*\{[^}]+\}/s)?.[0] ?? "";
    const runtimeBodyBlock = css.match(/\.runtime-operation-body\s*\{[^}]+\}/s)?.[0] ?? "";
    const runtimeCodeBlock = css.match(/\.runtime-operation-body code,\s*\.ai-tool-event code\s*\{[^}]+\}/s)?.[0] ?? "";
    const runtimePreBlock = css.match(/\.runtime-operation-code,[\s\S]*?\.runtime-operation-diff\s*\{[^}]+\}/s)?.[0] ?? "";
    const diffFileBodyBlock = css.match(/\.diff-file-body\s*\{[^}]+\}/s)?.[0] ?? "";
    const diffPreBlock = css.match(/\.diff-pre\s*\{[^}]+\}/s)?.[0] ?? "";

    expect(reviewPanelBlock).toContain("overflow-y: auto;");
    expect(reviewPanelBlock).toContain("overflow-x: hidden;");
    expect(runtimeOperationBlock).toContain("grid-template-columns: 18px minmax(0, 1fr);");
    expect(runtimeBodyBlock).toContain("min-width: 0;");
    expect(runtimeCodeBlock).toContain("overflow-wrap: anywhere;");
    expect(runtimePreBlock).toContain("overflow: auto;");
    expect(runtimePreBlock).toContain("white-space: pre;");
    expect(css).not.toContain(".log-block-lines");
    expect(diffFileBodyBlock).toContain("overflow: auto;");
    expect(diffPreBlock).toContain("overflow: auto;");
    expect(diffPreBlock).toContain("white-space: pre;");
  });

  it("recovers pending OpenCode steering into the task composer when stop is clicked", () => {
    expect(stopComposerDraftState("先别改导航")).toEqual({
      draftText: "先别改导航",
      pendingSteeringText: null,
      notice: "已中断运行，刚才的 steering 已回填到输入框。确认后可重新发送。",
      selection: { start: 5, end: 5 }
    });

    expect(stopComposerDraftState(null)).toEqual({
      draftText: null,
      pendingSteeringText: null,
      notice: null,
      selection: null
    });
  });

  it("opens the diff review panel by default for completed delivery stages", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "pr_ready" })} />);

    expect(html).toContain("data-review-panel=\"open\"");
    expect(html).toContain("data-active-tab=\"diff\"");
    expect(html).toContain("data-panel-content=\"diff\"");
    expect(html).not.toContain("data-panel-content=\"logs\"");
  });

  it("keeps diff and logs as mutually exclusive review panel contents", () => {
    const diffHtml = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "pr_ready", sidePanel: { activeTab: "diff" } })} />);
    const logsHtml = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "failed", sidePanel: { activeTab: "logs" } })} />);

    expect(diffHtml).toContain('data-active-tab="diff"');
    expect(diffHtml).toContain('data-panel-content="diff"');
    expect(diffHtml).not.toContain('data-panel-content="logs"');
    expect(logsHtml).toContain('data-active-tab="logs"');
    expect(logsHtml).toContain('data-panel-content="logs"');
    expect(logsHtml).not.toContain('data-panel-content="diff"');
  });

  it("renders task header diff stats from the actual unified diff", () => {
    const html = renderToStaticMarkup(
      <TaskPage
        model={taskModel({
          stage: "pr_ready",
          sidePanel: {
            unifiedDiff: [
              "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx",
              "--- a/frontend/src/routes/Article/Article.jsx",
              "+++ b/frontend/src/routes/Article/Article.jsx",
              "@@ -1,3 +1,4 @@",
              " const title = article.title;",
              "+const wordCount = countWords(article.body);",
              "-const readingTime = 0;",
              "+const readingTime = estimateReadingTime(wordCount);"
            ].join("\n")
          }
        })}
      />
    );

    expect(html).toContain("<span class=\"diff-additions\">+2</span>");
    expect(html).toContain("<span class=\"diff-deletions\">-1</span>");
    expect(html).not.toContain("+45");
    expect(html).not.toContain("-17");
  });

  it("renders the review diff with a dark CodeMirror diff viewer contract", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "pr_ready" })} />);

    expect(html).toContain('data-diff-viewer="codemirror-legacy"');
    expect(html).toContain('data-diff-theme="dark"');
    expect(html).toContain('data-diff-line-highlighting="true"');
    expect(html).not.toContain("bg-white");
    expect(html).not.toContain("bg-slate-50");
  });

  it("opens logs by default when a task failed", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "failed" })} />);

    expect(html).toContain("data-review-panel=\"open\"");
    expect(html).toContain("data-active-tab=\"logs\"");
    expect(html).toContain("data-task-mode=\"completed\"");
  });

  it("opens logs in completed layout when a task is cancelled", () => {
    const html = renderToStaticMarkup(<TaskPage model={taskModel({ stage: "cancelled" })} />);

    expect(html).toContain("data-review-panel=\"open\"");
    expect(html).toContain("data-active-tab=\"logs\"");
    expect(html).toContain("data-task-mode=\"completed\"");
  });

  it("keeps a manual review-panel close only within the same task stage", () => {
    const closedDuringExecution = nextReviewPanelState(
      { open: false, activeTab: "logs", manualStage: "executing" },
      { stage: "executing", defaultOpen: true, defaultTab: "logs" }
    );
    const reopenedAfterCompletion = nextReviewPanelState(closedDuringExecution, {
      stage: "pr_ready",
      defaultOpen: true,
      defaultTab: "diff"
    });

    expect(closedDuringExecution).toEqual({ open: false, activeTab: "logs", manualStage: "executing" });
    expect(reopenedAfterCompletion).toEqual({ open: true, activeTab: "diff", manualStage: undefined });
  });

  it("renders 12 bars in the accessible InlineWaveform component", () => {
    const html = renderToStaticMarkup(<InlineWaveform levels={[10, 50, 90]} active={true} label="Voice active" />);
    
    expect(html).toContain('aria-label="Voice active"');
    expect(html).toContain('data-active="true"');
    const barMatches = html.match(/class="inline-waveform-bar"/g);
    expect(barMatches).toHaveLength(12);
    expect(html).toContain('--level:10');
    expect(html).toContain('--level:50');
    expect(html).toContain('--level:90');
    expect(html).toContain('--level:0');
  });
});

function taskModel(input: {
  stage: TaskPageViewModel["task"]["stage"];
  controls?: Partial<TaskPageViewModel["controls"]>;
  permissions?: TaskPageViewModel["permissions"];
  runtimeNotice?: string;
  sidePanel?: Partial<TaskPageViewModel["sidePanel"]>;
  transcript?: TaskPageViewModel["transcript"];
  pr?: TaskPageViewModel["pr"];
  plan?: TaskPageViewModel["plan"];
  repair?: { reason: string; message: string };
  prReadyGate?: TaskPageViewModel["prReadyGate"];
}): TaskPageViewModel {
  return {
    task: {
      id: "task-1",
      title: "Add word count",
      stage: input.stage,
      createdAt: "2026-05-26T00:00:00.000Z",
      updatedAt: "2026-05-26T00:03:18.000Z"
    },
    transcript: input.transcript ?? [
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
      { id: "artifact-7", kind: "verify_report", status: "current" },
      { id: "artifact-8", kind: "pr_artifact", status: "ready" }
    ],
    plan: input.plan,
    permissions: input.permissions ?? [],
    controls: {
      canAcceptPlan: false,
      canRun: false,
      canStop: false,
      canVerify: false,
      canRetry: false,
      canCreatePr: false,
      ...input.controls
    },
    runtimeNotice: input.runtimeNotice,
    repair: input.repair,
    prReadyGate: input.prReadyGate,
    pr: input.pr ?? { status: "ready", url: null },
    sidePanel: {
      open: true,
      activeTab: "diff",
      filesChanged: ["frontend/src/routes/Article/Article.jsx"],
      unifiedDiff: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+wordCount",
      logLines: ["executing prompt_async", "verification_completed passed"],
      runtimeTimeline: [
        {
          id: "timeline-verify",
          kind: "verification",
          title: "Verification passed",
          status: "passed",
          stage: "verifying",
          createdAt: "2026-05-26T00:03:18.000Z"
        }
      ],
      ...input.sidePanel
    }
  };
}

function deliveryTestingSection(html: string): string {
  return html.match(/<section class="delivery-section" data-delivery-section="testing">.*?<\/section>/s)?.[0] ?? "";
}
