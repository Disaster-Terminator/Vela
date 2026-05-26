import {
  ArrowLeft,
  ArrowUp,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  GitPullRequest,
  Layers3,
  LoaderCircle,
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
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Badge } from "./components/ui/badge.js";
import { Button } from "./components/ui/button.js";
import { Textarea } from "./components/ui/textarea.js";
import { InlineWaveform } from "./components/InlineWaveform.js";
import { DiffViewer } from "./components/DiffViewer.js";
import { PRStatusBadge } from "./components/pr-status-badge.js";
import { TaskStatusBadge } from "./components/task-status-badge.js";
import { PermissionRequestCard, QuestionRequestCard, ToolEventCard, type PermissionReplyBody, type QuestionAnswerBody } from "./components/ai-event-card.js";
import type { RuntimeStatusResponse, TaskListItemDto } from "./apiClient.js";
import { useBrowserVoiceInput, voiceDisplayText, type ComposerSelection, type VoiceInsertion, type VoiceStatus } from "./browserVoiceInput.js";
import { cn } from "./lib/utils.js";
import { parseDiffStats } from "./lib/utils.js";
import { artifactPanelTab, velaApiEndpointsForTask, type TaskPageViewModel } from "./index.js";

export type HomePageProps = {
  tasks?: TaskListItemDto[];
  taskTotal?: number;
  tasksLoaded?: boolean;
  taskView?: "active" | "archived";
  runtimeStatus?: RuntimeStatusResponse | { mode: "checking" | "unreachable"; missing?: string[] };
  onTaskViewChange?: (view: "active" | "archived") => void;
  onCreateTask?: (requirement: string) => void | Promise<void>;
  onArchiveTask?: (taskId: string) => void | Promise<void>;
  onUnarchiveTask?: (taskId: string) => void | Promise<void>;
};

export type TaskPageProps = {
  model: TaskPageViewModel;
  actionError?: string | null;
  onAction?: (action: string, endpoint: string, body?: Record<string, unknown>) => void | Promise<void>;
  onMessage?: (message: string, stage: TaskPageViewModel["task"]["stage"]) => void | Promise<void>;
  onRecreateTask?: (requirement: string) => void | Promise<void>;
};

type ReviewPanelTab = TaskPageViewModel["sidePanel"]["activeTab"] | "verify";
type ReviewPanelState = {
  open: boolean;
  activeTab: ReviewPanelTab;
  manualStage?: TaskPageViewModel["task"]["stage"];
  selectedArtifactId?: string | null;
};

type TaskComposerPrefill = {
  id: string;
  text: string;
};

export type ComposerKeyLike = {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean;
};

export function shouldSubmitComposerKey(event: ComposerKeyLike): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing;
}

export function homeComposerSubmitState(isSubmitting: boolean): { ariaLabel: string; label: string; icon: "arrow" | "loading"; disabled: boolean } {
  return isSubmitting
    ? { ariaLabel: "Creating task", label: "发送中", icon: "loading", disabled: true }
    : { ariaLabel: "Start task", label: "发送", icon: "arrow", disabled: false };
}

function homeRuntimeMessage(runtimeStatus: NonNullable<HomePageProps["runtimeStatus"]>): string {
  if (runtimeStatus.mode === "checking") {
    return "正在确认 Vela runtime 连接，暂时不能创建任务。";
  }
  if (runtimeStatus.mode === "unreachable") {
    return "无法连接 Vela API，暂时不能创建任务。";
  }
  if (runtimeStatus.mode === "misconfigured") {
    const missing = runtimeStatus.missing?.length ? `缺少 ${runtimeStatus.missing.join(", ")}。` : "";
    return `当前连接的 Vela API 不是完整 runtime 模式，不能创建可执行任务。${missing}`;
  }
  return "当前连接的 Vela API 不是 runtime 模式，不能创建可执行任务。";
}

export function stopComposerDraftState(pendingSteeringText: string | null): {
  draftText: string | null;
  pendingSteeringText: string | null;
  notice: string | null;
  selection: ComposerSelection | null;
} {
  if (!pendingSteeringText) {
    return { draftText: null, pendingSteeringText: null, notice: null, selection: null };
  }

  return {
    draftText: pendingSteeringText,
    pendingSteeringText: null,
    notice: "已中断运行，刚才的 steering 已回填到输入框。确认后可重新发送。",
    selection: { start: pendingSteeringText.length, end: pendingSteeringText.length }
  };
}

export function nextReviewPanelState(
  current: ReviewPanelState,
  next: {
    stage: TaskPageViewModel["task"]["stage"];
    defaultOpen: boolean;
    defaultTab: ReviewPanelTab;
  }
): ReviewPanelState {
  if (current.manualStage === next.stage) {
    return current;
  }

  return {
    open: next.defaultOpen,
    activeTab: next.defaultTab,
    manualStage: undefined
  };
}

function homeVoiceAriaLabel(status: VoiceStatus): string {
  switch (status) {
    case "checking_support":
      return "正在检查语音识别支持";
    case "requesting_permission":
      return "正在请求麦克风权限";
    case "listening":
      return "停止网页内语音输入";
    case "stopping":
      return "正在停止网页内语音输入";
    case "unsupported":
      return "当前浏览器不支持网页内语音识别";
    case "error":
      return "网页内语音输入失败";
    case "idle":
    default:
      return "开始网页内语音输入";
  }
}

function homeVoicePreventsCollapse(status: VoiceStatus): boolean {
  return status !== "idle";
}

function homeVoiceShowsWaveform(status: VoiceStatus): boolean {
  return status === "listening" || status === "stopping" || status === "requesting_permission";
}

function removeInterimFromManualDraft(
  value: string,
  selection: ComposerSelection,
  insertion: VoiceInsertion | null
): { value: string; selection: ComposerSelection } {
  if (!insertion?.interimText) {
    return { value, selection };
  }

  const expectedInterimStart = insertion.beforeText.length + insertion.finalText.length;
  const interimStart = value.indexOf(insertion.interimText, Math.max(0, expectedInterimStart - 1));
  if (interimStart === -1) {
    return { value, selection };
  }

  const interimEnd = interimStart + insertion.interimText.length;
  const nextValue = `${value.slice(0, interimStart)}${value.slice(interimEnd)}`;
  const adjustOffset = (offset: number) => {
    if (offset <= interimStart) {
      return offset;
    }
    if (offset <= interimEnd) {
      return interimStart;
    }
    return offset - insertion.interimText.length;
  };

  return {
    value: nextValue,
    selection: {
      start: adjustOffset(selection.start),
      end: adjustOffset(selection.end)
    }
  };
}

const completedStages = new Set(["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"]);
const diffDefaultStages = new Set(["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created"]);
const homeExampleTasks = [
  "文章详情页新增字数统计，并展示预计阅读时间。",
  "把 Popular Tags 侧边栏前 5 个标签加上高亮标记。",
  "在 Profile 页面新增 About Me 标签页，展示用户简介。"
];

export function HomePage({
  tasks = [],
  taskTotal,
  tasksLoaded = true,
  taskView = "active",
  runtimeStatus,
  onTaskViewChange,
  onCreateTask,
  onArchiveTask,
  onUnarchiveTask
}: HomePageProps) {
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [tone, setTone] = useState<"pure" | "graphite">("pure");
  const [draftText, setDraftText] = useState("");
  const [selection, setSelection] = useState<ComposerSelection>({ start: 0, end: 0 });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [archivePendingIds, setArchivePendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const requirementRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRef = useRef<ComposerSelection>({ start: 0, end: 0 });
  const archivePendingRef = useRef<Set<string>>(new Set());
  const submitState = homeComposerSubmitState(isSubmitting);
  const runtimeMessage = runtimeStatus && runtimeStatus.mode !== "full_runtime" ? homeRuntimeMessage(runtimeStatus) : null;
  const runtimeBlocked = Boolean(runtimeMessage);
  const visibleTaskTotal = taskTotal ?? tasks.length;
  const visibleTasks = tasks.filter((task) => (taskView === "archived" ? task.archivedAt != null : task.archivedAt == null));

  const updateSelection = useCallback((nextSelection: ComposerSelection) => {
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
  }, []);

  const readRequirementSelection = useCallback(() => {
    const input = requirementRef.current;
    if (!input) {
      return selection;
    }

    return {
      start: input.selectionStart ?? selection.start,
      end: input.selectionEnd ?? selection.end
    };
  }, [selection]);

  const captureRequirementSelection = useCallback(() => {
    const nextSelection = readRequirementSelection();
    updateSelection(nextSelection);
    return nextSelection;
  }, [readRequirementSelection, updateSelection]);

  const { voiceState, startVoice, stopVoice, cancelVoice } = useBrowserVoiceInput({
    textareaRef: requirementRef,
    draftText,
    setDraftText,
    getSelection: captureRequirementSelection,
    onUnsupportedMessage: (message) => {
      setVoiceNotice(message);
      setComposerExpanded(true);
      requirementRef.current?.focus();
    }
  });
  const voiceText = voiceDisplayText(voiceState.insertion) ?? draftText;
  const voiceMessage = voiceState.message ?? voiceNotice;
  const voiceWaveformActive = homeVoiceShowsWaveform(voiceState.status);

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

  async function createTaskFromComposer(requirement: string) {
    if (isSubmitting || runtimeBlocked) {
      return;
    }
    if (requirement) {
      setSubmitError(null);
      setIsSubmitting(true);
      try {
        await onCreateTask?.(requirement);
      } catch (error) {
        setSubmitError(error instanceof Error ? error.message : "任务提交失败");
      } finally {
        setIsSubmitting(false);
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await createTaskFromComposer(draftText.trim());
  }

  function resizeRequirementInput() {
    const input = requirementRef.current;
    if (!input) {
      return;
    }
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }

  function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    captureRequirementSelection();
    if (!shouldSubmitComposerKey(event)) {
      return;
    }
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  function handleHomeKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && (voiceState.status === "listening" || voiceState.status === "requesting_permission" || voiceState.status === "stopping")) {
      event.preventDefault();
      event.stopPropagation();
      cancelVoice();
      return;
    }
    submitOnEnter(event);
  }

  function updateDraftFromManualInput(event: ChangeEvent<HTMLTextAreaElement>) {
    const rawSelection = {
      start: event.currentTarget.selectionStart ?? event.currentTarget.value.length,
      end: event.currentTarget.selectionEnd ?? event.currentTarget.value.length
    };
    const manualDraft = removeInterimFromManualDraft(event.currentTarget.value, rawSelection, voiceState.insertion);
    if (voiceState.insertion) {
      cancelVoice();
    }
    setDraftText(manualDraft.value);
    updateSelection(manualDraft.selection);
  }

  async function toggleVoiceInput() {
    captureRequirementSelection();
    if (voiceState.status === "listening" || voiceState.status === "stopping") {
      stopVoice();
      return;
    }
    if (voiceState.status === "checking_support" || voiceState.status === "requesting_permission") {
      cancelVoice();
      return;
    }

    setVoiceNotice(null);
    setComposerExpanded(true);
    await startVoice();
  }

  function startExample(requirement: string) {
    setDraftText(requirement);
    const nextSelection = { start: requirement.length, end: requirement.length };
    updateSelection(nextSelection);
    setComposerExpanded(true);
    window.requestAnimationFrame(() => {
      requirementRef.current?.focus();
      requirementRef.current?.setSelectionRange(requirement.length, requirement.length);
    });
    void createTaskFromComposer(requirement);
  }

  async function mutateArchive(taskId: string) {
    if (archivePendingRef.current.has(taskId)) {
      return;
    }
    archivePendingRef.current.add(taskId);
    setArchivePendingIds(new Set(archivePendingRef.current));
    try {
      if (taskView === "archived") {
        await onUnarchiveTask?.(taskId);
      } else {
        await onArchiveTask?.(taskId);
      }
    } finally {
      archivePendingRef.current.delete(taskId);
      setArchivePendingIds(new Set(archivePendingRef.current));
    }
  }

  function collapseIfLeavingComposer(event: FocusEvent<HTMLFormElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      if (!draftText.trim() && !homeVoicePreventsCollapse(voiceState.status)) {
        setComposerExpanded(false);
      }
    }
  }

  useEffect(() => {
    resizeRequirementInput();
  }, [voiceText]);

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
        <div className="home-composer-sticky">
          <h1>接下来我们需要编写什么代码？</h1>
          <form
            method="post"
            action="/api/tasks"
            data-vela-api="create-task"
            data-home-composer="vela-task-composer"
            data-composer-expanded={composerExpanded ? "true" : "false"}
            data-runtime-mode={runtimeStatus?.mode}
            onSubmit={submit}
            onFocus={() => setComposerExpanded(true)}
            onBlur={collapseIfLeavingComposer}
            className={cn("home-task-form", composerExpanded && "home-task-form-expanded")}
          >
            <button type="button" aria-label="Add context" className="composer-icon-button composer-leading-action">
              +
            </button>
            <Textarea
              ref={requirementRef}
              name="requirement"
              aria-label="Requirement"
              placeholder="描述任务"
              rows={1}
              value={voiceText}
              onChange={updateDraftFromManualInput}
              onInput={resizeRequirementInput}
              onSelect={captureRequirementSelection}
              onKeyUp={captureRequirementSelection}
              onClick={captureRequirementSelection}
              onFocus={captureRequirementSelection}
              onKeyDown={handleHomeKeyDown}
            />
            <div className="composer-quick-actions">
              <button
                type="button"
                aria-label={homeVoiceAriaLabel(voiceState.status)}
                className="composer-icon-button"
                data-voice-active={voiceState.status === "listening" || voiceState.status === "stopping" ? "true" : "false"}
                onClick={() => void toggleVoiceInput()}
              >
                <Mic aria-hidden="true" size={20} />
              </button>
              <InlineWaveform levels={voiceState.levels} active={voiceWaveformActive} label="语音输入波形" />
              <Button
                type="submit"
                size="icon"
                aria-label={runtimeBlocked ? "Runtime unavailable" : submitState.ariaLabel}
                className="composer-submit"
                disabled={submitState.disabled || runtimeBlocked}
                data-submitting={isSubmitting ? "true" : "false"}
              >
                {submitState.icon === "loading" ? <LoaderCircle aria-hidden="true" size={18} /> : <ArrowUp aria-hidden="true" size={20} strokeWidth={2.5} />}
                <span className="sr-only">{submitState.label}</span>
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
            {voiceMessage ? <p className="home-submit-error voice-status-message" aria-live="polite">{voiceMessage}</p> : null}
            {runtimeMessage ? <p className="home-submit-error" data-runtime-mode-warning>{runtimeMessage}</p> : null}
            {submitError ? <p className="home-submit-error">{submitError}</p> : null}
          </form>
        </div>

        <section className="recent-task-section" data-recent-tasks data-recent-tasks-loading={tasksLoaded ? "false" : "true"}>
          <div className="recent-task-tabs">
            <button type="button" aria-current={taskView === "active" ? "page" : undefined} onClick={() => onTaskViewChange?.("active")}>
              任务
            </button>
            <button type="button" aria-current={taskView === "archived" ? "page" : undefined} onClick={() => onTaskViewChange?.("archived")}>
              归档
            </button>
            <Search aria-hidden="true" size={18} />
          </div>
          <div className="recent-task-list">
            {visibleTasks.length > 0 || visibleTaskTotal > 0 || tasksLoaded ? (
              <p>
                {visibleTasks.length > 0 || visibleTaskTotal > 0
                  ? `${taskView === "archived" ? "归档" : "过去 7 天"} · ${visibleTaskTotal}`
                  : taskView === "archived"
                    ? "暂无归档任务"
                    : "开始你的第一个任务"}
              </p>
            ) : null}
            {visibleTasks.length > 0 ? (
              visibleTasks.map((task) => (
                <div key={task.id} className="recent-task-row" data-archive-pending={archivePendingIds.has(task.id) ? "true" : "false"}>
                  <a href={`/tasks/${encodeURIComponent(task.id)}`} className="recent-task-link">
                    <span>
                      <strong>{task.title}</strong>
                      <small>
                        {formatTaskDate(task.updatedAt)} · Conduit sandbox · {task.id.slice(0, 8)}
                      </small>
                    </span>
                    <span className="recent-task-diff">
                      <Badge variant="secondary">{stageLabel(task.stage)}</Badge>
                    </span>
                  </a>
                  <button
                    type="button"
                    className="recent-task-archive"
                    data-action={taskView === "archived" ? "unarchive-task" : "archive-task"}
                    aria-label={taskView === "archived" ? "取消归档" : "归档任务"}
                    disabled={archivePendingIds.has(task.id)}
                    onClick={() => void mutateArchive(task.id)}
                  >
                    <Archive aria-hidden="true" size={21} />
                  </button>
                </div>
              ))
            ) : tasksLoaded && taskView === "active" && visibleTaskTotal === 0 ? (
              <div className="home-example-grid">
                {homeExampleTasks.map((requirement) => (
                  <button key={requirement} type="button" className="home-example-card" onClick={() => startExample(requirement)}>
                    <span>{requirement}</span>
                    <strong>开始</strong>
                  </button>
                ))}
              </div>
            ) : null}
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
    clarifying: "确认中",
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

export function TaskPage({ model, actionError, onAction, onMessage, onRecreateTask }: TaskPageProps) {
  const endpoints = velaApiEndpointsForTask(model.task.id);
  const defaultSidePanelOpen = model.sidePanel.open || completedStages.has(model.task.stage);
  const defaultPanelTab: ReviewPanelTab =
    model.task.stage === "failed" || model.task.stage === "cancelled"
      ? "logs"
      : diffDefaultStages.has(model.task.stage)
        ? "diff"
        : model.sidePanel.activeTab;
  const [panel, setPanel] = useState<ReviewPanelState>({
    open: defaultSidePanelOpen,
    activeTab: defaultPanelTab,
    manualStage: undefined
  });

  useEffect(() => {
    setPanel((current) =>
      nextReviewPanelState(current, {
        stage: model.task.stage,
        defaultOpen: defaultSidePanelOpen,
        defaultTab: defaultPanelTab
      })
    );
  }, [defaultSidePanelOpen, defaultPanelTab, model.task.stage]);

  function openReviewPanel(activeTab: ReviewPanelTab) {
    setPanel((current) => ({ ...current, open: true, activeTab, manualStage: model.task.stage }));
  }

  function openArtifactPanel(artifact: TaskPageViewModel["artifacts"][number]) {
    setPanel({
      open: true,
      activeTab: artifactPanelTab(artifact.kind),
      manualStage: model.task.stage,
      selectedArtifactId: artifact.id
    });
  }

  const [composerPrefill, setComposerPrefill] = useState<TaskComposerPrefill | null>(null);

  function requestPlanRevision() {
    setComposerPrefill({
      id: `revise-plan-${Date.now()}`,
      text: "请根据以下反馈修改计划："
    });
  }

  const terminalStage = completedStages.has(model.task.stage);
  const splitLayout = panel.open;
  const transcriptPane = (
    <TaskTranscript
      model={model}
      endpoints={endpoints}
      splitLayout={splitLayout}
      onAction={onAction}
      onOpenReviewPanel={openReviewPanel}
      onOpenArtifactPanel={openArtifactPanel}
      onRequestPlanRevision={requestPlanRevision}
      onMessage={onMessage}
      onRecreateTask={onRecreateTask}
      actionError={actionError ?? null}
      composerPrefill={composerPrefill}
    />
  );
  const reviewPane = panel.open ? (
    <ReviewPanel
      model={model}
      endpoints={endpoints}
      activeTab={panel.activeTab}
      splitLayout={splitLayout}
      onTabChange={(activeTab) => setPanel((current) => ({ ...current, open: true, activeTab, manualStage: model.task.stage }))}
      onClose={() => setPanel((current) => ({ ...current, open: false, manualStage: model.task.stage }))}
      selectedArtifactId={panel.selectedArtifactId ?? model.sidePanel.selectedArtifactId ?? null}
    />
  ) : null;

  return (
    <TaskShell model={model} terminalStage={terminalStage} splitLayout={splitLayout}>
      <TaskTopbar model={model} endpoints={endpoints} onAction={onAction} />
      <main
        className={cn(
          "task-console-layout",
          terminalStage ? "task-console-layout-completed" : "task-console-layout-running",
          panel.open && "task-console-layout-open"
        )}
      >
        {panel.open ? (
          <Group
            id={`task-${model.task.id}-review-layout`}
            className="task-resizable-group"
            orientation="horizontal"
            defaultLayout={{ "task-transcript": 44, "task-review": 56 }}
            resizeTargetMinimumSize={{ fine: 12, coarse: 32 }}
            data-task-resizable-split="true"
          >
            <Panel id="task-transcript" className="task-resizable-pane task-resizable-pane-transcript" minSize="32%" defaultSize="44%">
              {transcriptPane}
            </Panel>
            <Separator id="task-review-resizer" className="task-resize-handle" />
            <Panel id="task-review" className="task-resizable-pane task-resizable-pane-review" minSize="50%" defaultSize="56%" collapsible collapsedSize="0%">
              {reviewPane}
            </Panel>
          </Group>
        ) : (
          transcriptPane
        )}
      </main>
    </TaskShell>
  );
}

function TaskShell({
  model,
  terminalStage,
  splitLayout,
  children
}: {
  model: TaskPageViewModel;
  terminalStage: boolean;
  splitLayout: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="task-console"
      data-vela-task-shell="true"
      data-task-shell
      data-task-id={model.task.id}
      data-task-mode={terminalStage ? "completed" : "running"}
      data-task-layout={splitLayout ? "split" : "single"}
    >
      {children}
    </div>
  );
}

function TaskTranscript({
  model,
  endpoints,
  splitLayout,
  onAction,
  onOpenReviewPanel,
  onOpenArtifactPanel,
  onRequestPlanRevision,
  composerPrefill,
  actionError,
  onMessage,
  onRecreateTask
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  splitLayout: boolean;
  onAction?: TaskPageProps["onAction"];
  onOpenReviewPanel: (activeTab: ReviewPanelTab) => void;
  onOpenArtifactPanel: (artifact: TaskPageViewModel["artifacts"][number]) => void;
  onRequestPlanRevision: () => void;
  composerPrefill: TaskComposerPrefill | null;
  actionError?: string | null;
  onMessage?: TaskPageProps["onMessage"];
  onRecreateTask?: TaskPageProps["onRecreateTask"];
}) {
  const terminalStage = completedStages.has(model.task.stage);

  return (
    <section className="task-transcript" aria-label="Task transcript" data-task-transcript data-scroll-region={splitLayout ? "left" : "page"}>
      <div className="task-transcript-scroll" data-task-transcript-scroll="true">
        <StageRail stage={model.task.stage} />
        {terminalStage ? (
          <CompletedDeliveryReport
            model={model}
            endpoints={endpoints}
            onAction={onAction}
            onOpenArtifact={onOpenArtifactPanel}
            onOpenDiff={() => onOpenReviewPanel("diff")}
            onRequestPlanRevision={onRequestPlanRevision}
          />
        ) : (
          <>
            <TranscriptMessages model={model} endpoints={endpoints} onAction={onAction} />
            <ArtifactGateCards model={model} endpoints={endpoints} onAction={onAction} onOpenArtifact={onOpenArtifactPanel} onRequestPlanRevision={onRequestPlanRevision} />
            <ChangedFiles model={model} onOpenDiff={() => onOpenReviewPanel("diff")} />
            <TaskControls model={model} endpoints={endpoints} onAction={onAction} />
          </>
        )}
        {model.runtimeNotice ? (
          <div className="task-runtime-warning" role="status" data-runtime-binding-warning>
            {model.runtimeNotice}
          </div>
        ) : null}
        {actionError ? (
          <div className="task-action-error" role="alert" data-task-action-error>
            {actionError}
          </div>
        ) : null}
      </div>
      <div className="task-composer-dock" data-task-composer-dock="true">
        {model.runtimeNotice ? (
          <RuntimeBindingRecovery model={model} onRecreateTask={onRecreateTask} />
        ) : (
          <TaskComposer model={model} endpoints={endpoints} onAction={onAction} onMessage={onMessage} prefill={composerPrefill} />
        )}
      </div>
    </section>
  );
}

function RuntimeBindingRecovery({
  model,
  onRecreateTask
}: {
  model: TaskPageViewModel;
  onRecreateTask?: TaskPageProps["onRecreateTask"];
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const requirement = model.transcript.find((entry) => entry.role === "user")?.text || model.task.title;

  async function recreateTask() {
    if (!onRecreateTask || isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    try {
      await onRecreateTask(requirement);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="task-input task-input-blocked runtime-relaunch" data-runtime-relaunch="true" data-task-input-blocked="runtime">
      <div>
        <strong>正在创建可执行任务</strong>
        <p>我会用同一需求创建新的 runtime 任务，并跳转到可继续澄清、执行和接收 OpenCode 事件的页面。</p>
      </div>
      <Button type="button" onClick={() => void recreateTask()} disabled={!onRecreateTask || isSubmitting}>
        {isSubmitting ? <LoaderCircle aria-hidden="true" size={16} /> : <Play aria-hidden="true" size={16} />}
        重新创建 runtime 任务
      </Button>
    </div>
  );
}

function CompletedDeliveryReport({
  model,
  endpoints,
  onAction,
  onOpenArtifact,
  onOpenDiff,
  onRequestPlanRevision
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onOpenArtifact: (artifact: TaskPageViewModel["artifacts"][number]) => void;
  onOpenDiff: () => void;
  onRequestPlanRevision: () => void;
}) {
  const userPrompt = model.transcript.find((entry) => entry.role === "user")?.text ?? model.task.title;
  const transcriptSummaryItems = model.transcript
    .filter((entry) => entry.role === "assistant" && !entry.tool && !entry.question)
    .map((entry) => deliverySummaryText(entry.text))
    .filter((text): text is string => Boolean(text))
    .slice(-6);
  const summaryItems = transcriptSummaryItems.length > 0 ? transcriptSummaryItems : generatedDeliverySummaryItems(model, userPrompt);
  const reportLogLines = model.sidePanel.logLines.filter((line) => !isInternalReportDiagnostic(line));
  const visibleTestingLines = deliveryTestingLines(reportLogLines);
  const artifactVersions = model.artifacts.filter((artifact) => artifact.version).map((artifact) => artifact.version as number);
  const versions = artifactVersions.length > 0 ? Array.from(new Set(artifactVersions)).sort((left, right) => left - right) : [1];

  return (
    <article className="delivery-report" data-delivery-report>
      <div className="delivery-requirement-bubble" data-delivery-requirement>
        {userPrompt}
      </div>
      <nav className="delivery-version-tabs" aria-label="Delivery versions">
        {versions.map((version) => (
          <button key={version} type="button" data-delivery-version={version} aria-current={version === versions[versions.length - 1] ? "page" : undefined}>
            版本 {version}
          </button>
        ))}
      </nav>
      <section className="delivery-section" data-delivery-section="summary">
        <h2>Summary</h2>
        {summaryItems.length > 0 ? (
          <ul>
            {summaryItems.map((item, index) => (
              <li key={`${index}:${item}`}>{item}</li>
            ))}
          </ul>
        ) : (
          <p>任务已完成，变更摘要等待运行时产物补全。</p>
        )}
      </section>
      <section className="delivery-section" data-delivery-section="testing">
        <h2>Testing</h2>
        {visibleTestingLines.length > 0 ? (
          <ul className="delivery-test-list">
            {visibleTestingLines.map((line, index) => (
              <li key={`${index}:${line}`}>
                <Check aria-hidden="true" size={16} />
                <code>{line}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p>还没有验证日志。</p>
        )}
      </section>
      <section className="delivery-files-card" data-delivery-files-card data-open-diff-trigger>
        <button type="button" onClick={onOpenDiff}>
          <span>文件 ({model.sidePanel.filesChanged.length})</span>
          <ChevronRight aria-hidden="true" size={18} />
        </button>
        {model.sidePanel.filesChanged.length > 0 ? (
          <div className="delivery-file-list">
            {model.sidePanel.filesChanged.map((file) => (
              <button key={file} type="button" data-file-path={file} onClick={onOpenDiff}>
                <span>{file.split("/").pop() ?? file}</span>
                <small>{file}</small>
              </button>
            ))}
          </div>
        ) : null}
      </section>
      <section className="delivery-artifacts" aria-label="Delivery artifacts">
        {model.artifacts.map((artifact) => (
          <article key={artifact.id} className="delivery-artifact-row" data-artifact-id={artifact.id} data-artifact-kind={artifact.kind} data-status={artifact.status} data-artifact-opens-panel={artifactPanelTab(artifact.kind)}>
            <button type="button" className="delivery-artifact-open" data-artifact-open-panel onClick={() => onOpenArtifact(artifact)}>
              <span>{artifactKindLabel(artifact.kind)}</span>
              <Badge variant="outline">{artifact.status}</Badge>
            </button>
            <ArtifactGateActions artifact={artifact} model={model} endpoints={endpoints} onAction={onAction} onRequestPlanRevision={onRequestPlanRevision} />
          </article>
        ))}
      </section>
      <TaskControls model={model} endpoints={endpoints} onAction={onAction} />
    </article>
  );
}

function generatedDeliverySummaryItems(model: TaskPageViewModel, userPrompt: string): string[] {
  const items: string[] = [];
  const prompt = userPrompt.trim();
  if (prompt) {
    items.push(`完成请求：${prompt}`);
  }

  const files = model.sidePanel.filesChanged.filter(Boolean);
  if (files.length > 0) {
    const diffStats = parseDiffStats(model.sidePanel.unifiedDiff);
    const fileList = files.length <= 2 ? files.join("、") : `${files.slice(0, 2).join("、")} 等`;
    const statText = diffStats.additions > 0 || diffStats.deletions > 0 ? `（+${diffStats.additions} -${diffStats.deletions}）` : "";
    items.push(`更新 ${files.length} 个文件：${fileList}${statText}。`);
  }

  if (model.pr.status === "created" && model.pr.url) {
    items.push("PR 已创建，可在页面右上角查看。");
  }

  return items;
}

function deliveryTestingLines(lines: string[]): string[] {
  const items: string[] = [];
  for (const line of lines) {
    const text = deliveryTestingText(line);
    if (text && !items.includes(text)) {
      items.push(text);
    }
  }
  return items.length > 0 ? items : lines.slice(-3).map((line) => line.trim()).filter(Boolean);
}

function deliveryTestingText(line: string): string | null {
  const normalized = line.replace(/\s+/g, " ").trim();
  if (!/verify|verification|test|build|passed|failed/i.test(normalized)) {
    return null;
  }
  const command = normalized.match(/(?:^|\s)(?:rtk\s+)?(pnpm|npm|uv)\s+(?:run\s+)?(?:test|build|pytest|ruff|mypy|pyright|basedpyright)(?:\s+[-\w./:@]+)*/i)?.[0]?.trim();
  if (command) {
    return command.replace(/^rtk\s+/, "");
  }
  if (/verification_completed/i.test(normalized)) {
    return "verification_completed";
  }
  return normalized.length > 160 ? `${normalized.slice(0, 157)}...` : normalized;
}

function deliverySummaryText(text: string): string | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || isInternalReportDiagnostic(normalized) || /^Stage:/i.test(normalized)) {
    return null;
  }
  return normalized.length > 220 ? `${normalized.slice(0, 217)}...` : normalized;
}

function isInternalReportDiagnostic(text: string): boolean {
  return /DSL fallback:|stage_transitioned|runtime_event|permission_requested|permission_resolved|question_requested|question_answered/i.test(text);
}

function StageRail({ stage }: { stage: TaskPageViewModel["task"]["stage"] }) {
  const stages = ["clarifying", "planning", "executing", "verified", "pr_ready"] as const;
  const currentIndex = Math.max(0, stages.findIndex((candidate) => candidate === stage));

  return (
    <nav className="stage-rail" aria-label="Task progress" data-stage-rail data-current-stage={stage}>
      {stages.map((candidate, index) => (
        <span
          key={candidate}
          className="stage-rail-step"
          data-stage={candidate}
          data-active={candidate === stage ? "true" : "false"}
          data-complete={index < currentIndex ? "true" : "false"}
          title={stageLabel(candidate)}
        />
      ))}
    </nav>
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

function ArtifactGateCards({
  model,
  endpoints,
  onAction,
  onOpenArtifact,
  onRequestPlanRevision
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onOpenArtifact: (artifact: TaskPageViewModel["artifacts"][number]) => void;
  onRequestPlanRevision: () => void;
}) {
  if (model.artifacts.length === 0) {
    return null;
  }

  return (
    <section className="artifact-gates" aria-label="Artifact gates">
      {model.artifacts.map((artifact) => (
        <article
          key={artifact.id}
          className="artifact-gate-card"
          data-artifact-gate-card
          data-artifact-id={artifact.id}
          data-artifact-kind={artifact.kind}
          data-status={artifact.status}
          data-artifact-opens-panel={artifactPanelTab(artifact.kind)}
        >
          <button type="button" className="artifact-gate-open" data-artifact-open-panel onClick={() => onOpenArtifact(artifact)}>
            <h2>{artifactKindLabel(artifact.kind)}</h2>
            <Badge variant="outline">{artifact.status}</Badge>
          </button>
          <ArtifactGateActions artifact={artifact} model={model} endpoints={endpoints} onAction={onAction} onRequestPlanRevision={onRequestPlanRevision} />
        </article>
      ))}
    </section>
  );
}

function ArtifactGateActions({
  artifact,
  model,
  endpoints,
  onAction,
  onRequestPlanRevision
}: {
  artifact: TaskPageViewModel["artifacts"][number];
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onRequestPlanRevision: () => void;
}) {
  if (artifact.kind === "delivery_plan") {
    return (
      <div className="artifact-gate-actions" data-artifact-actions="delivery_plan">
        {model.controls.canAcceptPlan ? (
          <Button type="button" size="sm" data-action="accept-plan" data-api-endpoint={endpoints.acceptPlan} onClick={() => void onAction?.("accept-plan", endpoints.acceptPlan)}>
            Accept
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="outline" data-action="revise-plan" onClick={onRequestPlanRevision}>
          Revise
        </Button>
      </div>
    );
  }

  if (artifact.kind === "verify_report" && model.controls.canVerify) {
    return (
      <div className="artifact-gate-actions" data-artifact-actions="verify_report">
        <Button type="button" size="sm" variant="outline" data-action="verify" data-api-endpoint={endpoints.verify} onClick={() => void onAction?.("verify", endpoints.verify)}>
          Verify
        </Button>
      </div>
    );
  }

  if (artifact.kind === "pr_artifact") {
    return (
      <div className="artifact-gate-actions" data-artifact-actions="pr_artifact">
        {model.pr.url ? (
          <a href={model.pr.url} target="_blank" rel="noreferrer" data-action="view-pr">
            查看 PR
          </a>
        ) : model.controls.canCreatePr ? (
          <Button type="button" size="sm" data-action="create-pr" data-api-endpoint={endpoints.createPr} onClick={() => void onAction?.("create-pr", endpoints.createPr)}>
            创建 PR
          </Button>
        ) : null}
      </div>
    );
  }

  return null;
}

function artifactKindLabel(kind: TaskPageViewModel["artifacts"][number]["kind"]): string {
  switch (kind) {
    case "requirement":
      return "Requirement";
    case "dsl":
      return "Requirement DSL";
    case "skill_match":
      return "Skill Match";
    case "context_manifest":
      return "Context Manifest";
    case "delivery_plan":
      return "Delivery Plan";
    case "opencode_execution":
      return "OpenCode Execution";
    case "change_artifact":
      return "Change Artifact";
    case "verify_report":
      return "Verify Report";
    case "pr_artifact":
      return "PR Artifact";
    default:
      return kind;
  }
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
  const diffStats = model.sidePanel.unifiedDiff ? parseDiffStats(model.sidePanel.unifiedDiff) : null;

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
          {diffStats ? (
            <span>
              <span className="diff-additions">+{diffStats.additions}</span> <span className="diff-deletions">-{diffStats.deletions}</span>
            </span>
          ) : null}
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
          创建 PR
        </Button>
      ) : null}
      </div>
    </header>
  );
}

function TranscriptMessages({
  model,
  endpoints,
  onAction
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
}) {
  const visibleTranscript = model.transcript.filter((entry) => !isInternalReportDiagnostic(entry.text) && !/^Stage:/i.test(entry.text.trim()));

  return (
    <section className="transcript-messages" aria-label="Transcript messages">
      {visibleTranscript.map((entry) => (
        <article key={entry.id} className="transcript-message" data-role={entry.role}>
          <Badge variant={entry.role === "user" ? "default" : "secondary"}>{entry.role}</Badge>
          <p>{entry.text}</p>
          {entry.tool ? (
            <ToolEventCard tool={entry.tool} />
          ) : null}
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
        <PermissionRequestCard
          key={permission.id}
          permission={permission}
          endpoint={endpoints.permissions}
          onResolve={(body) => onAction?.(`permission-${body.reply}`, endpoints.permissions, body)}
        />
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

function taskVoiceAriaLabel(status: VoiceStatus): string {
  switch (status) {
    case "checking_support":
      return "正在检查语音识别支持";
    case "requesting_permission":
      return "正在请求麦克风权限";
    case "listening":
      return "停止网页内语音输入";
    case "stopping":
      return "正在停止网页内语音输入";
    case "unsupported":
      return "当前浏览器不支持网页内语音识别";
    case "error":
      return "网页内语音输入失败";
    case "idle":
    default:
      return "开始网页内语音输入";
  }
}

function taskVoiceShowsWaveform(status: VoiceStatus): boolean {
  return status === "listening" || status === "stopping" || status === "requesting_permission";
}

function taskVoiceIsActive(status: VoiceStatus): boolean {
  return status === "checking_support" || status === "requesting_permission" || status === "listening" || status === "stopping";
}

function TaskComposer({
  model,
  endpoints,
  onAction,
  onMessage,
  prefill
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onMessage?: TaskPageProps["onMessage"];
  prefill?: TaskComposerPrefill | null;
}) {
  const activeQuestion =
    model.blockingInteraction?.kind === "question" ? model.blockingInteraction.question : model.transcript.find((entry) => entry.question)?.question;
  const activePermission = model.blockingInteraction?.kind === "permission" ? model.blockingInteraction.permission : model.permissions[0];

  if (activeQuestion) {
    const endpoint = activeQuestion.answerMode === "clarification" ? endpoints.clarifications : endpoints.questions;
    return (
      <section className="task-input task-input-blocked" data-vela-api="task-input" data-task-input-blocked="question">
        <QuestionRequestCard
          question={activeQuestion}
          endpoint={endpoint}
          onAnswer={(body: QuestionAnswerBody) => onAction?.("answer-question", endpoint, body)}
          onReject={() => onAction?.("reject-question", `${endpoints.questions}/${activeQuestion.questionId}/reject`)}
        />
      </section>
    );
  }

  if (activePermission) {
    return (
      <section className="task-input task-input-blocked" data-vela-api="task-input" data-task-input-blocked="permission">
        <PermissionRequestCard
          permission={activePermission}
          endpoint={endpoints.permissions}
          onResolve={(body: PermissionReplyBody) => onAction?.(`permission-${body.reply}`, endpoints.permissions, body)}
        />
      </section>
    );
  }

  return <TaskMessageComposer model={model} endpoints={endpoints} onAction={onAction} onMessage={onMessage} prefill={prefill} />;
}

function TaskMessageComposer({
  model,
  endpoints,
  onAction,
  onMessage,
  prefill
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onMessage?: TaskPageProps["onMessage"];
  prefill?: TaskComposerPrefill | null;
}) {
  const [draftText, setDraftText] = useState("");
  const [pendingSteeringText, setPendingSteeringText] = useState<string | null>(null);
  const [selection, setSelection] = useState<ComposerSelection>({ start: 0, end: 0 });
  const [messageFocused, setMessageFocused] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRef = useRef<ComposerSelection>({ start: 0, end: 0 });
  const appliedPrefillIdRef = useRef<string | null>(null);
  const prefillFocusFrameRef = useRef<number | null>(null);

  const updateSelection = useCallback((nextSelection: ComposerSelection) => {
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
  }, []);

  useEffect(() => {
    if (!prefill || appliedPrefillIdRef.current === prefill.id) {
      return;
    }

    appliedPrefillIdRef.current = prefill.id;
    setDraftText(prefill.text);
    const cursor = prefill.text.length;
    updateSelection({ start: cursor, end: cursor });
    if (prefillFocusFrameRef.current !== null) {
      cancelAnimationFrame(prefillFocusFrameRef.current);
    }
    prefillFocusFrameRef.current = requestAnimationFrame(() => {
      prefillFocusFrameRef.current = null;
      messageRef.current?.focus();
      messageRef.current?.setSelectionRange(cursor, cursor);
    });

    return () => {
      if (prefillFocusFrameRef.current !== null) {
        cancelAnimationFrame(prefillFocusFrameRef.current);
        prefillFocusFrameRef.current = null;
      }
    };
  }, [prefill, updateSelection]);

  const readMessageSelection = useCallback(() => {
    const input = messageRef.current;
    if (!input) {
      return selectionRef.current;
    }

    return {
      start: input.selectionStart ?? selectionRef.current.start,
      end: input.selectionEnd ?? selectionRef.current.end
    };
  }, []);

  const captureMessageSelection = useCallback(() => {
    const nextSelection = readMessageSelection();
    updateSelection(nextSelection);
    return nextSelection;
  }, [readMessageSelection, updateSelection]);

  const { voiceState, startVoice, stopVoice, cancelVoice } = useBrowserVoiceInput({
    textareaRef: messageRef,
    draftText,
    setDraftText,
    getSelection: captureMessageSelection,
    onUnsupportedMessage: (message) => {
      setVoiceNotice(message);
      messageRef.current?.focus();
    }
  });
  const voiceText = voiceDisplayText(voiceState.insertion) ?? draftText;
  const voiceMessage = voiceState.message ?? voiceNotice;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draftText.trim();
    if (!message) {
      return;
    }

    try {
      await onMessage?.(message, model.task.stage);
    } catch {
      return;
    }
    setPendingSteeringText(model.controls.canStop ? message : null);
    if (taskVoiceIsActive(voiceState.status)) {
      cancelVoice();
    }
    setDraftText("");
    updateSelection({ start: 0, end: 0 });
  }

  function updateDraftFromManualInput(event: ChangeEvent<HTMLTextAreaElement>) {
    const rawSelection = {
      start: event.currentTarget.selectionStart ?? event.currentTarget.value.length,
      end: event.currentTarget.selectionEnd ?? event.currentTarget.value.length
    };
    const manualDraft = removeInterimFromManualDraft(event.currentTarget.value, rawSelection, voiceState.insertion);
    if (voiceState.insertion) {
      cancelVoice();
    }
    setDraftText(manualDraft.value);
    updateSelection(manualDraft.selection);
  }

  async function toggleVoiceInput() {
    captureMessageSelection();
    if (voiceState.status === "listening" || voiceState.status === "stopping") {
      stopVoice();
      return;
    }
    if (voiceState.status === "checking_support" || voiceState.status === "requesting_permission") {
      cancelVoice();
      return;
    }

    setVoiceNotice(null);
    await startVoice();
  }

  function handleTaskKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && (voiceState.status === "listening" || voiceState.status === "requesting_permission" || voiceState.status === "stopping")) {
      event.preventDefault();
      event.stopPropagation();
      cancelVoice();
      return;
    }
    captureMessageSelection();
    if (shouldSubmitComposerKey(event)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  async function stopTask() {
    await onAction?.("stop", endpoints.stop);
    const nextDraft = stopComposerDraftState(pendingSteeringText);
    if (nextDraft.draftText && nextDraft.selection) {
      setDraftText(nextDraft.draftText);
      setPendingSteeringText(nextDraft.pendingSteeringText);
      setVoiceNotice(nextDraft.notice);
      updateSelection(nextDraft.selection);
      requestAnimationFrame(() => {
        const input = messageRef.current;
        input?.focus();
        input?.setSelectionRange(nextDraft.selection?.start ?? 0, nextDraft.selection?.end ?? 0);
      });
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
      data-message-focused={messageFocused ? "true" : "false"}
      onSubmit={(event) => void submit(event)}
    >
      <Textarea
        ref={messageRef}
        name="message"
        aria-label="请求更改或提出问题"
        placeholder={inputPlaceholder(model.task.stage)}
        rows={2}
        value={voiceText}
        onChange={updateDraftFromManualInput}
        onSelect={captureMessageSelection}
        onKeyUp={captureMessageSelection}
        onClick={captureMessageSelection}
        onFocus={() => {
          setMessageFocused(true);
          captureMessageSelection();
        }}
        onBlur={() => setMessageFocused(false)}
        onKeyDown={handleTaskKeyDown}
      />
      {model.controls.canStop ? (
        <Button
          type="button"
          variant="outline"
          data-action="stop"
          data-api-endpoint={endpoints.stop}
          data-recovers-steering={pendingSteeringText ? "true" : "false"}
          onClick={() => void stopTask()}
        >
          <Square aria-hidden="true" size={14} />
          Stop
        </Button>
      ) : null}
      <div className="task-input-voice-actions">
        <button
          type="button"
          aria-label={taskVoiceAriaLabel(voiceState.status)}
          className="composer-icon-button"
          data-voice-active={voiceState.status === "listening" || voiceState.status === "stopping" ? "true" : "false"}
          onClick={() => void toggleVoiceInput()}
        >
          <Mic aria-hidden="true" size={18} />
        </button>
        <InlineWaveform levels={voiceState.levels} active={taskVoiceShowsWaveform(voiceState.status)} label="任务语音输入波形" />
        <Button type="submit">
          <MessageSquare aria-hidden="true" size={16} />
          Send
        </Button>
      </div>
      {voiceMessage ? <p className="voice-status-message" aria-live="polite">{voiceMessage}</p> : null}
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

function ReviewPanel({
  model,
  endpoints,
  activeTab,
  splitLayout,
  selectedArtifactId,
  onTabChange,
  onClose
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  activeTab: ReviewPanelTab;
  splitLayout: boolean;
  selectedArtifactId: string | null;
  onTabChange: (activeTab: ReviewPanelTab) => void;
  onClose: () => void;
}) {
  const visibleLogLines = model.sidePanel.logLines.filter((line) => !isInternalReportDiagnostic(line));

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
        <button
          type="button"
          data-panel-tab="verify"
          aria-current={activeTab === "verify" ? "page" : undefined}
          onClick={() => onTabChange("verify")}
        >
          Verify
        </button>
        <button
          type="button"
          data-panel-tab="artifact"
          aria-current={activeTab === "artifact" ? "page" : undefined}
          onClick={() => onTabChange("artifact")}
        >
          Artifact
        </button>
        <button type="button" className="review-close" aria-label="Close review panel" onClick={onClose}>
          <X aria-hidden="true" size={18} />
        </button>
      </div>
      <DiffTab model={model} active={activeTab === "diff"} />
      <LogsTab lines={visibleLogLines} active={activeTab === "logs"} />
      <VerifyTab lines={visibleLogLines} active={activeTab === "verify"} />
      <ArtifactTab model={model} selectedArtifactId={selectedArtifactId} active={activeTab === "artifact"} />
    </aside>
  );
}

function DiffTab({ model, active }: { model: TaskPageViewModel; active: boolean }) {
  return (
    <section data-panel-content="diff" hidden={!active}>
      <DiffViewer unifiedDiff={model.sidePanel.unifiedDiff} files={model.sidePanel.filesChanged} />
    </section>
  );
}

function LogsTab({ lines, active }: { lines: string[]; active: boolean }) {
  return (
    <section data-panel-content="logs" hidden={!active}>
      {lines.map((line, index) => (
        <div key={`${index}:${line}`} data-log-line>
          {line}
        </div>
      ))}
    </section>
  );
}

function VerifyTab({ lines, active }: { lines: string[]; active: boolean }) {
  const verifyLines = lines.filter((line) => /verify|verification|test|build|passed|failed/i.test(line));
  const visibleLines = verifyLines.length > 0 ? verifyLines : lines;

  return (
    <section data-panel-content="verify" hidden={!active}>
      {visibleLines.map((line, index) => (
        <div key={`${index}:${line}`} data-verify-line>
          {line}
        </div>
      ))}
    </section>
  );
}

function ArtifactTab({
  model,
  selectedArtifactId,
  active
}: {
  model: TaskPageViewModel;
  selectedArtifactId: string | null;
  active: boolean;
}) {
  const artifact = model.artifacts.find((candidate) => candidate.id === selectedArtifactId) ?? model.artifacts[0];

  return (
    <section data-panel-content="artifact" hidden={!active}>
      {artifact ? (
        <dl data-artifact-detail data-artifact-id={artifact.id}>
          <dt>Kind</dt>
          <dd>{artifactKindLabel(artifact.kind)}</dd>
          <dt>Status</dt>
          <dd>{artifact.status}</dd>
          {artifact.version ? (
            <>
              <dt>Version</dt>
              <dd>{artifact.version}</dd>
            </>
          ) : null}
          <dt>Record</dt>
          <dd>{artifact.id}</dd>
        </dl>
      ) : (
        <p data-artifact-empty>No artifact selected</p>
      )}
    </section>
  );
}
