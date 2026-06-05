import type { TaskSnapshotDto } from "./index.js";
import { buildTaskListSearchPath } from "./taskSearch.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type CreateTaskResponse = {
  task: TaskListItemDto;
};

export type TaskListItemDto = {
  id: string;
  title: string;
  stage: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  branch?: string | null;
  environmentLabel?: string | null;
};

export type ListTasksResponse = {
  tasks: TaskListItemDto[];
  total: number;
};

export type TaskActionResponse = Record<string, unknown>;

export type DeleteArchivedTasksResponse = {
  deleted: number;
};

export type RuntimeStatusResponse = {
  mode: "chat_only" | "misconfigured" | "unreachable" | "full_runtime";
  requireRuntime?: boolean;
  sandboxRepoConfigured?: boolean;
  opencodeServerConfigured?: boolean;
  opencodeServerReachable?: boolean;
  runtimeAdapterConfigured?: boolean;
  runtimeUnavailableReason?: string;
  missing?: string[];
};

export type TaskShellTargetResponse = {
  schemaVersion: "vela.task_shell_target.v1";
  taskId: string;
  mode: "vela_shell" | "opencode_app";
  href: string;
  runtimeStatus: string;
  sessionBound: boolean;
};

export type VelaApiClient = {
  getRuntimeStatus(): Promise<RuntimeStatusResponse>;
  listTasks(view?: "active" | "archived", search?: string): Promise<ListTasksResponse>;
  createTask(requirement: string): Promise<CreateTaskResponse>;
  getTaskShellTarget(taskId: string): Promise<TaskShellTargetResponse>;
  getSnapshot(taskId: string): Promise<TaskSnapshotDto>;
  archiveTask(taskId: string): Promise<TaskActionResponse>;
  unarchiveTask(taskId: string): Promise<TaskActionResponse>;
  deleteTask(taskId: string): Promise<void>;
  deleteArchivedTasks(): Promise<DeleteArchivedTasksResponse>;
  postAction(endpoint: string, body?: Record<string, unknown>): Promise<TaskActionResponse>;
  sendMessage(taskId: string, message: string): Promise<TaskActionResponse>;
  submitClarification(taskId: string, message: string): Promise<TaskActionResponse>;
};

export class VelaApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string
  ) {
    super(`Vela API request failed ${status}: ${body}`);
    this.name = "VelaApiError";
  }
}

export function isTaskNotFoundError(error: unknown): boolean {
  if (!(error instanceof VelaApiError) || error.status !== 404) {
    return false;
  }

  try {
    const body = JSON.parse(error.body) as { code?: unknown; error?: unknown };
    return body.code === "TASK_NOT_FOUND" || body.error === "task not found";
  } catch {
    return error.body.includes("TASK_NOT_FOUND") || error.body.includes("task not found");
  }
}

export function createVelaApiClient(fetchImpl: FetchLike = fetch): VelaApiClient {
  return {
    getRuntimeStatus() {
      return requestJson(fetchImpl, "/api/runtime/status", { method: "GET" });
    },
    listTasks(view = "active", search) {
      return requestJson(fetchImpl, buildTaskListSearchPath(view, search), { method: "GET" });
    },
    createTask(requirement: string) {
      return requestJson(fetchImpl, "/api/tasks", {
        method: "POST",
        body: { requirement, requireRuntime: true }
      });
    },
    getTaskShellTarget(taskId: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/shell-target`, { method: "GET" });
    },
    getSnapshot(taskId: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/snapshot`, { method: "GET" });
    },
    archiveTask(taskId: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/archive`, { method: "POST" });
    },
    unarchiveTask(taskId: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/unarchive`, { method: "POST" });
    },
    deleteTask(taskId: string) {
      return requestVoid(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" });
    },
    deleteArchivedTasks() {
      return requestJson(fetchImpl, "/api/tasks/archived", { method: "DELETE" });
    },
    postAction(endpoint: string, body?: Record<string, unknown>) {
      return requestJson(fetchImpl, endpoint, { method: "POST", body });
    },
    sendMessage(taskId: string, message: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/messages`, {
        method: "POST",
        body: { message }
      });
    },
    submitClarification(taskId: string, message: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/clarifications`, {
        method: "POST",
        body: { answers: [{ slot: "followup", value: message }] }
      });
    }
  };
}

async function requestJson<T>(
  fetchImpl: FetchLike,
  input: string,
  options: { method: string; body?: Record<string, unknown> }
): Promise<T> {
  const response = await fetchImpl(input, {
    method: options.method,
    headers: options.body ? { "content-type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  if (!response.ok) {
    throw new VelaApiError(response.status, await response.text());
  }

  return (await response.json()) as T;
}

async function requestVoid(
  fetchImpl: FetchLike,
  input: string,
  options: { method: string; body?: Record<string, unknown> }
): Promise<void> {
  const response = await fetchImpl(input, {
    method: options.method,
    headers: options.body ? { "content-type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  if (!response.ok) {
    throw new VelaApiError(response.status, await response.text());
  }
}
