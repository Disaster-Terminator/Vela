import type { TaskListItemDto } from "./apiClient.js";

export type HomePendingTaskStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export const homePendingTasksStorageKey = "vela.home.pendingTasks";
const pendingTaskTtlMs = 15 * 60 * 1000;

type StoredPendingTask = {
  task: TaskListItemDto;
  savedAt: number;
};

export function rememberPendingCreatedTask(task: TaskListItemDto, storage?: HomePendingTaskStorage | null, now = Date.now()): void {
  if (!storage || task.archivedAt) {
    return;
  }
  const existing = readPendingTasks(storage, now).filter((entry) => entry.task.id !== task.id);
  writePendingTasks([{ task: { ...task, archivedAt: null }, savedAt: now }, ...existing].slice(0, 8), storage);
}

export function forgetPendingCreatedTask(taskId: string, storage?: HomePendingTaskStorage | null, now = Date.now()): void {
  if (!storage) {
    return;
  }
  const remaining = readPendingTasks(storage, now).filter((entry) => entry.task.id !== taskId);
  writePendingTasks(remaining, storage);
}

export function mergePendingCreatedTasks(
  serverTasks: TaskListItemDto[],
  serverTotal: number,
  storage?: HomePendingTaskStorage | null,
  now = Date.now()
): { tasks: TaskListItemDto[]; total: number } {
  if (!storage) {
    return { tasks: serverTasks, total: serverTotal };
  }

  const serverIds = new Set(serverTasks.map((task) => task.id));
  const pending = readPendingTasks(storage, now);
  const stillPending = pending.filter((entry) => !serverIds.has(entry.task.id));
  writePendingTasks(stillPending, storage);

  const pendingTasks = stillPending.map((entry) => entry.task);
  return {
    tasks: [...pendingTasks, ...serverTasks],
    total: serverTotal + pendingTasks.length
  };
}

function readPendingTasks(storage: HomePendingTaskStorage, now: number): StoredPendingTask[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(homePendingTasksStorageKey) ?? "[]");
  } catch {
    storage.removeItem(homePendingTasksStorageKey);
    return [];
  }
  if (!Array.isArray(parsed)) {
    storage.removeItem(homePendingTasksStorageKey);
    return [];
  }
  return parsed.filter((entry): entry is StoredPendingTask => {
    if (!entry || typeof entry !== "object") {
      return false;
    }
    const savedAt = (entry as StoredPendingTask).savedAt;
    const task = (entry as StoredPendingTask).task;
    return (
      typeof savedAt === "number" &&
      now - savedAt <= pendingTaskTtlMs &&
      Boolean(task) &&
      typeof task.id === "string" &&
      typeof task.title === "string" &&
      !task.archivedAt
    );
  });
}

function writePendingTasks(tasks: StoredPendingTask[], storage: HomePendingTaskStorage): void {
  if (tasks.length === 0) {
    storage.removeItem(homePendingTasksStorageKey);
    return;
  }
  storage.setItem(homePendingTasksStorageKey, JSON.stringify(tasks));
}
