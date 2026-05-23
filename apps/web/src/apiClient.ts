import type { TaskSnapshotDto } from "./index.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type CreateTaskResponse = {
  task: {
    id: string;
  };
};

export type TaskListItemDto = {
  id: string;
  title: string;
  stage: string;
  createdAt: string;
  updatedAt: string;
};

export type ListTasksResponse = {
  tasks: TaskListItemDto[];
};

export type TaskActionResponse = Record<string, unknown>;

export type VelaApiClient = {
  listTasks(): Promise<ListTasksResponse>;
  createTask(requirement: string): Promise<CreateTaskResponse>;
  getSnapshot(taskId: string): Promise<TaskSnapshotDto>;
  postAction(endpoint: string, body?: Record<string, unknown>): Promise<TaskActionResponse>;
  sendMessage(taskId: string, message: string): Promise<TaskActionResponse>;
  submitClarification(taskId: string, message: string): Promise<TaskActionResponse>;
};

export function createVelaApiClient(fetchImpl: FetchLike = fetch): VelaApiClient {
  return {
    listTasks() {
      return requestJson(fetchImpl, "/api/tasks", { method: "GET" });
    },
    createTask(requirement: string) {
      return requestJson(fetchImpl, "/api/tasks", {
        method: "POST",
        body: { requirement }
      });
    },
    getSnapshot(taskId: string) {
      return requestJson(fetchImpl, `/api/tasks/${encodeURIComponent(taskId)}/snapshot`, { method: "GET" });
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
    throw new Error(`Vela API request failed ${response.status}: ${await response.text()}`);
  }

  return (await response.json()) as T;
}
