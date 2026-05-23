import type { ArtifactKind, ArtifactStatus, TaskStage } from "@vela/core";

export const webAppName = "@vela/web";

export function describeWebApp(): string {
  return `${webAppName} renders Vela API DTOs`;
}

export type TaskPageViewModel = {
  task: {
    id: string;
    title: string;
    stage: TaskStage;
  };
  transcript: Array<{
    id: string;
    role: "user" | "assistant" | "system";
    text: string;
  }>;
  artifacts: Array<{
    id: string;
    kind: ArtifactKind;
    status: ArtifactStatus;
  }>;
  permissions: Array<{
    id: string;
    title: string;
    command?: string;
    risk?: string;
  }>;
  controls: {
    canAcceptPlan: boolean;
    canRun: boolean;
    canStop: boolean;
    canVerify: boolean;
    canRetry: boolean;
    canCreatePr: boolean;
  };
  pr: {
    status: string;
    url: string | null;
  };
  sidePanel: {
    open: boolean;
    activeTab: "diff" | "logs";
    filesChanged: string[];
    unifiedDiff: string;
    logLines: string[];
  };
};

export type TaskSnapshotDto = {
  task: {
    id: string;
    title: string;
    stage: TaskStage;
    createdAt: string;
    updatedAt: string;
  };
  artifacts: Array<{
    id: string;
    kind: ArtifactKind;
    status: ArtifactStatus;
  }>;
  events: Array<{
    id: string;
    type: string;
    stage: TaskStage;
    payload: Record<string, unknown>;
  }>;
  transcript?: TaskPageViewModel["transcript"];
  permissions?: TaskPageViewModel["permissions"];
  diff?: {
    files: string[];
    unifiedDiff: string;
    source: string;
  };
  logs?: {
    lines: string[];
  };
  controls?: TaskPageViewModel["controls"] & {
    canRun?: boolean;
  };
  pr?: TaskPageViewModel["pr"];
  runtime: null | {
    status: string;
    worktree: { branch: string };
    controls: {
      canSteer: boolean;
      canStop: boolean;
      canCreatePr: boolean;
    };
  };
};

export type TaskStreamEventDto = {
  id: string;
  type?: string;
  subtype?: string;
  stage?: TaskStage;
  [key: string]: unknown;
};

export type VelaApiEndpoints = {
  snapshot: string;
  stream: string;
  messages: string;
  clarifications: string;
  acceptPlan: string;
  run: string;
  stop: string;
  retry: string;
  verify: string;
  createPr: string;
  permissions: string;
  diff: string;
  logs: string;
};

export function velaApiEndpointsForTask(taskId: string): VelaApiEndpoints {
  const id = encodeURIComponent(taskId);
  const base = `/api/tasks/${id}`;
  return {
    snapshot: `${base}/snapshot`,
    stream: `${base}/stream`,
    messages: `${base}/messages`,
    clarifications: `${base}/clarifications`,
    acceptPlan: `${base}/plan/accept`,
    run: `${base}/run`,
    stop: `${base}/abort`,
    retry: `${base}/retry`,
    verify: `${base}/verify`,
    createPr: `${base}/pr`,
    permissions: `${base}/permissions`,
    diff: `${base}/diff`,
    logs: `${base}/logs`
  };
}

export function taskPageViewModelFromSnapshot(snapshot: TaskSnapshotDto): TaskPageViewModel {
  return {
    task: {
      id: snapshot.task.id,
      title: snapshot.task.title,
      stage: snapshot.task.stage
    },
    transcript:
      snapshot.transcript ??
      snapshot.events.map((event) => ({
        id: event.id,
        role: event.type === "message_received" ? "user" : "system",
        text: transcriptText(event)
      })),
    artifacts: snapshot.artifacts.map((artifact) => ({
      id: artifact.id,
      kind: artifact.kind,
      status: artifact.status
    })),
    permissions: snapshot.permissions ?? [],
    controls: {
      canAcceptPlan: snapshot.task.stage === "waiting_user",
      canRun: snapshot.controls?.canRun ?? snapshot.task.stage === "executing",
      canStop: snapshot.controls?.canStop ?? snapshot.runtime?.controls.canStop ?? false,
      canVerify: snapshot.controls?.canVerify ?? (snapshot.task.stage === "diff_ready" || snapshot.task.stage === "audit_passed"),
      canRetry: snapshot.controls?.canRetry ?? (snapshot.task.stage === "failed" || snapshot.task.stage === "cancelled"),
      canCreatePr: snapshot.controls?.canCreatePr ?? snapshot.runtime?.controls.canCreatePr ?? snapshot.task.stage === "pr_ready"
    },
    pr: snapshot.pr ?? {
      status: snapshot.task.stage === "pr_ready" ? "ready" : "not_ready",
      url: null
    },
    sidePanel: {
      open:
        snapshot.diff?.source === "change_artifact" ||
        snapshot.task.stage === "diff_ready" ||
        snapshot.task.stage === "auditing" ||
        snapshot.task.stage === "audit_passed" ||
        snapshot.task.stage === "verifying" ||
        snapshot.task.stage === "verified" ||
        snapshot.task.stage === "pr_ready" ||
        snapshot.task.stage === "pr_created" ||
        snapshot.task.stage === "failed" ||
        snapshot.task.stage === "cancelled",
      activeTab:
        snapshot.task.stage === "failed" ||
        snapshot.task.stage === "cancelled" ||
        snapshot.task.stage === "executing" ||
        snapshot.task.stage === "waiting_permission" ||
        snapshot.task.stage === "auditing" ||
        snapshot.task.stage === "verifying"
          ? "logs"
          : "diff",
      filesChanged: snapshot.diff?.files ?? [],
      unifiedDiff: snapshot.diff?.unifiedDiff ?? "",
      logLines: snapshot.logs?.lines ?? snapshot.events.map(logLineForTaskEvent)
    }
  };
}

export function applyTaskEventToSnapshot(snapshot: TaskSnapshotDto, event: TaskStreamEventDto): TaskSnapshotDto {
  if (snapshot.events.some((existing) => existing.id === event.id)) {
    return snapshot;
  }

  if (typeof event.subtype !== "string") {
    return snapshot;
  }

  const { id, type, stage, ...payload } = event;
  const taskEvent: TaskSnapshotDto["events"][number] = {
    id,
    type: typeof type === "string" ? type : "runtime_event",
    stage: stage ?? snapshot.task.stage,
    payload
  };

  return {
    ...snapshot,
    events: [...snapshot.events, taskEvent],
    logs: {
      lines: [...(snapshot.logs?.lines ?? snapshot.events.map(logLineForTaskEvent)), logLineForTaskEvent(taskEvent)]
    }
  };
}

export function renderHomePage(): string {
  return pageShell(renderHomeView());
}

export function renderHomeView(): string {
  return `
    <main class="home">
      <form method="post" action="/api/tasks" data-vela-api="create-task">
        <textarea name="requirement" aria-label="Requirement" placeholder="输入需求，按 Enter 创建任务" autofocus></textarea>
        <button type="submit" aria-label="Start task">Enter</button>
      </form>
    </main>
  `;
}

export function renderTaskPage(model: TaskPageViewModel): string {
  return pageShell(renderTaskView(model));
}

export function renderTaskView(model: TaskPageViewModel): string {
  const endpoints = velaApiEndpointsForTask(model.task.id);
  return `
    <header class="task-topbar">
      <a href="/" aria-label="Back">Back</a>
      <h1>${escapeHtml(model.task.title)}</h1>
      <span data-stage="${model.task.stage}">${model.task.stage}</span>
      ${
        model.pr.url
          ? `<a data-pr-link href="${escapeHtml(model.pr.url)}">View PR</a>`
          : model.controls.canCreatePr
            ? `<button data-action="create-pr" data-api-endpoint="${endpoints.createPr}">Create PR</button>`
            : ""
      }
    </header>
    <main
      class="task-layout"
      data-task-id="${escapeHtml(model.task.id)}"
      data-api-snapshot="${endpoints.snapshot}"
      data-api-stream="${endpoints.stream}"
      data-api-diff="${endpoints.diff}"
      data-api-logs="${endpoints.logs}"
    >
      <section class="transcript" aria-label="Task transcript">
        ${model.transcript
          .map(
            (entry) => `
              <article data-message-id="${escapeHtml(entry.id)}" data-role="${entry.role}">
                ${escapeHtml(entry.text)}
              </article>
            `
          )
          .join("")}
        <form
          data-vela-api="task-input"
          method="post"
          action="${endpoints.messages}"
          data-api-endpoint="${endpoints.messages}"
          data-api-clarifications="${endpoints.clarifications}"
          data-task-stage="${model.task.stage}"
        >
          <textarea name="message" aria-label="请求更改或提出问题" placeholder="请求更改或提出问题"></textarea>
          ${model.controls.canStop ? `<button type="button" data-action="stop" data-api-endpoint="${endpoints.stop}">Stop</button>` : ""}
          <button type="submit" data-action="send">Send</button>
        </form>
        ${renderPermissionCards(model, endpoints)}
        <nav class="artifact-chain" aria-label="Artifact chain">
          ${model.artifacts
            .map(
              (artifact) => `
                <button
                  data-artifact-mutation-card
                  data-artifact-id="${escapeHtml(artifact.id)}"
                  data-artifact-kind="${artifact.kind}"
                  data-status="${artifact.status}"
                >
                  ${artifact.kind}
                </button>
              `
            )
            .join("")}
        </nav>
        <div class="task-controls">
          ${model.controls.canAcceptPlan ? `<button data-action="accept-plan" data-api-endpoint="${endpoints.acceptPlan}">Accept plan</button>` : ""}
          ${model.controls.canRun ? `<button data-action="run" data-api-endpoint="${endpoints.run}">Run</button>` : ""}
          ${model.controls.canVerify ? `<button data-action="verify" data-api-endpoint="${endpoints.verify}">Verify</button>` : ""}
          ${model.controls.canRetry ? `<button data-action="retry" data-api-endpoint="${endpoints.retry}">Retry</button>` : ""}
        </div>
      </section>
      ${renderSidePanel(model, endpoints)}
    </main>
  `;
}

function renderSidePanel(model: TaskPageViewModel, endpoints: VelaApiEndpoints): string {
  if (!model.sidePanel.open) {
    return "";
  }

  return `
    <aside class="side-panel" data-active-tab="${model.sidePanel.activeTab}">
      <div class="side-panel-tabs">
        <button data-panel-tab="diff" data-api-endpoint="${endpoints.diff}">Diff</button>
        <button data-panel-tab="logs" data-api-endpoint="${endpoints.logs}">Logs</button>
      </div>
      <section data-panel-content="diff">
        ${model.sidePanel.filesChanged.map((file) => `<div data-file-path="${escapeHtml(file)}">${escapeHtml(file)}</div>`).join("")}
        <pre>${escapeHtml(model.sidePanel.unifiedDiff)}</pre>
      </section>
      <section data-panel-content="logs">
        ${model.sidePanel.logLines.map((line) => `<div data-log-line>${escapeHtml(line)}</div>`).join("")}
      </section>
    </aside>
  `;
}

function renderPermissionCards(model: TaskPageViewModel, endpoints: VelaApiEndpoints): string {
  if (model.permissions.length === 0) {
    return "";
  }

  return `
    <section class="permissions" aria-label="Permission requests">
      ${model.permissions
        .map(
          (permission) => `
            <article data-permission-id="${escapeHtml(permission.id)}">
              <h2>${escapeHtml(permission.title)}</h2>
              ${permission.command ? `<code>${escapeHtml(permission.command)}</code>` : ""}
              ${permission.risk ? `<p>${escapeHtml(permission.risk)}</p>` : ""}
              <button data-action="allow-permission" data-api-endpoint="${endpoints.permissions}">Allow</button>
              <button data-action="deny-permission" data-api-endpoint="${endpoints.permissions}">Deny</button>
            </article>
          `
        )
        .join("")}
    </section>
  `;
}

function transcriptText(event: TaskSnapshotDto["events"][number]): string {
  const message = event.payload.message ?? event.payload.requirement;
  if (typeof message === "string") {
    return message;
  }

  if (event.type === "stage_transitioned") {
    return `Stage: ${event.stage}`;
  }

  if (event.type === "artifact_recorded" && Array.isArray(event.payload.selectedFiles)) {
    return `Context evidence: ${event.payload.selectedFiles.join(", ")}`;
  }

  if (event.type === "runtime_event") {
    return logLineForTaskEvent(event);
  }

  return event.type;
}

function logLineForTaskEvent(event: TaskSnapshotDto["events"][number]): string {
  if (event.type !== "runtime_event") {
    return `${event.stage} ${event.type}`;
  }

  const parts = [event.payload.subtype, event.payload.tool, event.payload.command, event.payload.status, event.payload.message].filter(
    (part): part is string => typeof part === "string" && part.length > 0
  );
  return parts.length > 0 ? parts.join(" ") : `${event.stage} ${event.type}`;
}

function pageShell(body: string): string {
  return `<!doctype html>
  <html lang="zh-CN">
    <head>
      <meta charset="utf-8" />
      <title>Vela</title>
    </head>
    <body>${body}</body>
  </html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
