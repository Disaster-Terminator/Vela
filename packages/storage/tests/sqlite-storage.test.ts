import { afterEach, describe, expect, it } from "vitest";
import type { ArtifactKind, Task, TaskEvent } from "@vela/core";
import { createSqliteStorage, type SqliteStorage } from "../src/index.js";

const stores: SqliteStorage[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
});

describe("SQLite storage", () => {
  it("creates the P0 tables during migration", () => {
    const store = openStore();

    expect(store.listTables().sort()).toEqual(
      [
        "artifacts",
        "execution_runs",
        "delivery_memories",
        "model_calls",
        "permission_requests",
        "question_requests",
        "pr_artifacts",
        "repos",
        "task_events",
        "task_runtime_bindings",
        "tasks",
        "verify_runs",
        "worktrees"
      ].sort()
    );
  });

  it("persists tasks and events with JSON payloads", () => {
    const store = openStore();
    const task = makeTask();
    const event = makeEvent(task.id);

    store.createTask(task);
    store.appendEvent(event);

    expect(store.getTask(task.id)).toEqual({ ...task, archivedAt: null });
    expect(store.listEvents(task.id)).toEqual([event]);
  });

  it("archives and restores tasks without changing their lifecycle stage", () => {
    const store = openStore();
    const task = makeTask();
    const secondTask = { ...makeTask(), id: "task-2", title: "Another task" };
    const archivedAt = "2026-05-21T00:00:02.000Z";

    store.createTask(task);
    store.createTask(secondTask);
    const archived = store.archiveTask(task.id, archivedAt);
    const archivedAgain = store.archiveTask(task.id, "2026-05-21T00:00:04.000Z");

    expect(archived.stage).toBe(task.stage);
    expect(archived.archivedAt).toBe(archivedAt);
    expect(archivedAgain.archivedAt).toBe(archivedAt);
    expect(store.getTask(task.id)?.archivedAt).toBe(archivedAt);
    expect(store.listTasks()).toEqual([{ ...secondTask, archivedAt: null }]);
    expect(store.listTasks({ view: "archived" })).toEqual([archived]);

    const restored = store.unarchiveTask(task.id, "2026-05-21T00:00:03.000Z");
    const restoredAgain = store.unarchiveTask(task.id, "2026-05-21T00:00:05.000Z");

    expect(restored.stage).toBe(task.stage);
    expect(restored.archivedAt).toBeNull();
    expect(restoredAgain.archivedAt).toBeNull();
    expect(store.listTasks().map((entry) => entry.id)).toContain(task.id);
    expect(store.listTasks({ view: "archived" })).toEqual([]);
  });

  it("orders archived tasks by archive time without letting repeated archives change order", () => {
    const store = openStore();
    const firstTask = makeTask();
    const secondTask = { ...makeTask(), id: "task-2", title: "Another task" };

    store.createTask(firstTask);
    store.createTask(secondTask);
    store.archiveTask(firstTask.id, "2026-05-21T00:00:02.000Z");
    store.archiveTask(secondTask.id, "2026-05-21T00:00:04.000Z");
    store.archiveTask(firstTask.id, "2026-05-21T00:00:06.000Z");

    expect(store.listTasks({ view: "archived" }).map((entry) => entry.id)).toEqual([secondTask.id, firstTask.id]);
  });

  it("counts active and archived tasks independently of the page limit", () => {
    const store = openStore();
    const firstTask = makeTask();
    const secondTask = { ...makeTask(), id: "task-2", title: "Another task" };
    const thirdTask = { ...makeTask(), id: "task-3", title: "Third task" };

    store.createTask(firstTask);
    store.createTask(secondTask);
    store.createTask(thirdTask);
    store.archiveTask(firstTask.id, "2026-05-21T00:00:02.000Z");

    expect(store.listTasks({ view: "active", limit: 1 })).toHaveLength(1);
    expect(store.countTasks("active")).toBe(2);
    expect(store.countTasks("archived")).toBe(1);
  });

  it("filters tasks by keyword across title and worktree branch", () => {
    const store = openStore();
    const articleTask = makeTask();
    const draftTask = { ...makeTask(), id: "task-2", title: "Support article drafts" };

    store.createTask(articleTask);
    store.createTask(draftTask);
    store.createRuntimeBinding({
      schemaVersion: "vela.runtime_binding.v1",
      id: "runtime-1",
      taskId: articleTask.id,
      worktree: {
        id: "worktree-1",
        path: ".vela/worktrees/task-1",
        branch: "feature/article-search",
        baseSha: "base"
      },
      runtime: {
        kind: "opencode",
        status: "ready",
        ownership: "attached",
        primarySessionRef: {
          provider: "opencode",
          rawId: "ses_search",
          serverUrl: "http://127.0.0.1:4096"
        }
      },
      createdAt: "2026-05-21T00:00:00.000Z",
      updatedAt: "2026-05-21T00:00:00.000Z"
    });

    expect(store.listTasks({ view: "active", search: "draft" }).map((entry) => entry.id)).toEqual([draftTask.id]);
    expect(store.listTasks({ view: "active", search: "article-search" }).map((entry) => entry.id)).toEqual([articleTask.id]);
    expect(store.countTasks({ view: "active", search: "article" })).toBe(2);
  });

  it("deletes only archived tasks and cascades task-owned rows", () => {
    const store = openStore();
    const task = makeTask();
    const event = makeEvent(task.id);
    store.createTask(task);
    store.appendEvent(event);

    expect(store.deleteArchivedTask(task.id)).toBe(false);
    expect(store.getTask(task.id)).toEqual({ ...task, archivedAt: null });
    expect(store.listEvents(task.id)).toEqual([event]);

    store.archiveTask(task.id, "2026-05-21T00:00:02.000Z");

    expect(store.deleteArchivedTask(task.id)).toBe(true);
    expect(store.getTask(task.id)).toBeUndefined();
    expect(store.listEvents(task.id)).toEqual([]);
  });

  it("versions artifacts and marks older artifacts of the same kind stale", () => {
    const store = openStore();
    const task = makeTask();
    store.createTask(task);

    const first = store.saveArtifact({
      taskId: task.id,
      kind: "plan",
      payload: makePlan("wordCount")
    });
    const second = store.saveArtifact({
      taskId: task.id,
      kind: "plan",
      payload: makePlan("readingTime")
    });

    expect(first.record.version).toBe(1);
    expect(second.record.version).toBe(2);
    expect(second.payload).toEqual(makePlan("readingTime"));
    expect(store.getArtifact(second.record.id)?.payload).toEqual(makePlan("readingTime"));
    expect(store.listArtifactRecords(task.id, "plan")).toEqual([
      { ...first.record, status: "stale" },
      second.record
    ]);
  });

  it("persists one runtime binding per task and returns the existing binding on repeated create", () => {
    const store = openStore();
    const task = makeTask();
    store.createTask(task);

    const first = store.createRuntimeBinding({
      schemaVersion: "vela.runtime_binding.v1",
      id: "runtime-1",
      taskId: task.id,
      worktree: {
        id: "worktree-1",
        path: ".vela/worktrees/task-1",
        branch: "vela/task-1",
        baseSha: "base"
      },
      runtime: {
        kind: "opencode",
        status: "ready",
        ownership: "managed",
        serverProcessRef: {
          provider: "opencode-server",
          rawId: "pid:1234",
          serverUrl: "http://127.0.0.1:4096"
        },
        primarySessionRef: {
          provider: "opencode",
          rawId: "ses_primary",
          serverUrl: "http://127.0.0.1:4096"
        }
      },
      createdAt: "2026-05-21T00:00:00.000Z",
      updatedAt: "2026-05-21T00:00:00.000Z"
    });

    const second = store.createRuntimeBinding({
      ...first,
      id: "runtime-2",
      worktree: { ...first.worktree, id: "worktree-2", path: ".vela/worktrees/other" },
      runtime: {
        ...first.runtime,
        primarySessionRef: { provider: "opencode", rawId: "ses_other", serverUrl: "http://127.0.0.1:4097" }
      }
    });

    expect(second).toEqual(first);
    expect(store.getRuntimeBinding(task.id)).toEqual(first);
  });

  it("updates runtime binding session refs without changing the worktree", () => {
    const store = openStore();
    const task = makeTask();
    store.createTask(task);
    const binding = store.createRuntimeBinding({
      schemaVersion: "vela.runtime_binding.v1",
      id: "runtime-1",
      taskId: task.id,
      worktree: {
        id: "worktree-1",
        path: ".vela/worktrees/task-1",
        branch: "vela/task-1",
        baseSha: "base"
      },
      runtime: {
        kind: "opencode",
        status: "ready",
        ownership: "attached",
        primarySessionRef: {
          provider: "opencode",
          rawId: "placeholder-session",
          serverUrl: "http://127.0.0.1:4096"
        }
      },
      createdAt: "2026-05-21T00:00:00.000Z",
      updatedAt: "2026-05-21T00:00:00.000Z"
    });

    const updated = store.updateRuntimeBinding(task.id, {
      runtime: {
        ...binding.runtime,
        status: "executing",
        primarySessionRef: {
          provider: "opencode",
          rawId: "ses_real",
          serverUrl: "http://127.0.0.1:4096"
        }
      },
      updatedAt: "2026-05-21T00:01:00.000Z"
    });

    expect(updated.worktree).toEqual(binding.worktree);
    expect(updated.runtime.primarySessionRef.rawId).toBe("ses_real");
    expect(updated.runtime.status).toBe("executing");
    expect(store.getRuntimeBinding(task.id)).toEqual(updated);
  });

  it("persists runtime records used by the product run loop", () => {
    const store = openStore();
    const task = makeTask();
    store.createTask(task);
    const binding = store.createRuntimeBinding({
      schemaVersion: "vela.runtime_binding.v1",
      id: "runtime-1",
      taskId: task.id,
      worktree: {
        id: "worktree-1",
        path: ".vela/worktrees/task-1",
        branch: "vela/task-1",
        baseSha: "base"
      },
      runtime: {
        kind: "opencode",
        status: "executing",
        ownership: "attached",
        primarySessionRef: {
          provider: "opencode",
          rawId: "ses_primary",
          serverUrl: "http://127.0.0.1:4096"
        }
      },
      createdAt: "2026-05-21T00:00:00.000Z",
      updatedAt: "2026-05-21T00:00:00.000Z"
    });

    const execution = store.createExecutionRun({
      id: "execution-1",
      taskId: task.id,
      worktreeId: binding.worktree.id,
      opencodeSessionId: "ses_primary",
      status: "running",
      startedAt: "2026-05-21T00:00:01.000Z"
    });
    const completedExecution = store.updateExecutionRun("execution-1", {
      status: "completed",
      completedAt: "2026-05-21T00:00:05.000Z",
      result: { changedFiles: 1 }
    });
    const bindingWithAttempt = store.updateRuntimeBinding(task.id, {
      runtime: { ...binding.runtime, currentExecutionRunId: execution.id },
      updatedAt: "2026-05-21T00:00:01.500Z"
    });
    const permission = store.createPermissionRequest({
      id: "permission-1",
      taskId: task.id,
      executionRunId: execution.id,
      backendPermissionId: "perm_backend",
      tool: "bash",
      inputSummary: "git push origin vela/task-1",
      riskLevel: "high",
      status: "pending",
      createdAt: "2026-05-21T00:00:02.000Z"
    });
    const resolvedPermission = store.resolvePermissionRequest("permission-1", {
      status: "resolved",
      response: "allow",
      resolvedAt: "2026-05-21T00:00:03.000Z"
    });
    const question = store.createQuestionRequest({
      id: "question-1",
      taskId: task.id,
      executionRunId: execution.id,
      backendQuestionId: "que_backend",
      payload: { questions: [{ question: "哪些页面需要改？", options: [{ label: "Article" }] }] },
      status: "pending",
      createdAt: "2026-05-21T00:00:02.500Z"
    });
    const answeredQuestion = store.resolveQuestionRequest("question-1", {
      status: "answered",
      answers: [["Article"]],
      resolvedAt: "2026-05-21T00:00:03.500Z"
    });
    const verifyRun = store.createVerifyRun({
      id: "verify-1",
      taskId: task.id,
      executionRunId: execution.id,
      status: "passed",
      commandResults: [{ command: "pnpm test", status: "passed" }],
      startedAt: "2026-05-21T00:00:04.000Z",
      completedAt: "2026-05-21T00:00:05.000Z"
    });
    const pr = store.createPrArtifactRecord({
      id: "pr-1",
      taskId: task.id,
      provider: "github",
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      branch: "vela/task-1",
      commitSha: "commit-sha",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/1",
      status: "created",
      payload: { source: "acceptance" },
      createdAt: "2026-05-21T00:00:06.000Z"
    });

    expect(store.getWorktreeForTask(task.id)).toEqual({
      id: "worktree-1",
      taskId: task.id,
      repoId: null,
      branch: "vela/task-1",
      path: ".vela/worktrees/task-1",
      baseSha: "base",
      status: "active",
      createdAt: "2026-05-21T00:00:00.000Z",
      cleanedAt: null
    });
    expect(store.listExecutionRuns(task.id)).toEqual([completedExecution]);
    expect(bindingWithAttempt.runtime.currentExecutionRunId).toBe(execution.id);
    expect(store.getRuntimeBinding(task.id)?.runtime.currentExecutionRunId).toBe(execution.id);
    expect(store.listPermissionRequests(task.id)).toEqual([resolvedPermission]);
    expect(store.listQuestionRequests(task.id)).toEqual([answeredQuestion]);
    expect(store.listVerifyRuns(task.id)).toEqual([verifyRun]);
    expect(store.listPrArtifactRecords(task.id)).toEqual([pr]);
    expect(permission.status).toBe("pending");
    expect(question.status).toBe("pending");
  });

  it("records model call telemetry with latency, usage, response, and errors", () => {
    const store = openStore();
    const task = store.createTask(makeTask());

    const created = store.createModelCall({
      id: "model-call-1",
      taskId: task.id,
      provider: "volcengine-ark",
      model: "doubao-seed-2.0-lite",
      purpose: "dsl_resolution",
      request: { messages: 2 },
      status: "started",
      createdAt: "2026-05-21T00:00:00.000Z"
    });
    const completed = store.updateModelCall("model-call-1", {
      status: "succeeded",
      response: { finishReason: "stop" },
      latencyMs: 42,
      promptTokens: 11,
      completionTokens: 7,
      totalTokens: 18,
      completedAt: "2026-05-21T00:00:00.042Z"
    });

    const failed = store.createModelCall({
      id: "model-call-2",
      taskId: task.id,
      provider: "volcengine-ark",
      model: "bad-model",
      purpose: "dsl_resolution",
      request: { messages: 2 },
      status: "failed",
      error: "Invalid model",
      createdAt: "2026-05-21T00:00:01.000Z",
      completedAt: "2026-05-21T00:00:01.020Z",
      latencyMs: 20
    });

    expect(created.status).toBe("started");
    expect(store.listModelCalls(task.id)).toEqual([completed, failed]);
  });

  it("stores compact delivery memories and retrieves similar prior runs without raw transcript slicing", () => {
    const store = openStore();
    const task = store.createTask(makeTask());
    const unrelated = store.createTask({ ...makeTask(), id: "task-2", title: "Update profile page" });

    const memory = store.createDeliveryMemory({
      id: "memory-1",
      taskId: task.id,
      requirementSummary: "文章详情页展示字数统计和预计阅读时间",
      decisions: ["前端从 Article.body 派生，不新增后端字段"],
      moduleMap: [{ path: "frontend/src/routes/Article/Article.jsx", role: "article_detail", reason: "渲染正文" }],
      issues: ["正文为空时显示 0 字"],
      verification: ["npm run test passed"],
      tags: ["Article", "wordCount", "readingTime"],
      createdAt: "2026-05-21T00:00:00.000Z"
    });
    store.createDeliveryMemory({
      id: "memory-2",
      taskId: unrelated.id,
      requirementSummary: "个人资料页新增头像上传",
      decisions: ["沿用 Profile 表单"],
      moduleMap: [{ path: "frontend/src/routes/Profile.jsx", role: "profile_form", reason: "资料表单" }],
      issues: [],
      verification: ["npm run test passed"],
      tags: ["Profile"],
      createdAt: "2026-05-22T00:00:00.000Z"
    });

    expect(store.listDeliveryMemories()).toHaveLength(2);
    expect(store.findSimilarDeliveryMemories("文章详情页增加阅读时间", 1)).toEqual([memory]);
  });
});

function openStore(): SqliteStorage {
  const store = createSqliteStorage({ databasePath: ":memory:" });
  store.migrate();
  stores.push(store);
  return store;
}

function makeTask(): Task {
  return {
    id: "task-1",
    title: "Add article reading metadata",
    stage: "plan_ready",
    createdAt: "2026-05-21T00:00:00.000Z",
    updatedAt: "2026-05-21T00:00:00.000Z",
    archivedAt: null
  };
}

function makeEvent(taskId: string): TaskEvent {
  return {
    id: "event-1",
    taskId,
    type: "artifact_recorded",
    stage: "plan_ready",
    createdAt: "2026-05-21T00:00:01.000Z",
    payload: { artifactId: "artifact-1", kind: "plan" }
  };
}

function makePlan(fieldName: string) {
  return {
    schemaVersion: "vela.plan.v1",
    taskId: "task-1",
    path: ".vela/tasks/task-1/plan.md",
    ready: true,
    goal: fieldName,
    blockers: [],
    verifyCommands: ["npm run test"]
  };
}
