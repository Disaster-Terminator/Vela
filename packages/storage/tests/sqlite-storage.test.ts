import { afterEach, describe, expect, it } from "vitest";
import type { ArtifactKind, RequirementDsl, Task, TaskEvent } from "@vela/core";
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
        "model_calls",
        "permission_requests",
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

    expect(store.getTask(task.id)).toEqual(task);
    expect(store.listEvents(task.id)).toEqual([event]);
  });

  it("versions artifacts and marks older artifacts of the same kind stale", () => {
    const store = openStore();
    const task = makeTask();
    store.createTask(task);

    const first = store.saveArtifact({
      taskId: task.id,
      kind: "dsl",
      payload: makeDsl("wordCount")
    });
    const second = store.saveArtifact({
      taskId: task.id,
      kind: "dsl",
      payload: makeDsl("readingTime")
    });

    expect(first.record.version).toBe(1);
    expect(second.record.version).toBe(2);
    expect(second.payload).toEqual(makeDsl("readingTime"));
    expect(store.getArtifact(second.record.id)?.payload).toEqual(makeDsl("readingTime"));
    expect(store.listArtifactRecords(task.id, "dsl")).toEqual([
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
    stage: "dsl_ready",
    createdAt: "2026-05-21T00:00:00.000Z",
    updatedAt: "2026-05-21T00:00:00.000Z"
  };
}

function makeEvent(taskId: string): TaskEvent {
  return {
    id: "event-1",
    taskId,
    type: "artifact_recorded",
    stage: "dsl_ready",
    createdAt: "2026-05-21T00:00:01.000Z",
    payload: { artifactId: "artifact-1", kind: "dsl" }
  };
}

function makeDsl(fieldName: string): RequirementDsl {
  return {
    schemaVersion: "vela.dsl.v1",
    intent: "frontend.display_derived_field",
    entity: "Article",
    layers: ["frontend"],
    surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
    fields: [{ name: fieldName, source: "derived:Article.body" }],
    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
    acceptanceCriteria: ["显示派生字段"],
    verify: { commands: ["npm run test"] }
  };
}
