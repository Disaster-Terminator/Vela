import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { createVelaApiClient, isTaskNotFoundError, VelaApiError, type RuntimeStatusResponse, type TaskListItemDto } from "./apiClient.js";
import { forgetPendingCreatedTask, mergePendingCreatedTasks, rememberPendingCreatedTask, type HomePendingTaskStorage } from "./homePendingTasks.js";
import { rememberTaskView, taskViewFromSearchParams, type TaskViewStorage } from "./homeViewPreference.js";
import { HomePage, TaskPage } from "./runConsole.js";
import { filterTasksByKeyword, taskSearchFromSearchParams } from "./taskSearch.js";
import {
  applyTaskEventToSnapshot,
  taskPageViewModelFromSnapshot,
  velaApiEndpointsForTask,
  type TaskPageViewModel,
  type TaskSnapshotDto,
  type TaskStreamEventDto
} from "./index.js";
import "./styles.css";

const api = createVelaApiClient();
type RuntimeStatusView = RuntimeStatusResponse | { mode: "checking" | "unreachable"; missing?: string[] };
const homeRetryDelayMs = 1000;

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/tasks/:taskId" element={<TaskRoute />} />
        <Route path="/tasks/:taskId/run" element={<TaskRunRoute />} />
      </Routes>
    </BrowserRouter>
  );
}

function HomeRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tasks, setTasks] = useState<TaskListItemDto[]>([]);
  const [taskTotal, setTaskTotal] = useState(0);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatusView>({ mode: "checking" });
  const taskView: "active" | "archived" = taskViewFromSearchParams(searchParams, browserTaskViewStorage());
  const taskSearch = taskSearchFromSearchParams(searchParams);
  const taskViewRef = useRef(taskView);
  const taskSearchRef = useRef(taskSearch);
  const tasksRef = useRef(tasks);
  taskViewRef.current = taskView;
  taskSearchRef.current = taskSearch;
  tasksRef.current = tasks;

  const setTaskView = useCallback(
    (view: "active" | "archived") => {
      rememberTaskView(view, browserTaskViewStorage());
      setTasksLoaded(false);
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (view === "archived") {
          next.set("view", "archived");
        } else {
          next.delete("view");
        }
        return next;
      });
    },
    [setSearchParams]
  );

  const setTaskSearch = useCallback(
    (search: string) => {
      setTasksLoaded(false);
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        const normalized = search.trim();
        if (normalized) {
          next.set("search", normalized);
        } else {
          next.delete("search");
        }
        return next;
      });
    },
    [setSearchParams]
  );

  const loadTasks = useCallback(async (view: "active" | "archived", search: string, cancelled: () => boolean): Promise<boolean> => {
    try {
      const response = await api.listTasks(view, search);
      if (!cancelled() && taskViewRef.current === view && taskSearchRef.current === search) {
        const merged = view === "active" && !search ? mergePendingCreatedTasks(response.tasks, response.total, browserPendingTaskStorage()) : response;
        setTasks(merged.tasks);
        setTaskTotal(merged.total);
        setTasksLoaded(true);
      }
      return true;
    } catch {
      if (!cancelled() && taskViewRef.current === view && taskSearchRef.current === search) {
        if (search) {
          const filtered = filterTasksByKeyword(tasksRef.current, search);
          setTasks(filtered);
          setTaskTotal(filtered.length);
          setTasksLoaded(true);
          return true;
        }
        setTasksLoaded(false);
      }
      return false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const loadWithRetry = async () => {
      const loaded = await loadTasks(taskView, taskSearch, () => cancelled);
      if (!loaded && !cancelled) {
        retryTimer = setTimeout(() => void loadWithRetry(), homeRetryDelayMs);
      }
    };
    void loadWithRetry();
    return () => {
      cancelled = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, [loadTasks, taskSearch, taskView]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const loadRuntimeStatus = async () => {
      try {
        const status = await api.getRuntimeStatus();
        if (!cancelled) {
          setRuntimeStatus(status);
        }
      } catch {
        if (!cancelled) {
          setRuntimeStatus({ mode: "unreachable" });
          retryTimer = setTimeout(() => void loadRuntimeStatus(), homeRetryDelayMs);
        }
      }
    };
    void loadRuntimeStatus();
    return () => {
      cancelled = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, []);

  return (
    <HomePage
      tasks={tasks}
      taskTotal={taskTotal}
      tasksLoaded={tasksLoaded}
      taskView={taskView}
      taskSearch={taskSearch}
      runtimeStatus={runtimeStatus}
      onTaskViewChange={setTaskView}
      onTaskSearchChange={setTaskSearch}
      onCreateTask={async (requirement) => {
        await assertRuntimeReadyForTaskCreation();
        const response = await api.createTask(requirement);
        rememberPendingCreatedTask(response.task, browserPendingTaskStorage());
        if (taskViewRef.current === "active") {
          const alreadyVisible = tasks.some((task) => task.id === response.task.id);
          setTasks((current) => {
            if (current.some((task) => task.id === response.task.id)) {
              return current;
            }
            return [response.task, ...current];
          });
          if (!alreadyVisible) {
            setTaskTotal((current) => current + 1);
          }
          setTasksLoaded(true);
        }
        navigate(taskRunPath(response.task.id));
      }}
      onArchiveTask={async (taskId) => {
        await api.archiveTask(taskId);
        forgetPendingCreatedTask(taskId, browserPendingTaskStorage());
        setTasks((current) => current.filter((task) => task.id !== taskId));
        await loadTasks(taskView, taskSearchRef.current, () => false);
      }}
      onUnarchiveTask={async (taskId) => {
        await api.unarchiveTask(taskId);
        setTasks((current) => current.filter((task) => task.id !== taskId));
        await loadTasks(taskView, taskSearchRef.current, () => false);
      }}
      onDeleteArchivedTask={async (taskId) => {
        await api.deleteTask(taskId);
        setTasks((current) => current.filter((task) => task.id !== taskId));
        await loadTasks(taskView, taskSearchRef.current, () => false);
      }}
      onDeleteArchivedTasks={async () => {
        await api.deleteArchivedTasks();
        setTasks([]);
        setTaskTotal(0);
        setTasksLoaded(true);
        await loadTasks(taskView, taskSearchRef.current, () => false);
      }}
    />
  );
}

function taskRunPath(taskId: string): string {
  return `/tasks/${encodeURIComponent(taskId)}/run`;
}

function withVelaHomeUrl(href: string): string {
  const isAbsolute = /^https?:\/\//i.test(href);
  const url = new URL(href, window.location.href);
  if (!url.searchParams.has("vela_home_url")) {
    url.searchParams.set("vela_home_url", window.location.origin);
  }
  return isAbsolute ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}

function TaskRunRoute() {
  const navigate = useNavigate();
  const params = useParams();
  const taskId = params.taskId ? decodeURIComponent(params.taskId) : "";
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!taskId) {
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const openWhenReady = async () => {
      try {
        const target = await api.getTaskShellTarget(taskId);
        if (cancelled) {
          return;
        }
        if (!target.sessionBound && isPendingTaskShellTarget(target.href, taskId)) {
          retryTimer = setTimeout(() => void openWhenReady(), 700);
          return;
        }
        window.location.assign(withVelaHomeUrl(target.href));
      } catch (cause) {
        if (!cancelled) {
          if (isRetryableTaskShellTargetError(cause)) {
            retryTimer = setTimeout(() => void openWhenReady(), 700);
            return;
          }
          setError(cause);
        }
      }
    };

    void openWhenReady();

    return () => {
      cancelled = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, [taskId]);

  if (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return (
      <main className="route-state" data-route-state="task-shell-unavailable">
        <h1>无法打开 OpenCode 运行界面</h1>
        <p>{errorMessage}</p>
        <button type="button" onClick={() => navigate(`/tasks/${encodeURIComponent(taskId)}`, { replace: true })}>
          打开旧版任务摘要
        </button>
      </main>
    );
  }

  return (
    <main className="route-state route-state-loading" data-route-state="task-shell-loading" aria-label="正在打开任务运行界面">
      <div className="route-loading-spinner" data-loading-spinner aria-hidden="true" />
    </main>
  );
}

function isPendingTaskShellTarget(href: string, taskId: string): boolean {
  const url = new URL(href, window.location.href);
  return url.origin === window.location.origin && url.pathname === `/tasks/${encodeURIComponent(taskId)}`;
}

function isRetryableTaskShellTargetError(error: unknown): boolean {
  if (!(error instanceof VelaApiError) || error.status !== 409) {
    return false;
  }
  try {
    const body = JSON.parse(error.body) as { code?: unknown };
    return body.code === "TASK_RUNTIME_NOT_BOUND" || body.code === "TASK_SESSION_NOT_BOUND";
  } catch {
    return error.body.includes("TASK_RUNTIME_NOT_BOUND") || error.body.includes("TASK_SESSION_NOT_BOUND");
  }
}

function browserTaskViewStorage(): TaskViewStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function browserPendingTaskStorage(): HomePendingTaskStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function TaskRoute() {
  const navigate = useNavigate();
  const params = useParams();
  const taskId = params.taskId ? decodeURIComponent(params.taskId) : "";
  const [snapshot, setSnapshot] = useState<TaskSnapshotDto | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const runtimeRecoveryAttempted = useRef<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    if (!taskId) {
      return;
    }
    try {
      setError(null);
      setSnapshot(await api.getSnapshot(taskId));
    } catch (cause) {
      setError(cause);
    }
  }, [taskId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const model = useMemo<TaskPageViewModel | null>(() => (snapshot ? taskPageViewModelFromSnapshot(snapshot) : null), [snapshot]);

  useEffect(() => {
    if (!model || model.task.id !== taskId || !shouldOpenTaskInShell(model)) {
      return;
    }
    navigate(taskRunPath(model.task.id), { replace: true });
  }, [model, navigate, taskId]);

  const recreateRuntimeTask = useCallback(
    async (requirement: string) => {
      setActionError(null);
      await assertRuntimeReadyForTaskCreation();
      const response = await api.createTask(requirement);
      navigate(`/tasks/${encodeURIComponent(response.task.id)}`, { replace: true });
    },
    [navigate]
  );

  useEffect(() => {
    if (!taskId || !model?.runtimeNotice || model.task.id !== taskId) {
      return;
    }
    if (runtimeRecoveryAttempted.current.has(taskId)) {
      return;
    }

    const requirement = requirementForRuntimeRecovery(model);
    if (!requirement) {
      return;
    }

    runtimeRecoveryAttempted.current.add(taskId);
    void recreateRuntimeTask(requirement).catch((cause) => {
      runtimeRecoveryAttempted.current.delete(taskId);
      setActionError(formatTaskActionError(cause));
    });
  }, [model, recreateRuntimeTask, taskId]);

  useEffect(() => {
    if (!model || !shouldPoll(model.task.stage)) {
      return undefined;
    }
    const interval = setInterval(() => {
      void refresh();
    }, 2000);
    return () => clearInterval(interval);
  }, [model, refresh]);

  useEffect(() => {
    if (!taskId || !snapshot) {
      return undefined;
    }

    const source = new EventSource(`${velaApiEndpointsForTask(taskId).stream}?live=1`);
    const applyStreamEvent = (event: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(event.data) as TaskStreamEventDto;
        setSnapshot((current) => (current ? applyTaskEventToSnapshot(current, payload) : current));
      } catch {
        void refresh();
      }
    };
    const refreshFromStream = () => {
      void refresh();
    };

    source.addEventListener("runtime_event", applyStreamEvent);
    source.addEventListener("new_transcript_entry", applyStreamEvent);
    source.addEventListener("artifact_recorded", applyStreamEvent);
    source.addEventListener("permission_requested", applyStreamEvent);
    source.addEventListener("permission_resolved", applyStreamEvent);
    source.addEventListener("question_requested", applyStreamEvent);
    source.addEventListener("question_answered", applyStreamEvent);
    source.addEventListener("question_rejected", applyStreamEvent);
    source.addEventListener("task_stage_changed", applyStreamEvent);
    source.addEventListener("verification_completed", refreshFromStream);
    source.addEventListener("pr_created", refreshFromStream);
    source.addEventListener("error", refreshFromStream);

    return () => {
      source.close();
    };
  }, [refresh, snapshot?.task.id, taskId]);

  if (error && isTaskNotFoundError(error)) {
    return (
      <main className="route-state" data-route-state="task-not-found">
        <h1>任务不存在</h1>
        <p>这条任务不在当前 Vela 数据库中，可能已归档、被删除，或来自另一个工作区。</p>
        <button type="button" onClick={() => navigate("/")}>
          返回任务列表
        </button>
      </main>
    );
  }

  if (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return (
      <main className="route-state">
        <h1>无法加载任务</h1>
        <p>{errorMessage}</p>
        <button type="button" onClick={() => void refresh()}>
          重试
        </button>
      </main>
    );
  }

  if (!model) {
    return (
      <main className="route-state">
        <h1>Loading task...</h1>
      </main>
    );
  }

  if (shouldOpenTaskInShell(model)) {
    return (
      <main className="route-state" data-route-state="task-shell-redirecting">
        <h1>正在打开 OpenCode 运行界面...</h1>
      </main>
    );
  }

  return (
    <TaskPage
      model={model}
      onAction={async (_action, endpoint, body) => {
        try {
          setActionError(null);
          await api.postAction(endpoint, body);
          await refresh();
        } catch (cause) {
          setActionError(formatTaskActionError(cause));
        }
      }}
      onMessage={async (message, stage) => {
        try {
          setActionError(null);
          if (stage === "waiting_question") {
            await api.submitClarification(taskId, message);
          } else {
            await api.sendMessage(taskId, message);
          }
          await refresh();
        } catch (cause) {
          setActionError(formatTaskActionError(cause));
        }
      }}
      onRecreateTask={async (requirement) => {
        try {
          await recreateRuntimeTask(requirement);
        } catch (cause) {
          setActionError(formatTaskActionError(cause));
        }
      }}
      actionError={actionError}
    />
  );
}

function requirementForRuntimeRecovery(model: TaskPageViewModel): string {
  return model.transcript.find((entry) => entry.role === "user")?.text.trim() || model.task.title.trim();
}

async function assertRuntimeReadyForTaskCreation(): Promise<void> {
  const status = await api.getRuntimeStatus();
  if (status.mode !== "full_runtime") {
    throw new Error(runtimeUnavailableMessage(status));
  }
}

function runtimeUnavailableMessage(status: RuntimeStatusResponse): string {
  if (status.mode === "misconfigured") {
    const missing = status.missing?.length ? ` 缺少 ${status.missing.join(", ")}。` : "";
    return `当前连接的 Vela API 不是完整 runtime 模式，不能创建可执行任务。${missing}`;
  }
  if (status.mode === "unreachable") {
    const reason = status.runtimeUnavailableReason ? ` ${status.runtimeUnavailableReason}` : "";
    return `OpenCode Server 暂不可用，不能创建可执行任务。${reason}`;
  }
  return "当前连接的 Vela API 不是 runtime 模式，不能创建可执行任务。";
}

function formatTaskActionError(error: unknown): string {
  if (error instanceof VelaApiError) {
    try {
      const body = JSON.parse(error.body) as { error?: unknown; message?: unknown };
      const message = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : error.body;
      return `操作失败：${message}`;
    } catch {
      return `操作失败：${error.body}`;
    }
  }
  return error instanceof Error ? `操作失败：${error.message}` : `操作失败：${String(error)}`;
}

function shouldPoll(stage: TaskPageViewModel["task"]["stage"]): boolean {
  return !["waiting_user", "diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"].includes(stage);
}

function shouldOpenTaskInShell(model: TaskPageViewModel): boolean {
  if (model.runtimeNotice) {
    return false;
  }
  return !["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"].includes(model.task.stage);
}

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) {
  throw new Error("Missing #app root");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
