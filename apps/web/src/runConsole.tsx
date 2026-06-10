import {
  AlertCircle,
  ArrowLeft,
  ArrowUp,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileCode2,
  GitBranch,
  GitPullRequest,
  Layers3,
  LoaderCircle,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Monitor,
  RotateCcw,
  Search,
  Share2,
  Square,
  Sun,
  TestTube2,
  Trash2,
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
import { prReadyGateNotice, velaApiEndpointsForTask, type TaskPageViewModel } from "./index.js";
import { runtimeOperationsFromTimeline } from "./runtimeTimelineView.js";
import { taskStageLabel } from "./stageLabels.js";
import { browserThemeStorage, readRememberedThemeMode, rememberThemeMode, resolveThemeMode, type ThemeMode } from "./themePreference.js";

export type HomePageProps = {
  tasks?: TaskListItemDto[];
  taskTotal?: number;
  tasksLoaded?: boolean;
  taskView?: "active" | "archived";
  taskSearch?: string;
  runtimeStatus?: RuntimeStatusResponse | { mode: "checking" | "unreachable"; missing?: string[] };
  onTaskViewChange?: (view: "active" | "archived") => void;
  onTaskSearchChange?: (search: string) => void;
  onCreateTask?: (requirement: string) => void | Promise<void>;
  onArchiveTask?: (taskId: string) => void | Promise<void>;
  onUnarchiveTask?: (taskId: string) => void | Promise<void>;
  onDeleteArchivedTask?: (taskId: string) => void | Promise<void>;
  onDeleteArchivedTasks?: () => void | Promise<void>;
};

export type TaskPageProps = {
  model: TaskPageViewModel;
  actionError?: string | null;
  onAction?: (action: string, endpoint: string, body?: Record<string, unknown>) => void | Promise<void>;
  onMessage?: (message: string, stage: TaskPageViewModel["task"]["stage"]) => void | Promise<void>;
  onRecreateTask?: (requirement: string) => void | Promise<void>;
};

type ReviewPanelTab = "diff" | "logs";
type ReviewPanelState = {
  open: boolean;
  activeTab: ReviewPanelTab;
  manualStage?: TaskPageViewModel["task"]["stage"];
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

export { resolveThemeMode } from "./themePreference.js";

export function themeToggleMeta(mode: ThemeMode): {
  ariaLabel: string;
  title: string;
  nextMode: ThemeMode;
  icon: "sun" | "moon";
} {
  if (mode === "dark") {
    return {
      ariaLabel: "切换到浅色模式",
      title: "浅色模式",
      nextMode: "light",
      icon: "sun"
    };
  }

  return {
    ariaLabel: "切换到深色模式",
    title: "深色模式",
    nextMode: "dark",
    icon: "moon"
  };
}

function applyThemeMode(mode: ThemeMode) {
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;
}

function useThemeMode(): { theme: ThemeMode; toggleTheme: () => void } {
  const [theme, setTheme] = useState<ThemeMode>("dark");

  useEffect(() => {
    const initialTheme = readRememberedThemeMode(browserThemeStorage());
    setTheme(initialTheme);
    applyThemeMode(initialTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((currentTheme) => {
      const nextTheme = themeToggleMeta(currentTheme).nextMode;
      rememberThemeMode(nextTheme, browserThemeStorage());
      applyThemeMode(nextTheme);
      return nextTheme;
    });
  }, []);

  return { theme, toggleTheme };
}

function ThemeToggleButton({
  theme,
  onToggle,
  className
}: {
  theme: ThemeMode;
  onToggle: () => void;
  className?: string;
}) {
  const toggle = themeToggleMeta(theme);

  return (
    <button
      type="button"
      className={cn("tone-toggle", className)}
      data-theme-toggle="true"
      aria-label={toggle.ariaLabel}
      title={toggle.title}
      onClick={onToggle}
    >
      {toggle.icon === "sun" ? <Sun aria-hidden="true" size={15} /> : <Moon aria-hidden="true" size={15} />}
    </button>
  );
}

export function shouldSubmitComposerKey(event: ComposerKeyLike): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing;
}

export function homeComposerSubmitState(isSubmitting: boolean): { ariaLabel: string; label: string; icon: "arrow" | "loading"; disabled: boolean } {
  return isSubmitting
    ? { ariaLabel: "正在创建任务", label: "发送中", icon: "loading", disabled: true }
    : { ariaLabel: "开始任务", label: "发送", icon: "arrow", disabled: false };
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

function productReviewPanelTab(tab: TaskPageViewModel["sidePanel"]["activeTab"] | ReviewPanelTab): ReviewPanelTab {
  return tab === "diff" ? "diff" : "logs";
}

export function voiceButtonProps(status: VoiceStatus): {
  icon: ReactNode;
  ariaLabel: string;
  tooltip: string;
  disabled: boolean;
  variant: "default" | "active" | "error";
} {
  switch (status) {
    case "starting":
      return {
        icon: <LoaderCircle size={18} className="animate-spin" />,
        ariaLabel: "正在启动语音识别",
        tooltip: "正在启动...",
        disabled: false,
        variant: "default"
      };
    case "listening":
      return {
        icon: <Mic size={18} />,
        ariaLabel: "停止语音输入",
        tooltip: "点击停止",
        disabled: false,
        variant: "active"
      };
    case "transcribing":
      return {
        icon: <LoaderCircle size={18} className="animate-spin" />,
        ariaLabel: "正在处理语音结果",
        tooltip: "处理中...",
        disabled: true,
        variant: "default"
      };
    case "denied":
      return {
        icon: <MicOff size={18} />,
        ariaLabel: "麦克风权限被拒绝",
        tooltip: "请授权麦克风权限",
        disabled: false,
        variant: "error"
      };
    case "unsupported":
      return {
        icon: <MicOff size={18} />,
        ariaLabel: "浏览器不支持语音识别",
        tooltip: "浏览器不支持，点击关闭",
        disabled: false,
        variant: "error"
      };
    case "error":
      return {
        icon: <AlertCircle size={18} />,
        ariaLabel: "语音识别错误",
        tooltip: "语音识别出错，点击重试",
        disabled: false,
        variant: "error"
      };
    case "idle":
    default:
      return {
        icon: <Mic size={18} />,
        ariaLabel: "开始语音输入",
        tooltip: "语音输入",
        disabled: false,
        variant: "default"
      };
  }
}

function voicePreventsCollapse(status: VoiceStatus): boolean {
  return voiceIsActive(status);
}

function voiceShowsWaveform(status: VoiceStatus): boolean {
  return status === "starting" || status === "listening" || status === "transcribing";
}

function voiceCanCancel(status: VoiceStatus): boolean {
  return status === "starting" || status === "listening";
}

function voiceCanStop(status: VoiceStatus): boolean {
  return status === "listening";
}

function voiceIsActive(status: VoiceStatus): boolean {
  return status === "starting" || status === "listening" || status === "transcribing";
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
export const homeExampleTasks = [
  "Article 模型加 coverImage 字段，新建/编辑文章表单支持输入 URL，列表卡片和详情页展示封面图",
  "Article 增加 status 枚举（draft/published），编辑器新增“保存草稿”，列表默认过滤 draft，个人主页增加 Drafts Tab",
  "利用 updatedAt 在文章详情页展示“最后编辑于 X 小时前”，同时后端保证 update 会刷新该字段"
];

function taskListHref(task: TaskListItemDto, taskView: "active" | "archived"): string {
  const taskPath = `/tasks/${encodeURIComponent(task.id)}`;
  if (taskView === "archived" || task.archivedAt) {
    return taskPath;
  }
  return `${taskPath}/run`;
}

export function HomePage({
  tasks = [],
  taskTotal,
  tasksLoaded = true,
  taskView = "active",
  taskSearch = "",
  runtimeStatus,
  onTaskViewChange,
  onTaskSearchChange,
  onCreateTask,
  onArchiveTask,
  onUnarchiveTask,
  onDeleteArchivedTask,
  onDeleteArchivedTasks
}: HomePageProps) {
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [taskSearchExpanded, setTaskSearchExpanded] = useState(Boolean(taskSearch.trim()));
  const [draftText, setDraftText] = useState("");
  const [selection, setSelection] = useState<ComposerSelection>({ start: 0, end: 0 });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [archivePendingIds, setArchivePendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkDeletePending, setBulkDeletePending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const requirementRef = useRef<HTMLTextAreaElement | null>(null);
  const taskSearchRef = useRef<HTMLInputElement | null>(null);
  const taskSearchWrapRef = useRef<HTMLDivElement | null>(null);
  const selectionRef = useRef<ComposerSelection>({ start: 0, end: 0 });
  const archivePendingRef = useRef<Set<string>>(new Set());
  const formRef = useRef<HTMLFormElement | null>(null);
  const clickInsideComposer = useRef(false);
  const draftTextRef = useRef(draftText);
  const voiceStatusRef = useRef<VoiceStatus>("idle");
  const cancelVoiceRef = useRef<(() => void) | null>(null);
  const submitState = homeComposerSubmitState(isSubmitting);
  const runtimeBlocked = Boolean(runtimeStatus && runtimeStatus.mode !== "full_runtime" && runtimeStatus.mode !== "checking");
  const visibleTaskTotal = taskTotal ?? tasks.length;
  const visibleTasks = tasks.filter((task) => (taskView === "archived" ? task.archivedAt != null : task.archivedAt == null));
  const { theme, toggleTheme } = useThemeMode();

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
  const voiceWaveformActive = voiceShowsWaveform(voiceState.status);
  const voiceProps = voiceButtonProps(voiceState.status);

  draftTextRef.current = draftText;
  voiceStatusRef.current = voiceState.status;
  cancelVoiceRef.current = cancelVoice;

  useEffect(() => {
    if (taskSearch.trim()) {
      setTaskSearchExpanded(true);
    }
  }, [taskSearch]);

  useEffect(() => {
    function handleClickOutsideSearch(event: MouseEvent) {
      if (!taskSearchExpanded || !(event.target instanceof Node)) {
        return;
      }
      const search = taskSearchWrapRef.current;
      if (!search || search.contains(event.target)) {
        return;
      }
      setTaskSearchExpanded(false);
    }

    document.addEventListener("mousedown", handleClickOutsideSearch);
    return () => document.removeEventListener("mousedown", handleClickOutsideSearch);
  }, [taskSearchExpanded]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const form = formRef.current;
      if (!form || !(e.target instanceof Node)) return;
      clickInsideComposer.current = form.contains(e.target);
      if (clickInsideComposer.current) return;
      if (!draftTextRef.current.trim() && !voicePreventsCollapse(voiceStatusRef.current)) {
        if (voiceStatusRef.current !== "idle") {
          cancelVoiceRef.current?.();
        }
        setVoiceNotice(null);
        setComposerExpanded(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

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

  const HOME_COMPOSER_MAX_HEIGHT = 200;

  function resizeRequirementInput() {
    const input = requirementRef.current;
    if (!input) {
      return;
    }
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, HOME_COMPOSER_MAX_HEIGHT)}px`;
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
    if (event.key === "Escape" && voiceCanCancel(voiceState.status)) {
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
    if (voiceCanStop(voiceState.status)) {
      stopVoice();
      return;
    }
    if (voiceState.status === "starting") {
      cancelVoice();
      return;
    }
    if (voiceState.status === "unsupported" || voiceState.status === "denied") {
      cancelVoice();
      setVoiceNotice(null);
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

  async function deleteArchivedTask(taskId: string) {
    if (archivePendingRef.current.has(taskId)) {
      return;
    }
    if (!window.confirm("删除这个归档任务？")) {
      return;
    }
    archivePendingRef.current.add(taskId);
    setArchivePendingIds(new Set(archivePendingRef.current));
    try {
      await onDeleteArchivedTask?.(taskId);
    } finally {
      archivePendingRef.current.delete(taskId);
      setArchivePendingIds(new Set(archivePendingRef.current));
    }
  }

  async function deleteArchivedTasks() {
    if (bulkDeletePending || visibleTaskTotal <= 0) {
      return;
    }
    if (!window.confirm(`删除所有 ${visibleTaskTotal} 个归档任务？`)) {
      return;
    }
    setBulkDeletePending(true);
    try {
      await onDeleteArchivedTasks?.();
    } finally {
      setBulkDeletePending(false);
    }
  }

  function openTaskSearch() {
    setTaskSearchExpanded(true);
    requestAnimationFrame(() => taskSearchRef.current?.focus());
  }

  function handleTaskSearchEscape() {
    setTaskSearchExpanded(false);
  }

  function collapseIfLeavingComposer(event: FocusEvent<HTMLFormElement>) {
    if (event.relatedTarget instanceof Node) {
      if (event.currentTarget.contains(event.relatedTarget)) return;
    } else {
      if (clickInsideComposer.current) {
        clickInsideComposer.current = false;
        return;
      }
    }
    if (!draftText.trim() && !voicePreventsCollapse(voiceState.status)) {
      if (voiceState.status !== "idle") {
        cancelVoice();
      }
      setVoiceNotice(null);
      setComposerExpanded(false);
    }
  }

  useEffect(() => {
    resizeRequirementInput();
  }, [voiceText]);

  return (
    <main className="home-console">
      <header className="home-topnav">
        <span className="home-brand" aria-label="Vela 首页">
          <span className="home-brand-mark">V</span>
          <span>Vela</span>
        </span>
        <nav aria-label="主导航">
          <a aria-current="page" href="/">任务</a>
          <a href="/api/workbench-target">工作台</a>
          <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
        </nav>
      </header>

      <section className="home-console-inner">
        <div className="home-composer-sticky">
          <h1>接下来我们需要编写什么代码？</h1>
          <form
            ref={formRef}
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
            <button type="button" aria-label="添加上下文" className="composer-icon-button composer-leading-action">
              +
            </button>
            <Textarea
              ref={requirementRef}
              name="requirement"
              aria-label="描述任务"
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
                aria-label={voiceProps.ariaLabel}
                title={voiceProps.tooltip}
                className="composer-icon-button"
                data-voice-active={voiceProps.variant === "active" ? "true" : "false"}
                data-voice-variant={voiceProps.variant}
                disabled={voiceProps.disabled}
                onClick={() => void toggleVoiceInput()}
              >
                {voiceProps.icon}
              </button>
              <InlineWaveform levels={voiceState.levels} active={voiceWaveformActive} label="语音输入波形" />
              <Button
                type="submit"
                size="icon"
                aria-label={runtimeBlocked ? "运行时不可用" : submitState.ariaLabel}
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
              <span className="sr-only">保存草稿</span>
            </div>
            {voiceMessage ? <p className="home-submit-error voice-status-message" aria-live="polite">{voiceMessage}</p> : null}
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
            {taskView === "archived" && visibleTaskTotal > 0 ? (
              <button type="button" className="recent-task-danger-action" disabled={bulkDeletePending} onClick={() => void deleteArchivedTasks()}>
                <Trash2 aria-hidden="true" size={16} />
                清空归档
              </button>
            ) : null}
            <div
              ref={taskSearchWrapRef}
              className="recent-task-search"
              data-task-search="true"
              data-search-expanded={taskSearchExpanded ? "true" : "false"}
            >
              <input
                ref={taskSearchRef}
                type="search"
                value={taskSearch}
                placeholder="按标题、分支或环境搜索"
                aria-label="搜索任务"
                onChange={(event) => onTaskSearchChange?.(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    handleTaskSearchEscape();
                  }
                }}
              />
              <button type="button" className="recent-task-search-trigger" aria-label="搜索任务" onClick={openTaskSearch}>
                <Search aria-hidden="true" size={18} />
              </button>
            </div>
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
                  <a href={taskListHref(task, taskView)} className="recent-task-link">
                    <span>
                      <strong>{task.title}</strong>
                      <small>
                        {formatTaskDate(task.updatedAt)} · {task.environmentLabel ?? "Conduit sandbox"} · {task.id.slice(0, 8)}
                      </small>
                    </span>
                    <span className="recent-task-diff">
                      <Badge variant="secondary">{taskStageLabel(task.stage)}</Badge>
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
                  {taskView === "archived" ? (
                    <button
                      type="button"
                      className="recent-task-archive"
                      data-action="delete-task"
                      aria-label="删除归档任务"
                      disabled={archivePendingIds.has(task.id)}
                      onClick={() => void deleteArchivedTask(task.id)}
                    >
                      <Trash2 aria-hidden="true" size={21} />
                    </button>
                  ) : null}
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

function transcriptRoleLabel(role: TaskPageViewModel["transcript"][number]["role"]): string {
  if (role === "user") {
    return "用户";
  }
  if (role === "assistant") {
    return "助手";
  }
  return "系统";
}

export function TaskPage({ model, actionError, onAction, onMessage, onRecreateTask }: TaskPageProps) {
  const endpoints = velaApiEndpointsForTask(model.task.id);
  const terminalStage = completedStages.has(model.task.stage);
  const defaultSidePanelOpen = terminalStage;
  const defaultPanelTab: ReviewPanelTab =
    model.task.stage === "failed" || model.task.stage === "cancelled"
      ? "logs"
      : diffDefaultStages.has(model.task.stage)
        ? "diff"
        : productReviewPanelTab(model.sidePanel.activeTab);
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

  const [composerPrefill, setComposerPrefill] = useState<TaskComposerPrefill | null>(null);

  function requestPlanRevision() {
    setComposerPrefill({
      id: `revise-plan-${Date.now()}`,
      text: "请根据以下反馈修改计划："
    });
  }

  const splitLayout = panel.open;
  const transcriptPane = (
    <TaskTranscript
      model={model}
      endpoints={endpoints}
      splitLayout={splitLayout}
      onAction={onAction}
      onOpenReviewPanel={openReviewPanel}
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
    />
  ) : null;

  return (
    <TaskShell model={model} terminalStage={terminalStage} splitLayout={splitLayout}>
      <TaskTopbar model={model} endpoints={endpoints} onAction={onAction} actionError={actionError ?? null} />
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
  onRequestPlanRevision: () => void;
  composerPrefill: TaskComposerPrefill | null;
  actionError?: string | null;
  onMessage?: TaskPageProps["onMessage"];
  onRecreateTask?: TaskPageProps["onRecreateTask"];
}) {
  const terminalStage = completedStages.has(model.task.stage);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const scrollRegion = transcriptScrollRef.current;
    if (!scrollRegion) {
      return;
    }
    scrollRegion.scrollTop = scrollRegion.scrollHeight;
  }, [model.task.id, model.task.stage, model.transcript.length, model.permissions.length, model.plan?.steps.length]);

  return (
    <section className="task-transcript" aria-label="任务记录" data-task-transcript data-scroll-region={splitLayout ? "left" : "page"}>
      <div ref={transcriptScrollRef} className="task-transcript-scroll" data-task-transcript-scroll="true">
        {terminalStage ? (
          <CompletedDeliveryReport
            model={model}
            endpoints={endpoints}
            onAction={onAction}
            onOpenDiff={() => onOpenReviewPanel("diff")}
            onOpenLogs={() => onOpenReviewPanel("logs")}
            onRequestPlanRevision={onRequestPlanRevision}
          />
        ) : (
          <RunningDeliveryThread model={model} endpoints={endpoints} onAction={onAction} onRequestPlanRevision={onRequestPlanRevision} />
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
        {isSubmitting ? <LoaderCircle aria-hidden="true" size={16} /> : <RotateCcw aria-hidden="true" size={16} />}
        重新创建 runtime 任务
      </Button>
    </div>
  );
}

function CompletedDeliveryReport({
  model,
  endpoints,
  onAction,
  onOpenDiff,
  onOpenLogs,
  onRequestPlanRevision
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onOpenDiff: () => void;
  onOpenLogs: () => void;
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

  return (
    <article className="delivery-report" data-delivery-report>
      <div className="delivery-requirement-bubble" data-delivery-requirement>
        {userPrompt}
      </div>
      <button type="button" className="delivery-elapsed-link" data-delivery-elapsed-link="true" data-action="open-logs" onClick={onOpenLogs}>
        <Clock3 aria-hidden="true" size={16} />
        <span>已工作 {formatElapsedTime(model.task.createdAt, model.task.updatedAt)}</span>
        <ChevronRight aria-hidden="true" size={18} />
      </button>
      <section className="delivery-section" data-delivery-section="summary">
        <h2>总结</h2>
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
        <h2>验证</h2>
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
    </article>
  );
}

function RunningDeliveryThread({
  model,
  endpoints,
  onAction,
  onRequestPlanRevision
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onRequestPlanRevision: () => void;
}) {
  const showPlanCard = Boolean(model.plan && model.controls.canAcceptPlan);
  return (
    <section className="running-delivery-thread" data-runtime-live-log="true" aria-label="运行记录">
      <TranscriptMessages model={model} endpoints={endpoints} onAction={onAction} />
      <RepairNotice model={model} />
      <EvidenceSummary model={model} />
      {showPlanCard ? (
        <DeliveryPlanCard plan={model.plan} model={model} endpoints={endpoints} onAction={onAction} onRequestPlanRevision={onRequestPlanRevision} />
      ) : null}
      <InlinePlanControls model={model} endpoints={endpoints} onAction={onAction} onRequestPlanRevision={onRequestPlanRevision} suppressPlanActions={showPlanCard} />
    </section>
  );
}

function RepairNotice({ model }: { model: TaskPageViewModel }) {
  if (model.task.stage !== "needs_repair" || !model.repair?.message) {
    return null;
  }
  return (
    <div className="task-repair-notice" role="status" data-task-repair-reason={model.repair.reason}>
      {model.repair.message}
    </div>
  );
}

function EvidenceSummary({ model }: { model: TaskPageViewModel }) {
  const evidence = model.evidence;
  if (!evidence) {
    return null;
  }
  const contextFiles = evidence.contextFiles.filter((file) => file.path);
  const plannedFiles = evidence.plannedFiles.filter(Boolean);
  const changedFiles = evidence.changedFiles.filter(Boolean);
  if (contextFiles.length === 0 && plannedFiles.length === 0 && changedFiles.length === 0) {
    return null;
  }

  return (
    <section className="evidence-summary" data-evidence-summary="true" aria-label="任务文件证据">
      {contextFiles.length > 0 ? (
        <div data-evidence-context>
          <strong>我检查了</strong>
          {contextFiles.map((file) => (
            <span key={`context-${file.path}`} className="evidence-file">
              <code data-evidence-file={file.path}>{file.path}</code>
              {file.reason ? <small>{file.reason}</small> : null}
            </span>
          ))}
        </div>
      ) : null}
      {plannedFiles.length > 0 ? (
        <div data-evidence-plan>
          <strong>计划涉及</strong>
          {plannedFiles.map((file) => (
            <code key={`planned-${file}`}>{file}</code>
          ))}
        </div>
      ) : null}
      {changedFiles.length > 0 ? (
        <div data-evidence-changes>
          <strong>已修改</strong>
          {changedFiles.map((file) => (
            <code key={`changed-${file}`}>{file}</code>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function DeliveryPlanCard({
  plan,
  model,
  endpoints,
  onAction,
  onRequestPlanRevision
}: {
  plan?: TaskPageViewModel["plan"];
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onRequestPlanRevision: () => void;
}) {
  if (!plan) {
    return null;
  }

  return (
    <section className="delivery-plan-card" data-delivery-plan-card="true" aria-label="执行计划">
      <div className="delivery-plan-header">
        <strong>计划已准备好</strong>
        <span>{plan.files.length} 个文件</span>
      </div>
      <p>{plan.goal}</p>
      <ol>
        {plan.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="delivery-plan-meta" data-delivery-plan-files>
        {plan.files.map((file) => (
          <code key={file}>{file}</code>
        ))}
      </div>
      <div className="delivery-plan-meta" data-delivery-plan-verify>
        {plan.verifyCommands.map((command) => (
          <code key={command}>{command}</code>
        ))}
      </div>
      {plan.risks.length > 0 ? (
        <ul className="delivery-plan-risks" data-delivery-plan-risks>
          {plan.risks.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ul>
      ) : null}
      {model.controls.canAcceptPlan ? (
        <div className="inline-task-actions-row">
          <Button type="button" data-action="accept-plan" data-api-endpoint={endpoints.acceptPlan} onClick={() => void onAction?.("accept-plan", endpoints.acceptPlan)}>
            继续
          </Button>
          <Button type="button" variant="outline" data-action="revise-plan" onClick={onRequestPlanRevision}>
            调整计划
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function InlinePlanControls({
  model,
  endpoints,
  onAction,
  onRequestPlanRevision,
  suppressPlanActions = false
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  onRequestPlanRevision: () => void;
  suppressPlanActions?: boolean;
}) {
  const canShowPlanActions = model.controls.canAcceptPlan && !suppressPlanActions;
  if (!canShowPlanActions && !model.controls.canVerify && !model.controls.canRetry) {
    return null;
  }

  return (
    <section className="inline-task-actions" aria-label="下一步任务操作">
      {canShowPlanActions ? (
        <>
          <div>
            <strong>计划已准备好</strong>
            <p>确认后我会继续执行；如果方向不对，可以先调整计划。</p>
          </div>
          <div className="inline-task-actions-row">
            <Button type="button" data-action="accept-plan" data-api-endpoint={endpoints.acceptPlan} onClick={() => void onAction?.("accept-plan", endpoints.acceptPlan)}>
              继续
            </Button>
            <Button type="button" variant="outline" data-action="revise-plan" onClick={onRequestPlanRevision}>
              调整计划
            </Button>
          </div>
        </>
      ) : null}
      {model.controls.canVerify ? (
        <Button type="button" variant="outline" data-action="verify" data-api-endpoint={endpoints.verify} onClick={() => void onAction?.("verify", endpoints.verify)}>
          <TestTube2 aria-hidden="true" size={16} />
          验证
        </Button>
      ) : null}
      {model.controls.canRetry ? (
        <Button type="button" variant="outline" data-action="retry" data-api-endpoint={endpoints.retry} onClick={() => void onAction?.("retry", endpoints.retry)}>
          <RotateCcw aria-hidden="true" size={16} />
          重试
        </Button>
      ) : null}
    </section>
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
  return items;
}

function deliveryTestingText(line: string): string | null {
  const normalized = line.replace(/\s+/g, " ").trim();
  if (!/verify|verification|test|build|passed|failed/i.test(normalized)) {
    return null;
  }
  if (isRuntimeOperationalChatter(normalized) || /\bmessage\.part\.updated\b|\bruntime\.tool\./i.test(normalized)) {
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

function formatElapsedTime(start?: string, end?: string): string {
  const elapsed = taskElapsedMs(start, end);
  if (elapsed <= 0) {
    return "刚刚";
  }

  const totalSeconds = Math.max(1, Math.round(elapsed / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds} 秒`;
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return seconds > 0 ? `${totalMinutes} 分 ${seconds} 秒` : `${totalMinutes} 分`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
}

function taskElapsedMs(start?: string, end?: string): number {
  const startedAt = parseTaskTime(start);
  const endedAt = parseTaskTime(end);
  if (startedAt === null || endedAt === null) {
    return 0;
  }
  return Math.max(0, endedAt - startedAt);
}

function parseTaskTime(value?: string): number | null {
  if (!value) {
    return null;
  }
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function deliverySummaryText(text: string): string | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || isInternalReportDiagnostic(normalized) || isRuntimeOperationalChatter(normalized) || /^Stage:/i.test(normalized)) {
    return null;
  }
  return normalized.length > 220 ? `${normalized.slice(0, 217)}...` : normalized;
}

function isRuntimeOperationalChatter(text: string): boolean {
  return (
    /\bYou are executing a Vela PM-to-PR task\b/i.test(text) ||
    /\bExecution contract:\b/i.test(text) ||
    /\bContext manifest:\b/i.test(text) ||
    /\bDelivery plan:\b/i.test(text) ||
    /\bDSL:\b/i.test(text) ||
    /\b(Running|Installing|Missing|Fixing|To fix)\b/i.test(text) ||
    /\b(bash|shell)\s+(pending|rtk|npm|pnpm|uv|git)\b/i.test(text)
  );
}

function isInternalReportDiagnostic(text: string): boolean {
  return /DSL fallback:|stage_transitioned|runtime_event|permission_requested|permission_resolved|question_requested|question_answered/i.test(text);
}

function TaskTopbar({
  model,
  endpoints,
  onAction,
  actionError
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  onAction?: TaskPageProps["onAction"];
  actionError?: string | null;
}) {
  const diffStats = model.sidePanel.unifiedDiff ? parseDiffStats(model.sidePanel.unifiedDiff) : null;
  const [creatingPr, setCreatingPr] = useState(false);
  const { theme, toggleTheme } = useThemeMode();

  useEffect(() => {
    if (model.pr.url || model.task.stage === "pr_created") {
      setCreatingPr(false);
    }
  }, [model.pr.url, model.task.stage]);

  async function createPr() {
    if (!onAction || creatingPr) {
      return;
    }
    setCreatingPr(true);
    try {
      await onAction("create-pr", endpoints.createPr);
    } finally {
      setCreatingPr(false);
    }
  }

  return (
    <header className="task-topbar">
      <a href="/" aria-label="返回" className="topbar-back">
        <ArrowLeft aria-hidden="true" size={18} />
      </a>
      <div className="topbar-title">
        <h1>{model.task.title}</h1>
        <div className="topbar-meta">
          <TaskStatusBadge status={model.task.stage} />
          <span>5月22日</span>
          <span>Disaster-Terminator/conduit-realworld-example-app</span>
          <span>main</span>
          {model.sidePanel.filesChanged.length > 0 ? <span>{model.sidePanel.filesChanged.length} 个文件变更</span> : null}
          {diffStats ? (
            <span>
              <span className="diff-additions">+{diffStats.additions}</span> <span className="diff-deletions">-{diffStats.deletions}</span>
            </span>
          ) : null}
        </div>
      </div>
      <div className="topbar-actions">
        {actionError ? (
          <span className="topbar-action-error" role="alert">
            {actionError}
          </span>
        ) : null}
        <ThemeToggleButton theme={theme} onToggle={toggleTheme} className="topbar-theme-toggle" />
        <Button type="button" variant="ghost" size="sm">
          <Archive aria-hidden="true" size={16} />
          归档
        </Button>
        <Button type="button" variant="ghost" size="sm">
          <Share2 aria-hidden="true" size={16} />
          分享
        </Button>
      {model.pr.url ? (
        <PRStatusBadge prUrl={model.pr.url} variant="button" />
      ) : model.controls.canCreatePr ? (
        <Button
          type="button"
          data-action="create-pr"
          data-api-endpoint={endpoints.createPr}
          aria-busy={creatingPr ? "true" : undefined}
          disabled={creatingPr}
          onClick={() => void createPr()}
        >
          {creatingPr ? <LoaderCircle aria-hidden="true" size={16} /> : <GitPullRequest aria-hidden="true" size={16} />}
          {creatingPr ? "创建中" : "创建 PR"}
        </Button>
      ) : model.prReadyGate && !model.prReadyGate.ready ? (
        <span className="topbar-pr-ready-gate" data-pr-ready-gate>
          {prReadyGateNotice(model.prReadyGate)}
        </span>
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
  const visibleTranscript = model.transcript.filter(
    (entry) => !isInternalReportDiagnostic(entry.text) && !isRuntimeOperationalChatter(entry.text) && !/^Stage:/i.test(entry.text.trim())
  );

  return (
    <section className="transcript-messages" aria-label="消息记录">
      {visibleTranscript.map((entry) => (
        <article key={entry.id} className="transcript-message" data-role={entry.role}>
          <Badge variant={entry.role === "user" ? "default" : "secondary"}>{transcriptRoleLabel(entry.role)}</Badge>
          {entry.tool ? null : <p>{entry.text}</p>}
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
    <section className="permission-list" aria-label="权限请求">
      {model.permissions.map((permission) => (
        <PermissionRequestCard
          key={permission.id}
          permission={permission}
          endpoint={`${endpoints.permissions}/${encodeURIComponent(permission.id)}/respond`}
          onResolve={(body) => onAction?.(`permission-${body.reply}`, `${endpoints.permissions}/${encodeURIComponent(permission.id)}/respond`, body)}
        />
      ))}
    </section>
  );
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
    const endpoint =
      activeQuestion.answerMode === "clarification" ? endpoints.clarifications : `${endpoints.questions}/${encodeURIComponent(activeQuestion.questionId)}/respond`;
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
    const endpoint = `${endpoints.permissions}/${encodeURIComponent(activePermission.id)}/respond`;
    return (
      <section className="task-input task-input-blocked" data-vela-api="task-input" data-task-input-blocked="permission">
        <PermissionRequestCard
          permission={activePermission}
          endpoint={endpoint}
          onResolve={(body: PermissionReplyBody) => onAction?.(`permission-${body.reply}`, endpoint, body)}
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
  const voiceProps = voiceButtonProps(voiceState.status);
  const hasDraftMessage = draftText.trim().length > 0;
  const primaryAction = hasDraftMessage || !model.controls.canStop ? "send" : "stop";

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
    if (voiceIsActive(voiceState.status)) {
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
    if (voiceCanStop(voiceState.status)) {
      stopVoice();
      return;
    }
    if (voiceState.status === "starting") {
      cancelVoice();
      return;
    }
    if (voiceState.status === "unsupported" || voiceState.status === "denied") {
      cancelVoice();
      setVoiceNotice(null);
      return;
    }

    setVoiceNotice(null);
    await startVoice();
  }

  function handleTaskKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && voiceCanCancel(voiceState.status)) {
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
      <div className="task-input-voice-actions">
        <button
          type="button"
          aria-label={voiceProps.ariaLabel}
          title={voiceProps.tooltip}
          className="composer-icon-button"
          data-voice-active={voiceProps.variant === "active" ? "true" : "false"}
          data-voice-variant={voiceProps.variant}
          disabled={voiceProps.disabled}
          onClick={() => void toggleVoiceInput()}
        >
          {voiceProps.icon}
        </button>
        <InlineWaveform levels={voiceState.levels} active={voiceShowsWaveform(voiceState.status)} label="任务语音输入波形" />
        <Button
          type={primaryAction === "send" ? "submit" : "button"}
          variant={primaryAction === "send" ? "default" : "outline"}
          data-composer-primary-action="true"
          data-primary-action-empty={model.controls.canStop ? "stop" : "send"}
          data-primary-action-draft="send"
          data-action={primaryAction}
          data-api-endpoint={primaryAction === "stop" ? endpoints.stop : endpoints.messages}
          data-recovers-steering={primaryAction === "stop" && pendingSteeringText ? "true" : "false"}
          onClick={primaryAction === "stop" ? () => void stopTask() : undefined}
        >
          {primaryAction === "stop" ? <Square aria-hidden="true" size={14} /> : <MessageSquare aria-hidden="true" size={16} />}
          {primaryAction === "stop" ? "停止" : "发送"}
        </Button>
      </div>
      {voiceMessage ? <p className="voice-status-message" aria-live="polite">{voiceMessage}</p> : null}
    </form>
  );
}

function inputPlaceholder(stage: TaskPageViewModel["task"]["stage"]): string {
  if (stage === "waiting_question") {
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
  onTabChange,
  onClose
}: {
  model: TaskPageViewModel;
  endpoints: ReturnType<typeof velaApiEndpointsForTask>;
  activeTab: ReviewPanelTab;
  splitLayout: boolean;
  onTabChange: (activeTab: ReviewPanelTab) => void;
  onClose: () => void;
}) {
  const visibleTimeline = model.sidePanel.runtimeTimeline;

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
          差异
        </button>
        <button
          type="button"
          data-panel-tab="logs"
          data-api-endpoint={endpoints.logs}
          aria-current={activeTab === "logs" ? "page" : undefined}
          onClick={() => onTabChange("logs")}
        >
          日志
        </button>
        <button type="button" className="review-close" aria-label="关闭审查面板" onClick={onClose}>
          <X aria-hidden="true" size={18} />
        </button>
      </div>
      {activeTab === "diff" ? <DiffTab model={model} /> : <LogsTab timeline={visibleTimeline} />}
    </aside>
  );
}

function DiffTab({ model }: { model: TaskPageViewModel }) {
  return (
    <section data-panel-content="diff">
      <DiffViewer unifiedDiff={model.sidePanel.unifiedDiff} files={model.sidePanel.filesChanged} />
    </section>
  );
}

function LogsTab({ timeline }: { timeline: TaskPageViewModel["sidePanel"]["runtimeTimeline"] }) {
  const operations = runtimeOperationsFromTimeline(timeline);

  return (
    <section className="logs-panel" data-panel-content="logs">
      {operations.length > 0 ? (
        operations.map((operation) => (
          <section
            key={operation.id}
            className="runtime-operation"
            data-runtime-operation-kind={operation.kind}
            data-runtime-operation-wrap={operation.wrap}
          >
            <div className="runtime-operation-marker" aria-hidden="true" />
            <div className="runtime-operation-body">
              <header>
                <strong>{operation.title}</strong>
                {operation.statusLabel ? <span>{operation.statusLabel}</span> : null}
              </header>
              <small>{operation.label}</small>
              {operation.summary ? <p>{operation.summary}</p> : null}
              {operation.command ? (
                <pre className="runtime-operation-code" data-runtime-command>
                  {operation.command}
                </pre>
              ) : null}
              {operation.output ? (
                <pre className="runtime-operation-output" data-runtime-output>
                  {operation.output}
                </pre>
              ) : null}
              {operation.diffPreview ? (
                <pre className="runtime-operation-diff" data-runtime-diff-preview>
                  {operation.diffPreview}
                </pre>
              ) : null}
              {operation.targetFiles.map((file) => (
                <code key={file} data-runtime-file>
                  {file}
                </code>
              ))}
            </div>
          </section>
        ))
      ) : (
        <p className="log-empty">还没有运行日志。</p>
      )}
    </section>
  );
}
