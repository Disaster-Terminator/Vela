import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  FileCode2,
  GitPullRequest,
  MessageSquare,
  Play,
  RotateCcw,
  Square,
  TestTube2
} from "lucide-react";
import type { FormEvent } from "react";
import { Badge } from "./components/ui/badge.js";
import { Button } from "./components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card.js";
import { Textarea } from "./components/ui/textarea.js";
import { DiffViewer } from "./components/DiffViewer.js";
import { cn } from "./lib/utils.js";
import { velaApiEndpointsForTask, type TaskPageViewModel } from "./index.js";

export type HomePageProps = {
  onCreateTask?: (requirement: string) => void | Promise<void>;
};

export type TaskPageProps = {
  model: TaskPageViewModel;
  onAction?: (action: string, endpoint: string, body?: Record<string, unknown>) => void | Promise<void>;
  onMessage?: (message: string, stage: TaskPageViewModel["task"]["stage"]) => void | Promise<void>;
};

const completedStages = new Set(["diff_ready", "verified", "pr_ready", "pr_created"]);

export function HomePage({ onCreateTask }: HomePageProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("requirement");
    if (typeof value === "string" && value.trim()) {
      void onCreateTask?.(value.trim());
    }
  }

  return (
    <main className="home-console">
      <section className="home-console-inner">
        <div className="home-kicker">Conduit sandbox</div>
        <h1>What should Vela deliver?</h1>
        <form method="post" action="/api/tasks" data-vela-api="create-task" onSubmit={submit} className="home-task-form">
          <Textarea
            name="requirement"
            aria-label="Requirement"
            placeholder="例如：在文章详情页正文下方展示字数和预计阅读时间"
            rows={4}
          />
          <div className="home-actions">
            <details>
              <summary>Advanced</summary>
              <dl>
                <div>
                  <dt>Target repo</dt>
                  <dd>Conduit sandbox</dd>
                </div>
                <div>
                  <dt>Skill mode</dt>
                  <dd>auto</dd>
                </div>
                <div>
                  <dt>Run mode</dt>
                  <dd>safe-yolo</dd>
                </div>
              </dl>
            </details>
            <Button type="submit">Enter</Button>
          </div>
        </form>
      </section>
    </main>
  );
}

export function TaskPage({ model, onAction, onMessage }: TaskPageProps) {
  const endpoints = velaApiEndpointsForTask(model.task.id);
  const sidePanelOpen = model.sidePanel.open || completedStages.has(model.task.stage);

  return (
    <div className="task-console">
      <TaskTopbar model={model} endpoints={endpoints} onAction={onAction} />
      <main className={cn("task-console-layout", sidePanelOpen && "task-console-layout-open")}>
        <section className="task-transcript" aria-label="Task transcript">
          <RunSummary model={model} />
          <EvidenceChain model={model} />
          <TranscriptMessages model={model} />
          <PermissionCards model={model} endpoints={endpoints} onAction={onAction} />
          <TaskControls model={model} endpoints={endpoints} onAction={onAction} />
          <TaskInput model={model} endpoints={endpoints} onAction={onAction} onMessage={onMessage} />
        </section>
        {sidePanelOpen ? <ReviewSidePanel model={model} endpoints={endpoints} /> : null}
      </main>
    </div>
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
          <Badge variant="outline">{model.task.stage}</Badge>
          {model.sidePanel.filesChanged.length > 0 ? <span>{model.sidePanel.filesChanged.length} files changed</span> : null}
        </div>
      </div>
      {model.pr.url ? (
        <a data-pr-link href={model.pr.url} className="vela-button vela-button-default vela-button-default">
          View PR
        </a>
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
    </header>
  );
}

function RunSummary({ model }: { model: TaskPageViewModel }) {
  return (
    <Card className="run-summary">
      <CardHeader>
        <CardTitle>PM-to-PR Run Console</CardTitle>
        <CardDescription>Vela turns the requirement into artifacts, code changes, verification, and PR handoff.</CardDescription>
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
    { key: "opencode_execution", title: "OpenCode Execution", detail: "Primary session activity projected through Vela." },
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
    return "给执行中的 OpenCode 主 session 发送 steering";
  }
  if (stage === "failed") {
    return "补充修复指令或说明失败处理方式";
  }
  return "请求更改或提出问题";
}

function ReviewSidePanel({ model, endpoints }: { model: TaskPageViewModel; endpoints: ReturnType<typeof velaApiEndpointsForTask> }) {
  return (
    <aside className="review-panel" data-review-panel="open" data-active-tab={model.sidePanel.activeTab}>
      <div className="review-tabs">
        <button type="button" data-panel-tab="diff" data-api-endpoint={endpoints.diff}>
          <FileCode2 aria-hidden="true" size={16} />
          Diff
        </button>
        <button type="button" data-panel-tab="logs" data-api-endpoint={endpoints.logs}>
          Logs
        </button>
      </div>
      <section data-panel-content="diff">
        <DiffViewer unifiedDiff={model.sidePanel.unifiedDiff} files={model.sidePanel.filesChanged} />
      </section>
      <section data-panel-content="logs">
        {model.sidePanel.logLines.map((line) => (
          <div key={line} data-log-line>
            {line}
          </div>
        ))}
      </section>
    </aside>
  );
}
