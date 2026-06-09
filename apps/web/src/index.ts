import {
  ArtifactKindSchema,
  ArtifactStatusSchema,
  TaskStageSchema,
  isInternalRuntimeMessage,
  runtimeTimelineFromEvents,
  type ArtifactKind,
  type ArtifactStatus,
  type RuntimeTimelineItem,
  type TaskEvent,
  type TaskStage
} from "@vela/core";
import { runtimeOperationsFromTimeline, runtimeToolDisplayName, runtimeToolEventDescription, runtimeToolTargetFiles, type RuntimeOperation } from "./runtimeTimelineView.js";
import { taskStageLabel } from "./stageLabels.js";

export const webAppName = "@vela/web";

export function describeWebApp(): string {
  return `${webAppName} renders Vela API DTOs`;
}

export type TaskQuestionViewModel = {
  answerMode?: "runtime_question" | "clarification";
  questionId: string;
  questions: Array<{
    slot?: string;
    header: string;
    question: string;
    options: Array<{
      label: string;
      description: string;
      recommended?: boolean;
    }>;
    multiple?: boolean;
    custom?: boolean;
  }>;
};

export type QuestionWizardState = {
  currentIndex: number;
  review: boolean;
  answers: string[][];
};

export type QuestionWizardSubmitBody = { questionId: string; answers: string[][] } | { answers: Array<{ slot: string; value: unknown }> };

export function questionWizardInitialState(question: TaskQuestionViewModel): QuestionWizardState {
  return {
    currentIndex: 0,
    review: false,
    answers: question.questions.map((item) => {
      const recommended = item.options.filter((option) => option.recommended).map((option) => option.label);
      if (item.multiple) {
        return recommended;
      }
      return recommended[0] ? [recommended[0]] : [];
    })
  };
}

export function questionWizardNextState(question: TaskQuestionViewModel, state: QuestionWizardState, value: string): QuestionWizardState {
  const answers = normalizedQuestionAnswers(question, state);
  const currentIndex = clampQuestionIndex(question, state.currentIndex);
  const currentQuestion = question.questions[currentIndex];
  if (!currentQuestion) {
    return { currentIndex: 0, review: true, answers };
  }

  if (currentQuestion.multiple) {
    const current = answers[currentIndex] ?? [];
    answers[currentIndex] = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
    return { currentIndex, review: false, answers };
  }

  answers[currentIndex] = value.trim() ? [value] : [];
  return advanceQuestionWizard(question, { currentIndex, review: false, answers });
}

export function questionWizardManualAnswerState(question: TaskQuestionViewModel, state: QuestionWizardState, value: string): QuestionWizardState {
  const answers = normalizedQuestionAnswers(question, state);
  const currentIndex = clampQuestionIndex(question, state.currentIndex);
  answers[currentIndex] = value.trim() ? [value] : [];
  return { currentIndex, review: false, answers };
}

export function advanceQuestionWizard(question: TaskQuestionViewModel, state: QuestionWizardState): QuestionWizardState {
  const currentIndex = clampQuestionIndex(question, state.currentIndex);
  if (currentIndex >= Math.max(0, question.questions.length - 1)) {
    return { currentIndex, review: true, answers: normalizedQuestionAnswers(question, state) };
  }
  return { currentIndex: currentIndex + 1, review: false, answers: normalizedQuestionAnswers(question, state) };
}

export function backQuestionWizard(question: TaskQuestionViewModel, state: QuestionWizardState): QuestionWizardState {
  const answers = normalizedQuestionAnswers(question, state);
  if (state.review) {
    return { currentIndex: Math.max(0, question.questions.length - 1), review: false, answers };
  }
  return { currentIndex: Math.max(0, state.currentIndex - 1), review: false, answers };
}

export function questionWizardSubmitBody(question: TaskQuestionViewModel, state: QuestionWizardState): QuestionWizardSubmitBody {
  const answers = normalizedQuestionAnswers(question, state);
  if (question.answerMode === "clarification") {
    return {
      answers: question.questions.map((item, index) => {
        const value = answers[index] ?? [];
        return {
          slot: item.slot ?? `clarification-${index + 1}`,
          value: value.length > 1 ? value : (value[0] ?? "")
        };
      })
    };
  }
  return { questionId: question.questionId, answers };
}

function normalizedQuestionAnswers(question: TaskQuestionViewModel, state: QuestionWizardState): string[][] {
  return question.questions.map((_, index) => [...(state.answers[index] ?? [])]);
}

function clampQuestionIndex(question: TaskQuestionViewModel, index: number): number {
  return Math.max(0, Math.min(Math.max(0, question.questions.length - 1), index));
}

export type TaskPermissionViewModel = {
  id: string;
  title: string;
  command?: string;
  risk?: string;
  patterns?: string[];
  always?: string[];
};

export type TaskBlockingInteractionViewModel =
  | {
      kind: "question";
      source: "vela_clarification" | "opencode_runtime";
      question: TaskQuestionViewModel;
    }
  | {
      kind: "permission";
      source: "opencode_runtime";
      permission: TaskPermissionViewModel;
    };

export type PrReadyGateReason =
  | "missing_pr_handoff"
  | "missing_commit"
  | "verification_missing"
  | "verification_failed"
  | "commit_mismatch"
  | "pending_question"
  | "pending_permission"
  | "api_binding_error"
  | "test_evidence_missing";

export type PrReadyGateViewModel = {
  ready: boolean;
  reasons: PrReadyGateReason[];
  testFiles?: string[];
  noTestWaiver?: boolean;
  commitSha?: string;
  handoffCommitSha?: string;
};

export type TaskPlanViewModel = {
  goal: string;
  files: string[];
  steps: string[];
  verifyCommands: string[];
  risks: string[];
};

export type TaskPageViewModel = {
  task: {
    id: string;
    title: string;
    stage: TaskStage;
    createdAt?: string;
    updatedAt?: string;
  };
  transcript: Array<{
    id: string;
    role: "user" | "assistant" | "system";
    text: string;
    question?: TaskQuestionViewModel;
    tool?: {
      subtype: string;
      tool?: string;
      title?: string;
      command?: string;
      label?: string;
      statusLabel?: string;
      output?: string;
      diffPreview?: string;
      targetFiles?: string[];
      status?: string;
    };
  }>;
  artifacts: Array<{
    id: string;
    kind: ArtifactKind;
    status: ArtifactStatus;
    version?: number;
  }>;
  plan?: TaskPlanViewModel;
  evidence?: {
    contextFiles: Array<{
      path: string;
      role?: string;
      reason?: string;
      confidence?: number;
    }>;
    plannedFiles: string[];
    changedFiles: string[];
  };
  permissions: TaskPermissionViewModel[];
  blockingInteraction?: TaskBlockingInteractionViewModel;
  controls: {
    canAcceptPlan: boolean;
    canRun: boolean;
    canStop: boolean;
    canVerify: boolean;
    canRetry: boolean;
    canCreatePr: boolean;
  };
  runtimeNotice?: string;
  repair?: {
    reason: string;
    message: string;
  };
  prReadyGate?: PrReadyGateViewModel;
  pr: {
    status: string;
    url: string | null;
  };
  sidePanel: {
    open: boolean;
    activeTab: "diff" | "logs" | "verify" | "artifact";
    filesChanged: string[];
    unifiedDiff: string;
    logLines: string[];
    runtimeTimeline: RuntimeTimelineItem[];
    selectedArtifactId?: string | null;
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
    version?: number;
  }>;
  plan?: (Partial<TaskPlanViewModel> & {
    schemaVersion?: string;
    taskId?: string;
    path?: string;
    ready?: boolean;
    content?: string;
    blockers?: string[];
  }) | null;
  evidence?: NonNullable<TaskPageViewModel["evidence"]>;
  events: TaskEvent[];
  transcript?: TaskPageViewModel["transcript"];
  permissions?: TaskPageViewModel["permissions"];
  blockingInteraction?: TaskBlockingInteractionViewModel | null;
  diff?: {
    files: string[];
    unifiedDiff: string;
    source: string;
  };
  logs?: {
    lines: string[];
  };
  repair?: TaskPageViewModel["repair"];
  runtimeTimeline?: RuntimeTimelineItem[];
  controls?: TaskPageViewModel["controls"] & {
    canRun?: boolean;
  };
  prReadyGate?: PrReadyGateViewModel;
  pr?: TaskPageViewModel["pr"];
  runtime: null | {
    status: string;
    worktree: { branch: string };
    controls: {
      canSteer: boolean;
      canStop: boolean;
      canCreatePr: boolean;
    };
    profile?: {
      status: "ok" | "stale" | "missing" | string;
      configExists: boolean;
      configHash?: string;
      agents?: string[];
      missingRequiredAgents?: string[];
      promptHashes?: Record<string, string | null>;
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
  questions: string;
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
    questions: `${base}/questions`,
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
  const answeredQuestionIds = new Set(
    snapshot.events
      .filter(
        (event) =>
          event.type === "message_received" &&
          (event.payload.subtype === "question_answered" || event.payload.subtype === "question_rejected")
      )
      .map((event) => firstString(event.payload.questionId))
      .filter((questionId): questionId is string => Boolean(questionId))
  );
  const transcript =
    snapshot.events.length > 0
      ? snapshot.events
          .filter(isTranscriptEvent)
          .map((event) => ({
            id: event.id,
            role: transcriptRole(event),
            text: transcriptText(event),
            question: questionPayload(event, answeredQuestionIds),
            tool: toolPayload(event)
          }))
          .filter((entry) => isPublicTranscriptText(entry.text))
      : (snapshot.transcript ?? []).filter((entry) => isPublicTranscriptText(entry.text));
  const permissions = snapshot.permissions ?? [];
  const stage = snapshot.task.stage as string;
  const terminalStage = ["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"].includes(stage);
  const runtimeTimeline = snapshot.runtimeTimeline ?? runtimeTimelineFromEvents(snapshot.events);
  const plan = normalizeTaskPlanViewModel(snapshot.plan);

  return {
    task: {
      id: snapshot.task.id,
      title: snapshot.task.title,
      stage: snapshot.task.stage,
      createdAt: snapshot.task.createdAt,
      updatedAt: snapshot.task.updatedAt
    },
    transcript,
    artifacts: snapshot.artifacts.map((artifact) => ({
      id: artifact.id,
      kind: artifact.kind,
      status: artifact.status,
      version: artifact.version
    })),
    plan,
    evidence: snapshot.evidence ?? {
      contextFiles: [],
      plannedFiles: plan?.files ?? [],
      changedFiles: snapshot.diff?.files ?? []
    },
    permissions,
    blockingInteraction: blockingInteractionFromSnapshot(snapshot.blockingInteraction, transcript, permissions),
    controls: {
      canAcceptPlan: stage === "plan_ready" || stage === "waiting_user",
      canRun: snapshot.controls?.canRun ?? snapshot.task.stage === "executing",
      canStop: snapshot.controls?.canStop ?? snapshot.runtime?.controls?.canStop ?? false,
      canVerify: snapshot.controls?.canVerify ?? stage === "verifying",
      canRetry: snapshot.controls?.canRetry ?? (snapshot.task.stage === "failed" || snapshot.task.stage === "cancelled"),
      canCreatePr: snapshot.controls?.canCreatePr ?? snapshot.runtime?.controls?.canCreatePr ?? snapshot.task.stage === "pr_ready"
    },
    runtimeNotice: runtimeNoticeForSnapshot(snapshot),
    repair: snapshot.repair,
    prReadyGate: snapshot.prReadyGate,
    pr: snapshot.pr ?? {
      status: snapshot.task.stage === "pr_ready" ? "ready" : "not_ready",
      url: null
    },
    sidePanel: {
      open:
        stage === "diff_ready" ||
        stage === "audit_passed" ||
        stage === "verified" ||
        stage === "pr_ready" ||
        stage === "pr_created" ||
        stage === "failed" ||
        stage === "cancelled",
      activeTab:
        snapshot.task.stage === "failed" || snapshot.task.stage === "cancelled"
          ? "logs"
          : terminalStage
            ? "diff"
            : "logs",
      filesChanged: snapshot.diff?.files ?? [],
      unifiedDiff: snapshot.diff?.unifiedDiff ?? "",
      logLines: snapshot.logs?.lines ?? snapshot.events.map(logLineForTaskEvent),
      runtimeTimeline
    }
  };
}

function runtimeNoticeForSnapshot(snapshot: TaskSnapshotDto): string | undefined {
  if (snapshot.runtime) {
    const profile = snapshot.runtime.profile;
    if (profile && profile.status !== "ok") {
      const missingAgents = profile.missingRequiredAgents?.length
        ? `缺少 ${profile.missingRequiredAgents.join(", ")}`
        : "profile 配置缺失或无法读取";
      const hash = profile.configHash ? `config ${profile.configHash}` : "无 config hash";
      return `OpenCode profile 可能未重载：${missingAgents}；${hash}。请重启 OpenCode runtime 后再用该 trace 归因提示词或状态机问题。`;
    }
    return undefined;
  }
  const stage = snapshot.task.stage as string;
  if (!["clarifying", "planning", "waiting_question", "plan_ready", "waiting_user", "executing", "waiting_permission"].includes(stage)) {
    return undefined;
  }
  return "这个历史任务缺少运行时绑定，需要用同一需求创建新的 runtime 任务。";
}

const prReadyGateReasonLabels: Record<PrReadyGateReason, string> = {
  missing_pr_handoff: "缺少 .vela/pr.md",
  missing_commit: "缺少本地提交",
  verification_missing: "缺少验证通过证据",
  verification_failed: "验证失败",
  commit_mismatch: "PR handoff 与当前提交不一致",
  pending_question: "仍有待回答问题",
  pending_permission: "仍有待处理权限",
  api_binding_error: "任务运行时绑定异常",
  test_evidence_missing: "缺少跟踪的测试文件或测试豁免"
};

export function prReadyGateNotice(gate: PrReadyGateViewModel): string {
  if (gate.ready) return "PR 已就绪";
  const labels = gate.reasons.map((reason) => prReadyGateReasonLabels[reason] ?? reason);
  return `PR 未就绪：${labels.join("、")}`;
}

export function applyTaskEventToSnapshot(snapshot: TaskSnapshotDto, event: TaskStreamEventDto): TaskSnapshotDto {
  if (snapshot.events.some((existing) => existing.id === event.id)) {
    return snapshot;
  }

  if (event.type === "task_stage_changed") {
    const newStage = typeof event.newStage === "string" ? TaskStageSchema.safeParse(event.newStage) : null;
    if (!newStage?.success) {
      return snapshot;
    }

    const taskEvent = publicTaskEvent(snapshot, event.id, "stage_transitioned", newStage.data, {});
    return appendTaskEvent(
      {
        ...snapshot,
        task: {
          ...snapshot.task,
          stage: newStage.data,
          updatedAt: typeof event.updatedAt === "string" ? event.updatedAt : snapshot.task.updatedAt
        }
      },
      taskEvent
    );
  }

  if (event.type === "new_transcript_entry") {
    const role = event.role === "user" || event.role === "assistant" || event.role === "system" ? event.role : "system";
    const message = firstString(event.text, event.message, event.content);
    if (!message) {
      return snapshot;
    }

    const taskEvent =
      role === "user"
        ? publicTaskEvent(snapshot, event.id, "message_received", snapshot.task.stage, { message })
        : publicTaskEvent(snapshot, event.id, "runtime_event", snapshot.task.stage, {
            subtype: "transcript.assistant",
            message
          });
    return appendTaskEvent(snapshot, taskEvent);
  }

  if (event.type === "artifact_recorded") {
    const kind = typeof event.kind === "string" ? ArtifactKindSchema.safeParse(event.kind) : null;
    if (!kind?.success) {
      return snapshot;
    }

    const existingArtifactIndex = snapshot.artifacts.findIndex((artifact) => artifact.id === event.id);
    const status = typeof event.status === "string" ? ArtifactStatusSchema.safeParse(event.status) : null;
    const nextArtifact = { id: event.id, kind: kind.data, status: status?.success ? status.data : ("current" as const) };
    const artifacts =
      existingArtifactIndex >= 0
        ? snapshot.artifacts.map((artifact, index) => (index === existingArtifactIndex ? nextArtifact : artifact))
        : [...snapshot.artifacts, nextArtifact];
    const taskEvent = publicTaskEvent(snapshot, event.id, "artifact_recorded", snapshot.task.stage, {
      kind: kind.data,
      status: nextArtifact.status,
      selectedFiles: stringArray(event.selectedFiles),
      plannedFiles: stringArray(event.plannedFiles)
    });

    const evidence = updateEvidenceFromArtifactFrame(snapshot.evidence, {
      kind: kind.data,
      selectedFiles: stringArray(event.selectedFiles),
      plannedFiles: stringArray(event.plannedFiles)
    });

    return appendTaskEvent({ ...snapshot, artifacts, evidence }, taskEvent);
  }

  if (event.type === "permission_requested") {
    if (snapshot.permissions?.some((permission) => permission.id === event.id)) {
      return snapshot;
    }

    const title = firstString(event.title, event.command) ?? "Permission requested";
    const permission = {
      id: event.id,
      title,
      command: firstString(event.command),
      risk: firstString(event.risk),
      patterns: stringArray(event.patterns),
      always: stringArray(event.always)
    };
    return {
      ...snapshot,
      permissions: [...(snapshot.permissions ?? []), permission],
      blockingInteraction: { kind: "permission", source: "opencode_runtime", permission }
    };
  }

  if (event.type === "permission_resolved") {
    const permissions = (snapshot.permissions ?? []).filter((permission) => permission.id !== event.id);
    return {
      ...snapshot,
      permissions,
      blockingInteraction:
        snapshot.blockingInteraction?.kind === "permission" && snapshot.blockingInteraction.permission.id === event.id
          ? permissions[0]
            ? { kind: "permission", source: "opencode_runtime", permission: permissions[0] }
            : undefined
          : snapshot.blockingInteraction
    };
  }

  if (event.type === "question_requested") {
    const question = {
      answerMode: "runtime_question" as const,
      questionId: firstString(event.questionId) ?? event.id,
      questions: questionArray(event.questions)
    };
    const taskEvent = publicTaskEvent(snapshot, event.id, "message_received", snapshot.task.stage, {
      subtype: "question_requested",
      questionId: question.questionId,
      questions: question.questions
    });
    return appendTaskEvent({ ...snapshot, blockingInteraction: { kind: "question", source: "opencode_runtime", question } }, taskEvent);
  }

  if (event.type === "question_answered") {
    const taskEvent = publicTaskEvent(snapshot, event.id, "message_received", snapshot.task.stage, {
      subtype: "question_answered",
      questionId: firstString(event.questionId),
      answers: Array.isArray(event.answers) ? event.answers : []
    });
    return appendTaskEvent(
      snapshot.blockingInteraction?.kind === "question" && snapshot.blockingInteraction.question.questionId === firstString(event.questionId)
        ? { ...snapshot, blockingInteraction: undefined }
        : snapshot,
      taskEvent
    );
  }

  if (event.type === "question_rejected") {
    const taskEvent = publicTaskEvent(snapshot, event.id, "message_received", snapshot.task.stage, {
      subtype: "question_rejected",
      questionId: firstString(event.questionId)
    });
    return appendTaskEvent(
      snapshot.blockingInteraction?.kind === "question" && snapshot.blockingInteraction.question.questionId === firstString(event.questionId)
        ? { ...snapshot, blockingInteraction: undefined }
        : snapshot,
      taskEvent
    );
  }

  if (event.type !== "runtime_event") {
    return snapshot;
  }

  const { id, type, stage, ...payload } = event;
  const taskEvent = publicTaskEvent(snapshot, id, "runtime_event", stage ?? snapshot.task.stage, payload);

  return appendTaskEvent(snapshot, taskEvent);
}

function appendTaskEvent(snapshot: TaskSnapshotDto, event: TaskSnapshotDto["events"][number]): TaskSnapshotDto {
  if (snapshot.events.some((existing) => existing.id === event.id)) {
    return snapshot;
  }

  return {
    ...snapshot,
    events: [...snapshot.events, event],
    logs: {
      lines: [...(snapshot.logs?.lines ?? snapshot.events.map(logLineForTaskEvent)), logLineForTaskEvent(event)]
    },
    runtimeTimeline: [...(snapshot.runtimeTimeline ?? runtimeTimelineFromEvents(snapshot.events)), ...runtimeTimelineFromEvents([event])]
  };
}

function publicTaskEvent(
  snapshot: TaskSnapshotDto,
  id: string,
  type: TaskEvent["type"],
  stage: TaskStage,
  payload: Record<string, unknown>
): TaskSnapshotDto["events"][number] {
  return {
    id,
    taskId: snapshot.task.id,
    type,
    stage: TaskStageSchema.safeParse(stage).success ? stage : snapshot.task.stage,
    createdAt: firstString(payload.createdAt) ?? snapshot.task.updatedAt,
    payload: sanitizeStreamPayload(payload)
  };
}

function sanitizeStreamPayload(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(payload).filter(([key]) => {
      const lowerKey = key.toLowerCase();
      return !lowerKey.startsWith("raw") && !lowerKey.includes("backend") && lowerKey !== "sessionid" && lowerKey !== "permissionid";
    })
  );
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0) : [];
}

function normalizeTaskPlanViewModel(plan: TaskSnapshotDto["plan"]): TaskPlanViewModel | undefined {
  if (!plan) {
    return undefined;
  }
  const content = firstString(plan.content) ?? "";
  const files = stringArray(plan.files);
  const steps = stringArray(plan.steps);
  return {
    goal: firstString(plan.goal) ?? firstMarkdownHeading(content) ?? "执行计划",
    files: files.length > 0 ? files : markdownCodePaths(content),
    steps: steps.length > 0 ? steps : markdownCheckboxSteps(content),
    verifyCommands: stringArray(plan.verifyCommands),
    risks: stringArray(plan.risks)
  };
}

function firstMarkdownHeading(markdown: string): string | undefined {
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (match?.[1]) {
      return match[1];
    }
  }
  return undefined;
}

function markdownCheckboxSteps(markdown: string): string[] {
  const steps: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^\s*-\s*\[[ xX]\]\s*(.+?)\s*$/);
    if (!match?.[1]) continue;
    const raw = match[1]
      .replace(/^\*\*/, "")
      .replace(/\*\*$/, "")
      .trim();
    const cleaned = raw.replace(/^Step\s+\d+\s*[:：-]\s*/i, "").trim() || raw;
    if (cleaned) steps.push(cleaned);
  }
  return steps;
}

function markdownCodePaths(markdown: string): string[] {
  const paths = new Set<string>();
  for (const match of markdown.matchAll(/`([^`\n]+)`/g)) {
    const value = match[1]?.trim();
    if (!value || !looksLikeWorkspacePath(value)) continue;
    paths.add(value);
  }
  return [...paths];
}

function looksLikeWorkspacePath(value: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+$/.test(value) && !/\s/.test(value);
}

export function renderHomePage(): string {
  return pageShell(renderHomeView());
}

export function renderHomeView(): string {
  return `
    <main class="home">
      <form method="post" action="/api/tasks" data-vela-api="create-task">
        <textarea name="requirement" aria-label="描述任务" placeholder="输入需求，按 Enter 创建任务" autofocus></textarea>
        <button type="submit" aria-label="开始任务">发送</button>
      </form>
    </main>
  `;
}

export function renderTaskPage(model: TaskPageViewModel): string {
  return pageShell(renderTaskView(model));
}

export function renderTaskView(model: TaskPageViewModel): string {
  const endpoints = velaApiEndpointsForTask(model.task.id);
  const activeQuestion =
    model.blockingInteraction?.kind === "question" ? model.blockingInteraction.question : model.transcript.find((entry) => entry.question)?.question;
  const terminalStage = ["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"].includes(model.task.stage);
  return `
    <header class="task-topbar">
      <a href="/" aria-label="返回">返回</a>
      <h1>${escapeHtml(model.task.title)}</h1>
      <span data-stage="${model.task.stage}">${escapeHtml(taskStageLabel(model.task.stage))}</span>
      ${
        model.pr.url
          ? `<a data-pr-link href="${escapeHtml(model.pr.url)}">查看 PR</a>`
          : model.controls.canCreatePr
            ? `<button data-action="create-pr" data-api-endpoint="${endpoints.createPr}">创建 PR</button>`
            : model.prReadyGate && !model.prReadyGate.ready
              ? `<span data-pr-ready-gate>${escapeHtml(prReadyGateNotice(model.prReadyGate))}</span>`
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
      <section class="transcript" aria-label="任务记录"${terminalStage ? "" : ' data-runtime-live-log="true"'}>
        ${model.plan && model.controls.canAcceptPlan ? renderDeliveryPlan(model.plan) : ""}
        ${renderEvidenceSummary(model)}
        ${model.transcript
          .filter((entry) => !isInternalUiDiagnosticLine(entry.text) && !/^Stage:/i.test(entry.text.trim()))
          .map(
            (entry) => `
              <article data-message-id="${escapeHtml(entry.id)}" data-role="${entry.role}">
                <span>${escapeHtml(transcriptRoleLabel(entry.role))}</span>
                ${entry.tool ? "" : escapeHtml(entry.text)}
                ${entry.tool ? renderToolEvent(entry.tool) : ""}
              </article>
            `
          )
          .join("")}
        ${renderComposerSurface(model, endpoints, activeQuestion)}
        <div class="task-controls">
          ${model.controls.canAcceptPlan ? `<button data-action="accept-plan" data-api-endpoint="${endpoints.acceptPlan}">确认计划</button>` : ""}
          ${model.controls.canVerify ? `<button data-action="verify" data-api-endpoint="${endpoints.verify}">验证</button>` : ""}
          ${model.controls.canRetry ? `<button data-action="retry" data-api-endpoint="${endpoints.retry}">重试</button>` : ""}
        </div>
      </section>
      ${renderSidePanel(model, endpoints)}
    </main>
  `;
}

function renderDeliveryPlan(plan: TaskPlanViewModel): string {
  return `
    <section class="delivery-plan-card" data-delivery-plan-card="true" aria-label="执行计划">
      <h2>计划已准备好</h2>
      <p>${escapeHtml(plan.goal)}</p>
      <ol>${plan.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>
      <div data-delivery-plan-files>${plan.files.map((file) => `<code>${escapeHtml(file)}</code>`).join("")}</div>
      <div data-delivery-plan-verify>${plan.verifyCommands.map((command) => `<code>${escapeHtml(command)}</code>`).join("")}</div>
      ${plan.risks.length > 0 ? `<ul data-delivery-plan-risks>${plan.risks.map((risk) => `<li>${escapeHtml(risk)}</li>`).join("")}</ul>` : ""}
    </section>
  `;
}

function renderEvidenceSummary(model: TaskPageViewModel): string {
  const evidence = model.evidence;
  if (!evidence) {
    return "";
  }
  const contextFiles = evidence.contextFiles.filter((file) => file.path);
  const plannedFiles = evidence.plannedFiles.filter(Boolean);
  const changedFiles = evidence.changedFiles.filter(Boolean);
  if (contextFiles.length === 0 && plannedFiles.length === 0 && changedFiles.length === 0) {
    return "";
  }

  return `
    <section class="evidence-summary" data-evidence-summary="true" aria-label="任务文件证据">
      ${
        contextFiles.length > 0
          ? `<div data-evidence-context><strong>我检查了</strong>${contextFiles
              .map(
                (file) =>
                  `<code data-evidence-file="${escapeHtml(file.path)}">${escapeHtml(file.path)}</code>${file.reason ? `<small>${escapeHtml(file.reason)}</small>` : ""}`
              )
              .join("")}</div>`
          : ""
      }
      ${
        plannedFiles.length > 0
          ? `<div data-evidence-plan><strong>计划涉及</strong>${plannedFiles.map((file) => `<code>${escapeHtml(file)}</code>`).join("")}</div>`
          : ""
      }
      ${
        changedFiles.length > 0
          ? `<div data-evidence-changes><strong>已修改</strong>${changedFiles.map((file) => `<code>${escapeHtml(file)}</code>`).join("")}</div>`
          : ""
      }
    </section>
  `;
}

function renderSidePanel(model: TaskPageViewModel, endpoints: VelaApiEndpoints): string {
  if (!model.sidePanel.open) {
    return "";
  }
  const logOperations = runtimeOperationsFromTimeline(model.sidePanel.runtimeTimeline);
  const content =
    model.sidePanel.activeTab === "logs"
      ? renderStaticLogs(logOperations)
      : `
      <section data-panel-content="diff">
        ${model.sidePanel.filesChanged.map((file) => `<div data-file-path="${escapeHtml(file)}">${escapeHtml(file)}</div>`).join("")}
        <pre>${escapeHtml(model.sidePanel.unifiedDiff)}</pre>
      </section>
    `;

  return `
    <aside class="side-panel" data-active-tab="${model.sidePanel.activeTab}">
      <div class="side-panel-tabs">
        <button data-panel-tab="diff" data-api-endpoint="${endpoints.diff}">差异</button>
        <button data-panel-tab="logs" data-api-endpoint="${endpoints.logs}">日志</button>
      </div>
      ${content}
    </aside>
  `;
}

function renderStaticLogs(operations: RuntimeOperation[]): string {
  return `
    <section class="logs-panel" data-panel-content="logs">
      ${
        operations.length > 0
          ? operations
              .map(
                (operation) => `
                  <section class="runtime-operation" data-runtime-operation-kind="${operation.kind}" data-runtime-operation-wrap="${operation.wrap}">
                    <div class="runtime-operation-marker" aria-hidden="true"></div>
                    <div class="runtime-operation-body">
                      <header>
                        <strong>${escapeHtml(operation.title)}</strong>
                        ${operation.statusLabel ? `<span>${escapeHtml(operation.statusLabel)}</span>` : ""}
                      </header>
                      <small>${escapeHtml(operation.label)}</small>
                    ${operation.summary ? `<p>${escapeHtml(operation.summary)}</p>` : ""}
                    ${operation.command ? `<pre class="runtime-operation-code" data-runtime-command>${escapeHtml(operation.command)}</pre>` : ""}
                    ${operation.output ? `<pre class="runtime-operation-output" data-runtime-output>${escapeHtml(operation.output)}</pre>` : ""}
                    ${operation.diffPreview ? `<pre class="runtime-operation-diff" data-runtime-diff-preview>${escapeHtml(operation.diffPreview)}</pre>` : ""}
                    ${operation.targetFiles.map((file) => `<code data-runtime-file>${escapeHtml(file)}</code>`).join("")}
                    </div>
                  </section>
                `
              )
              .join("")
          : "<p>还没有运行日志。</p>"
      }
    </section>
  `;
}

function isInternalUiDiagnosticLine(line: string): boolean {
  return /DSL fallback:|stage_transitioned|runtime_event|permission_requested|permission_resolved|question_requested|question_answered/i.test(line);
}

function isStaticLogPanelNoise(text: string): boolean {
  return /DSL fallback:/i.test(text);
}

function renderPermissionCards(model: TaskPageViewModel, endpoints: VelaApiEndpoints): string {
  if (model.permissions.length === 0) {
    return "";
  }

  return `
    <section class="permissions" aria-label="权限请求">
      ${model.permissions
        .map(
          (permission) => {
            const endpoint = `${endpoints.permissions}/${encodeURIComponent(permission.id)}/respond`;
            return `
            <article data-ai-event-card="permission" data-permission-id="${escapeHtml(permission.id)}">
              <h2>确认操作权限</h2>
              <p>${escapeHtml(permission.risk || permission.title)}</p>
              ${permission.command ? `<code>${escapeHtml(permission.command)}</code>` : ""}
              ${(permission.patterns ?? []).length > 0 ? `<ul>${(permission.patterns ?? []).map((pattern) => `<li><code>${escapeHtml(pattern)}</code></li>`).join("")}</ul>` : ""}
              ${(permission.always ?? []).length > 0 ? `<div class="permission-always"><p>始终允许会放行这些模式：</p><ul>${(permission.always ?? []).map((pattern) => `<li><code>${escapeHtml(pattern)}</code></li>`).join("")}</ul></div>` : ""}
              <textarea name="permission-reject-message" placeholder="拒绝时可补充原因"></textarea>
              <button data-action="allow-permission-once" data-api-endpoint="${escapeHtml(endpoint)}" data-permission-reply="once">允许一次</button>
              <button data-action="allow-permission-always" data-api-endpoint="${escapeHtml(endpoint)}" data-permission-reply="always">始终允许</button>
              <button data-action="reject-permission" data-api-endpoint="${escapeHtml(endpoint)}" data-permission-reply="reject">拒绝</button>
            </article>
          `;
          }
        )
        .join("")}
    </section>
  `;
}

function transcriptRoleLabel(role: TaskPageViewModel["transcript"][number]["role"]): string {
  if (role === "user") {
    return "用户";
  }
  if (role === "assistant") {
    return "助手";
  }
  return "系统";
}

function renderComposerSurface(
  model: TaskPageViewModel,
  endpoints: VelaApiEndpoints,
  activeQuestion: NonNullable<TaskPageViewModel["transcript"][number]["question"]> | undefined
): string {
  if (activeQuestion) {
    return `
      <section class="task-input task-input-blocked" data-vela-api="task-input" data-task-input-blocked="question">
        ${renderQuestionRequest(activeQuestion, questionEndpoint(activeQuestion, endpoints), questionRejectEndpoint(activeQuestion, endpoints))}
      </section>
    `;
  }

  const activePermission = model.blockingInteraction?.kind === "permission" ? model.blockingInteraction.permission : model.permissions[0];
  if (activePermission) {
    return `
      <section class="task-input task-input-blocked" data-vela-api="task-input" data-task-input-blocked="permission">
        ${renderPermissionCards({ ...model, permissions: [activePermission] }, endpoints)}
      </section>
    `;
  }

  return `
    <form
      class="task-input"
      data-vela-api="task-input"
      method="post"
      action="${endpoints.messages}"
      data-api-endpoint="${endpoints.messages}"
      data-api-clarifications="${endpoints.clarifications}"
      data-task-stage="${model.task.stage}"
    >
      <textarea name="message" aria-label="请求更改或提出问题" placeholder="请求更改或提出问题"></textarea>
      <button
        type="${model.controls.canStop ? "button" : "submit"}"
        data-composer-primary-action="true"
        data-primary-action-empty="${model.controls.canStop ? "stop" : "send"}"
        data-primary-action-draft="send"
        data-action="${model.controls.canStop ? "stop" : "send"}"
        data-api-endpoint="${model.controls.canStop ? endpoints.stop : endpoints.messages}"
      >${model.controls.canStop ? "停止" : "发送"}</button>
    </form>
  `;
}

function transcriptText(event: TaskSnapshotDto["events"][number]): string {
  if (event.type === "message_received" && event.payload.subtype === "question_requested") {
    const questions = questionArray(event.payload.questions);
    return questions[0]?.question ?? "请确认后继续";
  }

  if (event.type === "message_received" && event.payload.subtype === "question_answered") {
    return "已确认";
  }

  if (event.type === "message_received" && event.payload.subtype === "question_rejected") {
    return "已取消";
  }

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

  if (event.type === "artifact_recorded" && Array.isArray(event.payload.plannedFiles)) {
    return `计划文件：${event.payload.plannedFiles.join(", ")}`;
  }

  if (event.type === "runtime_event") {
    const message = firstString(event.payload.message);
    const subtype = firstString(event.payload.subtype);
    if (message && subtype === "transcript.assistant") {
      return message;
    }
    if (subtype?.startsWith("runtime.tool.")) {
      const timelineTool = runtimeTimelineFromEvents([event])[0];
      return runtimeToolDisplayName(timelineTool?.tool ?? firstString(event.payload.tool));
    }
    return logLineForTaskEvent(event);
  }

  return event.type;
}

function questionPayload(
  event: TaskSnapshotDto["events"][number],
  answeredQuestionIds: ReadonlySet<string> = new Set()
): TaskPageViewModel["transcript"][number]["question"] | undefined {
  if (event.type !== "message_received" || event.payload.subtype !== "question_requested") {
    return undefined;
  }
  const questionId = firstString(event.payload.questionId);
  if (!questionId || answeredQuestionIds.has(questionId)) {
    return undefined;
  }
  return {
    questionId,
    questions: questionArray(event.payload.questions)
  };
}

function blockingInteractionFromSnapshot(
  blockingInteraction: TaskSnapshotDto["blockingInteraction"],
  transcript: TaskPageViewModel["transcript"],
  permissions: TaskPageViewModel["permissions"]
): TaskBlockingInteractionViewModel | undefined {
  if (blockingInteraction?.kind === "question") {
    return blockingInteraction;
  }
  if (blockingInteraction?.kind === "permission") {
    return blockingInteraction;
  }

  const activeQuestion = transcript.find((entry) => entry.question)?.question;
  if (activeQuestion) {
    return {
      kind: "question",
      source: activeQuestion.answerMode === "clarification" ? "vela_clarification" : "opencode_runtime",
      question: activeQuestion
    };
  }

  const activePermission = permissions[0];
  if (activePermission) {
    return {
      kind: "permission",
      source: "opencode_runtime",
      permission: activePermission
    };
  }

  return undefined;
}

function updateEvidenceFromArtifactFrame(
  evidence: TaskSnapshotDto["evidence"],
  frame: { kind: string; selectedFiles: string[]; plannedFiles: string[] }
): TaskSnapshotDto["evidence"] {
  const current = evidence ?? { contextFiles: [], plannedFiles: [], changedFiles: [] };
  if (frame.kind === "plan" && frame.selectedFiles.length > 0) {
    const existing = new Map(current.contextFiles.map((file) => [file.path, file]));
    for (const path of frame.selectedFiles) {
      existing.set(path, existing.get(path) ?? { path });
    }
    return { ...current, contextFiles: [...existing.values()] };
  }
  if (frame.kind === "plan" && frame.plannedFiles.length > 0) {
    return { ...current, plannedFiles: Array.from(new Set([...current.plannedFiles, ...frame.plannedFiles])) };
  }
  return current;
}

function toolPayload(event: TaskSnapshotDto["events"][number]): TaskPageViewModel["transcript"][number]["tool"] | undefined {
  if (event.type !== "runtime_event" || typeof event.payload.subtype !== "string" || !event.payload.subtype.startsWith("runtime.tool.")) {
    return undefined;
  }
  const timelineTool = runtimeTimelineFromEvents([event])[0];
  const operation = timelineTool ? runtimeOperationsFromTimeline([timelineTool])[0] : undefined;
  return {
    subtype: event.payload.subtype,
    tool: timelineTool?.tool ?? firstString(event.payload.tool),
    title: operation?.title ?? runtimeToolDisplayName(timelineTool?.tool ?? firstString(event.payload.tool)),
    command: operation?.command,
    label: operation?.label,
    statusLabel: operation?.statusLabel,
    output: operation?.output,
    diffPreview: operation?.diffPreview,
    targetFiles: operation?.targetFiles ?? runtimeToolTargetFiles({ filePath: timelineTool?.filePath ?? firstString(event.payload.filePath) }),
    status: timelineTool?.status ?? firstString(event.payload.status)
  };
}

function questionArray(value: unknown): NonNullable<TaskPageViewModel["transcript"][number]["question"]>["questions"] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(isRecord)
    .map((item) => ({
      slot: firstString(item.slot),
      header: firstString(item.header) ?? "",
      question: firstString(item.question) ?? "",
      options: Array.isArray(item.options)
        ? item.options.filter(isRecord).map((option) => ({
            label: firstString(option.label) ?? "",
            description: firstString(option.description) ?? "",
            recommended:
              typeof option.recommended === "boolean"
                ? option.recommended
                : typeof option.default === "boolean"
                  ? option.default
                  : typeof option.selected === "boolean"
                    ? option.selected
                    : undefined
          }))
        : [],
      multiple: typeof item.multiple === "boolean" ? item.multiple : undefined,
      custom: typeof item.custom === "boolean" ? item.custom : undefined
    }));
}

function renderQuestionRequest(question: NonNullable<TaskPageViewModel["transcript"][number]["question"]>, endpoint: string, rejectEndpoint?: string): string {
  const item = question.questions[0];
  const progress = question.questions
    .map(
      (_, index) => `
        <button type="button" class="question-progress-segment" data-question-progress-segment="${index}" data-state="${index === 0 ? "active" : "pending"}" data-active="${index === 0 ? "true" : "false"}" data-answered="false" aria-label="问题 ${index + 1}"></button>
      `
    )
    .join("");
  const reviewProgress = `
        <button type="button" class="question-progress-segment" data-question-progress-segment="review" data-state="pending" data-active="false" data-answered="false" aria-label="确认答案"></button>
      `;
  if (!item) {
    return `
      <form class="question-request question-dock question-wizard" data-ai-event-card="question" data-question-wizard="true" data-answer-mode="${escapeHtml(question.answerMode ?? "runtime_question")}" data-question-id="${escapeHtml(question.questionId)}" data-current-question-index="0" data-api-endpoint="${escapeHtml(endpoint)}">
        <div class="question-progress">${progress}${reviewProgress}</div>
      </form>
    `;
  }

  return `
    <form class="question-request question-dock question-wizard" data-ai-event-card="question" data-question-wizard="true" data-answer-mode="${escapeHtml(question.answerMode ?? "runtime_question")}" data-question-id="${escapeHtml(question.questionId)}" data-current-question-index="0" data-api-endpoint="${escapeHtml(endpoint)}">
      <div class="question-progress">${progress}${reviewProgress}</div>
            <section class="question-dock-item" data-question-index="0" ${item.slot ? `data-slot="${escapeHtml(item.slot)}"` : ""} ${item.multiple ? "data-multiple=\"true\"" : ""}>
              <div class="question-dock-header">
                <span>${escapeHtml(item.header || "问题 1")}</span>
                <small>${item.multiple ? "可多选" : "单选"}</small>
              </div>
              <p>${escapeHtml(item.question)}</p>
              <div class="question-option-list">
              ${item.options
                .map(
                  (option) => `
                    <label class="question-option" data-question-option="${escapeHtml(option.label)}" ${option.recommended ? "data-recommended=\"true\"" : ""}>
                      <input type="${item.multiple ? "checkbox" : "radio"}" name="${question.answerMode === "clarification" ? "clarification-0" : "question-0"}" value="${escapeHtml(option.label)}" />
                      <span class="question-option-label">${escapeHtml(option.label)}</span>
                      ${option.recommended ? `<span class="question-option-badge">推荐</span>` : ""}
                      <small>${escapeHtml(option.description)}</small>
                    </label>
                  `
                )
                .join("")}
              </div>
              ${item.custom !== false ? `<textarea name="${question.answerMode === "clarification" ? "clarification-0-custom" : "question-0-custom"}" placeholder="手动输入答案"></textarea>` : ""}
            </section>
      <div class="question-actions">
        <button type="button" data-action="next-question">${question.questions.length > 1 ? "下一题" : "查看确认"}</button>
        ${question.answerMode === "clarification" || !rejectEndpoint ? "" : `<button type="button" data-action="reject-question" data-api-endpoint="${escapeHtml(rejectEndpoint)}">取消</button>`}
      </div>
    </form>
  `;
}

function questionEndpoint(question: NonNullable<TaskPageViewModel["transcript"][number]["question"]>, endpoints: VelaApiEndpoints): string {
  return question.answerMode === "clarification" ? endpoints.clarifications : `${endpoints.questions}/${encodeURIComponent(question.questionId)}/respond`;
}

function questionRejectEndpoint(question: NonNullable<TaskPageViewModel["transcript"][number]["question"]>, endpoints: VelaApiEndpoints): string | undefined {
  return question.answerMode === "clarification" ? undefined : `${endpoints.questions}/${encodeURIComponent(question.questionId)}/reject`;
}

function renderToolEvent(tool: NonNullable<TaskPageViewModel["transcript"][number]["tool"]>): string {
  const description = tool.statusLabel ?? runtimeToolEventDescription(tool);
  return `
    <section class="ai-tool-event" data-ai-event-card="tool" data-tool-status="${escapeHtml(tool.status ?? "updated")}">
      <div class="ai-tool-event-icon" aria-hidden="true"></div>
      <div class="ai-tool-event-body">
        <div class="ai-tool-event-title">
          <strong>${escapeHtml(runtimeToolDisplayName(tool.tool))}</strong>
          ${description ? `<span>${escapeHtml(description)}</span>` : ""}
        </div>
        ${tool.command ? `<pre class="runtime-operation-code" data-runtime-command>${escapeHtml(tool.command)}</pre>` : ""}
        ${tool.output ? `<pre class="runtime-operation-output" data-runtime-output>${escapeHtml(tool.output)}</pre>` : ""}
        ${tool.diffPreview ? `<pre class="runtime-operation-diff" data-runtime-diff-preview>${escapeHtml(tool.diffPreview)}</pre>` : ""}
        ${(tool.targetFiles ?? []).map((file) => `<code data-runtime-file>${escapeHtml(file)}</code>`).join("")}
      </div>
    </section>
  `;
}

function isInternalDiagnosticEvent(event: TaskSnapshotDto["events"][number]): boolean {
  return event.type === "message_received" && typeof event.payload.message === "string" && event.payload.message.startsWith("DSL fallback:");
}

function isPublicTranscriptText(text: string): boolean {
  return !isInternalRuntimeMessage(text);
}

function isTranscriptEvent(event: TaskSnapshotDto["events"][number]): boolean {
  if (isInternalDiagnosticEvent(event)) {
    return false;
  }
  if (event.type === "message_received") {
    return typeof event.payload.runtimeEvent !== "string";
  }
  if (event.type !== "runtime_event") {
    return true;
  }

  const subtype = firstString(event.payload.subtype);
  return subtype === "transcript.assistant" || Boolean(subtype?.startsWith("runtime.tool."));
}

function transcriptRole(event: TaskSnapshotDto["events"][number]): TaskPageViewModel["transcript"][number]["role"] {
  if (event.type === "runtime_event" && event.payload.subtype === "transcript.assistant") {
    return "assistant";
  }
  if (event.type === "message_received" && event.payload.subtype === "agent_progress") {
    return "assistant";
  }
  if (event.type === "message_received" && event.payload.subtype !== "question_requested") {
    return "user";
  }
  return "system";
}

function logLineForTaskEvent(event: TaskSnapshotDto["events"][number]): string {
  if (event.type !== "runtime_event") {
    const message = event.payload.message ?? event.payload.requirement ?? event.payload.runtimeEvent;
    return typeof message === "string" && message.length > 0 ? `${event.stage} ${event.type} ${message}` : `${event.stage} ${event.type}`;
  }

  const parts = [
    event.payload.opencodeEventType ?? event.payload.subtype,
    event.payload.tool,
    event.payload.command ?? event.payload.filePath ?? event.payload.title,
    event.payload.status,
    event.payload.message
  ].filter((part): part is string => typeof part === "string" && part.length > 0);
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
