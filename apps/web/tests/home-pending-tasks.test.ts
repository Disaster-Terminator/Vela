import { describe, expect, it } from "vitest";
import {
  forgetPendingCreatedTask,
  homePendingTasksStorageKey,
  mergePendingCreatedTasks,
  rememberPendingCreatedTask,
  type HomePendingTaskStorage
} from "../src/homePendingTasks.js";
import type { TaskListItemDto } from "../src/apiClient.js";

describe("home pending created tasks", () => {
  it("keeps a just-created active task visible while the API list is stale", () => {
    const storage = memoryStorage();
    const task = taskItem("task-1", "利用 updatedAt 显示最后编辑时间");

    rememberPendingCreatedTask(task, storage, 1000);
    const merged = mergePendingCreatedTasks([], 0, storage, 1500);

    expect(merged).toEqual({ tasks: [task], total: 1 });
  });

  it("drops the pending task after the API list contains it", () => {
    const storage = memoryStorage();
    const task = taskItem("task-1", "利用 updatedAt 显示最后编辑时间");

    rememberPendingCreatedTask(task, storage, 1000);
    const merged = mergePendingCreatedTasks([task], 1, storage, 1500);

    expect(merged).toEqual({ tasks: [task], total: 1 });
    expect(storage.getItem(homePendingTasksStorageKey)).toBeNull();
  });

  it("forgets pending tasks after archive actions", () => {
    const storage = memoryStorage();
    const task = taskItem("task-1", "利用 updatedAt 显示最后编辑时间");

    rememberPendingCreatedTask(task, storage, 1000);
    forgetPendingCreatedTask(task.id, storage, 1500);

    expect(mergePendingCreatedTasks([], 0, storage, 1600)).toEqual({ tasks: [], total: 0 });
  });
});

function taskItem(id: string, title: string): TaskListItemDto {
  return {
    id,
    title,
    stage: "created",
    createdAt: "2026-05-31T00:00:00.000Z",
    updatedAt: "2026-05-31T00:00:00.000Z",
    archivedAt: null
  };
}

function memoryStorage(initial: Record<string, string> = {}): HomePendingTaskStorage {
  const values = { ...initial };
  return {
    getItem(key) {
      return values[key] ?? null;
    },
    setItem(key, value) {
      values[key] = value;
    },
    removeItem(key) {
      delete values[key];
    }
  };
}
