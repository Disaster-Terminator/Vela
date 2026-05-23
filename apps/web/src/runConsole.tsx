import {
  ArrowLeft,
  Archive,
  ChevronDown,
  CheckCircle2,
  ChevronRight,
  FileCode2,
  GitBranch,
  GitPullRequest,
  Layers3,
  MessageSquare,
  Mic,
  Moon,
  Monitor,
  Play,
  RotateCcw,
  Search,
  Share2,
  Square,
  Sun,
  TestTube2,
  X
} from "lucide-react";
import { useEffect, useState, type FormEvent, type FocusEvent } from "react";
import { Badge } from "./components/ui/badge.js";
import { Button } from "./components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card.js";
import { Textarea } from "./components/ui/textarea.js";
import { DiffViewer } from "./components/DiffViewer.js";
import { PRStatusBadge } from "./components/pr-status-badge.js";
import { TaskStatusBadge } from "./components/task-status-badge.js";
import type { TaskListItemDto } from "./apiClient.js";
import { cn } from "./lib/utils.js";
import { velaApiEndpointsForTask, type TaskPageViewModel } from "./index.js";

export type HomePageProps = {
  tasks?: TaskListItemDto[];
  onCreateTask?: (requirement: string) => void | Promise<void>;
};

export type TaskPageProps = {
  model: TaskPageViewModel;
  onAction?: (action: string, endpoint: string, body?: Record<string, unknown>) => void | Promise<void>;
  onMessage?: (message: string, stage: TaskPageViewModel["task"]["stage"]) => void | Promise<void>;
};

const completedStages = new Set(["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"]);
const diffDefaultStages = new Set(["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created"]);
const homeExampleTasks = [
  "文章详情页新增字数统计，并展示预计阅读时间。",
  "把 Popular Tags 侧边栏前 5 个标签加上高亮标记。",
  "在 Profile 页面新增 About Me 标签页，展示用户简介。"
];

export function HomePage({ tasks = [], onCreateTask }: HomePageProps) {
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [tone, setTone] = useState<"pure" | "graphite">("pure");

  useEffect(() => {
    const savedTone = window.localStorage.getItem("vela:tone");
    const initialTone = savedTone === "graphite" ? "graphite" : "pure";
    setTone(initialTone);
    document.documentElement.dataset.tone = initialTone;
  }, []);

  function toggleTone() {
    const nextTone = tone === "pure" ? "graphite" : "pure";
    setTone(nextTone);
    window.localStorage["vela:tone"] = nextTone;
    document.documentElement.dataset.tone = nextTone;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("requirement");
    if (typeof value === "string" && value.trim()) {
      void onCreateTask?.(value.trim());
    }
  }

  function startExample(requirement: string) {
    void onCreateTask?.(requirement);
  }

  function collapseIfLeavingComposer(event: FocusEvent<HTMLFormElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      const value = new FormData(event.currentTarget).get("requirement");
      if (typeof value !== "string" || !value.trim()) {
        setComposerExpanded(false);
      }
    }
  }

  return (
    <main className="home-console">
      <header className="home-topnav">
        <a href="/" className="home-brand" aria-label="Vela home">
          <span className="home-brand-mark">V</span>
          <span>Vela</span>
        </a>
        <nav aria-label="Primary">
          <a aria-current="page" href="/">代码</a>
          <a href="/docs">文档</a>
          <button type="button" className="tone-toggle" aria-label="切换主题" onClick={toggleTone}>
            {tone === "pure" ? <Moon aria-hidden="true" size={15} /> : <Sun aria-hidden="true" size={15} />}
          </button>
        </nav>
      </header>

      <section className="home-console-inner">
        <h1>接下来我们需要编写什么代码？</h1>
        <form
          method="post"
          action="/api/tasks"
          data-vela-api="create-task"
          data-home-composer="vela-task-composer"
          data-composer-expanded={composerExpanded ? "true" : "false"}
          onSubmit={submit}
          onFocus={() => setComposerExpanded(true)}
          onBlur={collapseIfLeavingComposer}
          className={cn("home-task-form", composerExpanded && "home-task-form-expanded")}
        >
          <button type="button" aria-label="Add context" className="composer-icon-button composer-leading-action">
            +
          </button>
          <Textarea
            name="requirement"
            aria-label="Requirement"
            placeholder="描述任务"
            rows={composerExpanded ? 2 : 1}
          />
          <div className="composer-quick-actions">
            <button type="button" aria-label="Voice input" className="composer-icon-button">
              <Mic aria-hidden="true" size={20} />
            </button>
            <Button type="submit" size="icon" aria-label="Start task" className="composer-submit">
              ↑
            </Button>
          </div>
          <div className="home-composer-controls">
            <span className="composer-pill">
              <Monitor aria-hidden="true" size={15} />
              Disaster-Terminator/R...
              <ChevronDown aria-hidden="true" size={15} />
            </span>
            <span className="composer-pill">
              <GitBranch aria-hidden="true" size={15} />
              main
              <ChevronDown aria-hidden="true" size={15} />
            </span>
            <span className="composer-pill">
              <Layers3 aria-hidden="true" size={15} />
              1x
              <ChevronDown aria-hidden="true" size={15} />
            </span>
          </div>
        </form>

        <section className="recent-task-section" data-recent-tasks>
          <div className="recent-task-tabs">
            <button type="button" aria-current="page">任务</button>
            <button type="button">归档</button>
            <Search aria-hidden="true" size={18} />
          </div>
          <div className="recent-task-list">
            <p>{tasks.length > 0 ? "过去 7 天" : "开始你的第一个任务"}</p>
            {tasks.length > 0 ? (
              tasks.map((task) => (
                <a key={task.id} href={`/tasks/${encodeURIComponent(task.id)}`} className="recent-task-row">
                  <span>
                    <strong>{task.title}</strong>
                    <small>{formatTaskDate(task.updatedAt)} · Conduit sandbox</small>
                  </span>
                  <span className="recent-task-diff">
                    <Badge variant="secondary">{stageLabel(task.stage)}</Badge>
                  </span>
                </a>
              ))
            ) : (
              <div className="home-example-grid">
                {homeExampleTasks.map((requirement) => (
                  <button key={requirement} type="button" className="home-example-card" onClick={() => startExample(requirement)}>
                    <span>{requirement}</span>
                    <strong>开始</strong>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </section>
    </main>
  );
}

function formatTaskDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "刚刚";
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function stageLabel(stage: string): string {
  const labels: Record<string, string> = {
    created: "已创建",
    clarifying: "澄清中",
    requirement_ready: "需求就绪",
    dsl_ready: "DSL 就绪",
    skill_matched: "已匹配",
    planning: "规划中",
    waiting_user: "待确认",
    executing: "执行中",
    diff_ready: "待审查",
    verifying: "验证中",
    verified: "已验证",
    pr_ready: "可建 PR",
    pr_created: "PR 已创建",
    failed: "失败",
    cancelled: "已取消"
  };
  return labels[stage] ?? stage;
}

export function TaskPage({ model, onAction, onMessage }: TaskPageProps) {
  const endpoints = velaApiEndpointsForTask(model.task.id);
  const defaultSidePanelOpen = model.sidePanel.open || completedStages.has(model.task.stage);
  const defaultPanelTab =
    model.task.stage === "failed" || model.task.stage === "cancelled"
      ? "logs"
      : diffDefaultStages.has(model.task.stage)
        ? "diff"
        : model.sidePanel.activeTab;
  const [panel, setPanel] = useState<{ open: boolean; activeTab: "diff" | "logs"; manual: boolean }>({
    open: defaultSidePanelOpen,
    activeTab: defaultPanelTab,
    manual: false
  });

  useEffect(() => {
    setPanel((current) =>
      current.manual
        ? current
        : {
            open: defaultSidePanelOpen,
            activeTab: defaultPanelTab,
            manual: false
          }
    );
  }, [defaultSidePanelOpen, defaultPanelTab]);

  function openReviewPanel(activeTab: "diff" | "logs") {
    setPanel({ open: true, activeTab, manual: true });
  }

  const terminalStage = completedStages.has(model.task.stage);
  const splitLayout = panel.open;

  return (
    <div
      className="task-console"
      data-vela-task-shell="true"
      data-task-mode={terminalStage ? "completed" : "running"}
      data-task-layout={splitLayout ? "split" : "single"}
    >
      <TaskTopbar model={model} endpoints={endpoints} onAction={onAction} />
      <main
        className={cn(
          "task-console-layout",
          terminalStage ? "task-console-layout-completed" : "task-console-layout-running",
          panel.open && "task-console-layout-open"
        )}
      >
        <section className="task-transcript" aria-label="Task transcript" data-task-transcript data-scroll-region={splitLayout ? "left" : "page"}>
          <RunSummary model={model} onOpenLogs={() => openReviewPanel("logs")} />
          <EvidenceChain model={model} />
          <TranscriptMessages model={model} />
          <ChangedFiles model={model} onOpenDiff={() => openReviewPanel("diff")} />
          <PermissionCards model={model} endpoints={endpoints} onAction={onAction} />
          <TaskControls model={model} endpoints={endpoints} onAction={onAction} />
          <TaskInput model={model} endpoints={endpoints} onAction={onAction} onMessage={onMessage} />
        </section>
        {panel.open ? (
          <ReviewSidePanel
            model={model}
            endpoints={endpoints}
            activeTab={panel.activeTab}
            splitLayout={splitLayout}
            onTabChange={(activeTab) => setPanel({ open: true, activeTab, manual: true })}
            onClose={() => setPanel((current) => ({ ...current, open: false, manual: true }))}
          />
        ) : null}
      </main>
    </div>
  );
}

function ChangedFiles({ model, onOpenDiff }: { model: TaskPageViewModel; onOpenDiff: () => void }) {
  if (model.sidePanel.filesChanged.length === 0) {
    return null;
  }

  return (
    <section className="changed-files" data-open-diff-trigger>
      <h2>Changed files</h2>
      <div className="changed-file-list">
        {model.sidePanel.filesChanged.map((file) => (
          <button key={file} type="button" data-file-path={file} onClick={onOpenDiff}>
            {file}
          </button>
        ))}
      </div>
    </section>
  );
}

function TaskTopbar({
  model,
  endpoints,
  onAction
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
}) {
  return (
    <header className="task-topbar">
      <a href="/" aria-label="Back" className="topbar-back">
        <ArrowLeft aria-hidden="true" size={18} />
      </a>
      <div className="topbar-title">
        <h1>{model.task.title}</h1>
        <div className="topbar-meta">
          <TaskStatusBadge status={model.task.stage} />
          <span>5月22日</span>
          <span>Disaster-Terminator/conduit-realworld-example-app</span>
          <span>main</span>
          {model.sidePanel.filesChanged.length > 0 ? <span>{model.sidePanel.filesChanged.length} files changed</span> : null}
          {model.sidePanel.unifiedDiff ? <span><span className="diff-additions">+45</span> <span className="diff-deletions">-17</span></span> : null}
        </div>
      </div>
      <div className="topbar-actions">
        <Button type="button" variant="ghost" size="sm">
          <Archive aria-hidden="true" size={16} />
          归档
        </Button>
        <Button type="button" variant="ghost" size="sm">
          <Share2 aria-hidden="true" size={16} />
          分享
        </Button>
      {model.pr.url ? (
        <PRStatusBadge prUrl={model.pr.url} prNumber={1} variant="button" />
      ) : model.controls.canCreatePr ? (
        <Button
          type="button"
          data-action="create-pr"
          data-api-endpoint={endpoints.createPr}
          onClick={() => void onAction?.("create-pr", endpoints.createPr)}
        >
          <GitPullRequest aria-hidden="true" size={16} />
          Create PR
        </Button>
      ) : null}
      </div>
    </header>
  );
}

function RunSummary({ model, onOpenLogs }: { model: TaskPageViewModel; onOpenLogs: () => void }) {
  return (
    <Card className="run-summary" data-open-logs-trigger role="button" tabIndex={0} onClick={onOpenLogs} onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onOpenLogs();
      }
    }}>
      <CardHeader>
        <CardTitle>已工作 2 分 4 秒</CardTitle>
        <CardDescription>{model.task.stage} · 点击查看运行日志</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="run-summary-grid">
          <SummaryMetric label="Stage" value={model.task.stage} />
          <SummaryMetric label="Artifacts" value={String(model.artifacts.length)} />
          <SummaryMetric label="Permissions" value={String(model.permissions.length)} />
          <SummaryMetric label="PR" value={model.pr.status} />
        </div>
      </CardContent>
    </Card>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="summary-metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EvidenceChain({ model }: { model: TaskPageViewModel }) {
  const kinds = new Set(model.artifacts.map((artifact) => artifact.kind));
  const steps = [
    { key: "requirement", title: "Requirement", detail: "Original request, clarification answers, and acceptance criteria." },
    { key: "dsl", title: "Requirement DSL", detail: "Intent, surfaces, constraints, and verify contract." },
    { key: "skill_match", title: "Skill Match", detail: "Matched delivery pattern and reasons." },
    { key: "context_manifest", title: "Context Manifest", detail: "Selected Conduit files and evidence." },
    { key: "delivery_plan", title: "Delivery Plan", detail: "Accepted implementation plan and risks." },
    { key: "runtime_execution", title: "运行时执行", detail: "执行活动由 Vela 投影为任务事件。" },
    { key: "change_artifact", title: "Change Artifact", detail: "Files changed, risk flags, and audit status." },
    { key: "verify_report", title: "Verify Report", detail: "Test/build command results." },
    { key: "pr_artifact", title: "PR Artifact", detail: "Branch, commit, and PR handoff." }
  ];

  return (
    <section className="evidence-chain" aria-label="Run evidence chain">
      {steps.map((step) => (
        <article key={step.key} className={cn("evidence-step", kinds.has(step.key as never) && "evidence-step-current")}>
          <div className="evidence-step-icon">
            {kinds.has(step.key as never) ? <CheckCircle2 aria-hidden="true" size={16} /> : <ChevronRight aria-hidden="true" size={16} />}
          </div>
          <div>
            <h2>{step.title}</h2>
            <p>{step.detail}</p>
          </div>
        </article>
      ))}
    </section>
  );
}

function TranscriptMessages({ model }: { model: TaskPageViewModel }) {
  return (
    <section className="transcript-messages" aria-label="Transcript messages">
      {model.transcript.map((entry) => (
        <article key={entry.id} className="transcript-message" data-role={entry.role}>
          <Badge variant={entry.role === "user" ? "default" : "secondary"}>{entry.role}</Badge>
          <p>{entry.text}</p>
        </article>
      ))}
    </section>
  );
}

function PermissionCards({
  model,
  endpoints,
  onAction
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
}) {
  if (model.permissions.length === 0) {
    return null;
  }

  return (
    <section className="permission-list" aria-label="Permission requests">
      {model.permissions.map((permission) => (
        <Card key={permission.id} data-permission-id={permission.id}>
          <CardHeader>
            <CardTitle>{permission.title}</CardTitle>
            {permission.risk ? <CardDescription>{permission.risk}</CardDescription> : null}
          </CardHeader>
          <CardContent>
            {permission.command ? <code>{permission.command}</code> : null}
            <div className="permission-actions">
              <Button
                type="button"
                data-action="allow-permission"
                data-api-endpoint={endpoints.permissions}
                onClick={() => void onAction?.("allow-permission", endpoints.permissions, { permissionId: permission.id, decision: "allow" })}
              >
                Allow
              </Button>
              <Button
                type="button"
                variant="outline"
                data-action="deny-permission"
                data-api-endpoint={endpoints.permissions}
                onClick={() => void onAction?.("deny-permission", endpoints.permissions, { permissionId: permission.id, decision: "deny" })}
              >
                Deny
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

function TaskControls({
  model,
  endpoints,
  onAction
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
}) {
  return (
    <nav className="task-controls" aria-label="Task controls">
      {model.controls.canAcceptPlan ? (
        <Button type="button" data-action="accept-plan" data-api-endpoint={endpoints.acceptPlan} onClick={() => void onAction?.("accept-plan", endpoints.acceptPlan)}>
          Accept plan
        </Button>
      ) : null}
      {model.controls.canRun ? (
        <Button type="button" data-action="run" data-api-endpoint={endpoints.run} onClick={() => void onAction?.("run", endpoints.run)}>
          <Play aria-hidden="true" size={16} />
          Run
        </Button>
      ) : null}
      {model.controls.canVerify ? (
        <Button type="button" data-action="verify" data-api-endpoint={endpoints.verify} onClick={() => void onAction?.("verify", endpoints.verify)}>
          <TestTube2 aria-hidden="true" size={16} />
          Verify
        </Button>
      ) : null}
      {model.controls.canRetry ? (
        <Button type="button" variant="outline" data-action="retry" data-api-endpoint={endpoints.retry} onClick={() => void onAction?.("retry", endpoints.retry)}>
          <RotateCcw aria-hidden="true" size={16} />
          Retry
        </Button>
      ) : null}
    </nav>
  );
}

function TaskInput({
  model,
  endpoints,
  onAction,
  onMessage
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onMessage?: TaskPageProps["onMessage"];
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("message");
    if (typeof value === "string" && value.trim()) {
      void onMessage?.(value.trim(), model.task.stage);
      event.currentTarget.reset();
    }
  }

  return (
    <form
      className="task-input"
      data-vela-api="task-input"
      method="post"
      action={endpoints.messages}
      data-api-endpoint={endpoints.messages}
      data-api-clarifications={endpoints.clarifications}
      data-task-stage={model.task.stage}
      onSubmit={submit}
    >
      <Textarea name="message" aria-label="请求更改或提出问题" placeholder={inputPlaceholder(model.task.stage)} rows={2} />
      {model.controls.canStop ? (
        <Button
          type="button"
          variant="outline"
          data-action="stop"
          data-api-endpoint={endpoints.stop}
          onClick={() => void onAction?.("stop", endpoints.stop)}
        >
          <Square aria-hidden="true" size={14} />
          Stop
        </Button>
      ) : null}
      <Button type="submit">
        <MessageSquare aria-hidden="true" size={16} />
        Send
      </Button>
    </form>
  );
}

function inputPlaceholder(stage: TaskPageViewModel["task"]["stage"]): string {
  if (stage === "clarifying") {
    return "回答澄清问题";
  }
  if (stage === "executing") {
    return "给运行中的任务发送 steering";
  }
  if (stage === "failed") {
    return "补充修复指令或说明失败处理方式";
  }
  return "请求更改或提出问题";
}

function ReviewSidePanel({
  model,
  endpoints,
  activeTab,
  splitLayout,
  onTabChange,
  onClose
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  activeTab: "diff" | "logs";
  splitLayout: boolean;
  onTabChange: (activeTab: "diff" | "logs") => void;
  onClose: () => void;
}) {
  return (
    <aside
      className="review-panel"
      data-review-panel="open"
      data-review-panel-min="50"
      data-scroll-region={splitLayout ? "right" : "page"}
      data-active-tab={activeTab}
    >
      <div className="review-tabs">
        <button
          type="button"
          data-panel-tab="diff"
          data-api-endpoint={endpoints.diff}
          aria-current={activeTab === "diff" ? "page" : undefined}
          onClick={() => onTabChange("diff")}
        >
          <FileCode2 aria-hidden="true" size={16} />
          Diff
        </button>
        <button
          type="button"
          data-panel-tab="logs"
          data-api-endpoint={endpoints.logs}
          aria-current={activeTab === "logs" ? "page" : undefined}
          onClick={() => onTabChange("logs")}
        >
          Logs
        </button>
        <button type="button" className="review-close" aria-label="Close review panel" onClick={onClose}>
          <X aria-hidden="true" size={18} />
        </button>
      </div>
      <section data-panel-content="diff" hidden={activeTab !== "diff"}>
        <DiffViewer unifiedDiff={model.sidePanel.unifiedDiff} files={model.sidePanel.filesChanged} />
      </section>
      <section data-panel-content="logs" hidden={activeTab !== "logs"}>
        {model.sidePanel.logLines.map((line) => (
          <div key={line} data-log-line>
            {line}
          </div>
        ))}
      </section>
    </aside>
  );
}
