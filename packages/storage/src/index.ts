import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type {
  ArtifactKind,
  ArtifactRecord,
  ArtifactStatus,
  TaskRuntimeBinding,
  Task,
  TaskEvent,
  TaskStage
} from "@vela/core";
import { TaskRuntimeBindingSchema } from "@vela/core";
import { randomUUID } from "node:crypto";
import { p0MigrationSql } from "./db/migrations.js";

export const storagePackageName = "@vela/storage";

type JsonRecord = Record<string, unknown>;

export type SqliteStorageOptions = {
  databasePath: string;
};

export type TaskListOptions = {
  limit?: number;
  view?: "active" | "archived";
};

export type SaveArtifactInput<TPayload> = {
  taskId: string;
  kind: ArtifactKind;
  payload: TPayload;
  id?: string;
  createdAt?: string;
  sourceVersions?: Record<string, number>;
  path?: string;
};

export type StoredArtifact<TPayload = unknown> = {
  record: ArtifactRecord;
  taskId: string;
  path: string;
  payload: TPayload;
  sourceVersions: Record<string, number>;
  createdAt: string;
};

export type WorktreeRecord = {
  id: string;
  taskId: string;
  repoId: string | null;
  branch: string;
  path: string;
  baseSha: string;
  status: string;
  createdAt: string;
  cleanedAt: string | null;
};

export type ExecutionRunRecord = {
  id: string;
  taskId: string;
  worktreeId: string | null;
  opencodeSessionId: string | null;
  status: string;
  startedAt: string;
  completedAt: string | null;
  result: JsonRecord | null;
};

export type CreateExecutionRunInput = Omit<ExecutionRunRecord, "completedAt" | "result"> & {
  completedAt?: string | null;
  result?: JsonRecord | null;
};

export type UpdateExecutionRunInput = {
  status?: string;
  completedAt?: string | null;
  result?: JsonRecord | null;
};

export type PermissionRequestRecord = {
  id: string;
  taskId: string;
  executionRunId: string | null;
  backendPermissionId: string | null;
  tool: string;
  inputSummary: string;
  riskLevel: string;
  status: string;
  response: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

export type CreatePermissionRequestInput = Omit<PermissionRequestRecord, "response" | "resolvedAt"> & {
  response?: string | null;
  resolvedAt?: string | null;
};

export type ResolvePermissionRequestInput = {
  status: string;
  response: string;
  resolvedAt: string;
};

export type QuestionRequestRecord = {
  id: string;
  taskId: string;
  executionRunId: string | null;
  backendQuestionId: string | null;
  payload: JsonRecord;
  status: string;
  answers: string[][] | null;
  createdAt: string;
  resolvedAt: string | null;
};

export type CreateQuestionRequestInput = Omit<QuestionRequestRecord, "answers" | "resolvedAt"> & {
  answers?: string[][] | null;
  resolvedAt?: string | null;
};

export type ResolveQuestionRequestInput = {
  status: string;
  answers: string[][];
  resolvedAt: string;
};

export type VerifyRunRecord = {
  id: string;
  taskId: string;
  executionRunId: string | null;
  status: string;
  commandResults: unknown[];
  startedAt: string;
  completedAt: string | null;
};

export type CreateVerifyRunInput = Omit<VerifyRunRecord, "completedAt"> & {
  completedAt?: string | null;
};

export type PrArtifactRecord = {
  id: string;
  taskId: string;
  provider: string;
  owner: string;
  repo: string;
  branch: string;
  commitSha: string;
  url: string;
  status: string;
  payload: JsonRecord;
  createdAt: string;
};

export type SqliteStorage = {
  db: BetterSQLite3Database;
  migrate(): void;
  close(): void;
  listTables(): string[];
  createTask(task: Task): Task;
  listTasks(options?: number | TaskListOptions): Task[];
  countTasks(view?: "active" | "archived"): number;
  getTask(id: string): Task | undefined;
  updateTaskStage(id: string, stage: TaskStage, updatedAt: string): Task;
  archiveTask(id: string, archivedAt: string): Task;
  unarchiveTask(id: string, updatedAt: string): Task;
  appendEvent(event: TaskEvent): TaskEvent;
  listEvents(taskId: string): TaskEvent[];
  saveArtifact<TPayload>(input: SaveArtifactInput<TPayload>): StoredArtifact<TPayload>;
  getArtifact<TPayload = unknown>(id: string): StoredArtifact<TPayload> | undefined;
  listArtifactRecords(taskId: string, kind?: ArtifactKind): ArtifactRecord[];
  createRuntimeBinding(binding: TaskRuntimeBinding): TaskRuntimeBinding;
  updateRuntimeBinding(
    taskId: string,
    input: { runtime: TaskRuntimeBinding["runtime"]; updatedAt: string }
  ): TaskRuntimeBinding;
  getRuntimeBinding(taskId: string): TaskRuntimeBinding | undefined;
  getWorktreeForTask(taskId: string): WorktreeRecord | undefined;
  createExecutionRun(input: CreateExecutionRunInput): ExecutionRunRecord;
  updateExecutionRun(id: string, input: UpdateExecutionRunInput): ExecutionRunRecord;
  listExecutionRuns(taskId: string): ExecutionRunRecord[];
  createPermissionRequest(input: CreatePermissionRequestInput): PermissionRequestRecord;
  resolvePermissionRequest(id: string, input: ResolvePermissionRequestInput): PermissionRequestRecord;
  listPermissionRequests(taskId: string): PermissionRequestRecord[];
  createQuestionRequest(input: CreateQuestionRequestInput): QuestionRequestRecord;
  resolveQuestionRequest(id: string, input: ResolveQuestionRequestInput): QuestionRequestRecord;
  listQuestionRequests(taskId: string): QuestionRequestRecord[];
  createVerifyRun(input: CreateVerifyRunInput): VerifyRunRecord;
  listVerifyRuns(taskId: string): VerifyRunRecord[];
  createPrArtifactRecord(input: PrArtifactRecord): PrArtifactRecord;
  listPrArtifactRecords(taskId: string): PrArtifactRecord[];
};

export function createSqliteStorage(options: SqliteStorageOptions): SqliteStorage {
  const sqlite = new Database(options.databasePath);
  const db = drizzle(sqlite);

  return {
    db,
    migrate(): void {
      sqlite.exec(p0MigrationSql);
      ensureColumn(sqlite, "tasks", "archived_at", "TEXT");
      ensureColumn(sqlite, "task_runtime_bindings", "runtime_ownership", "TEXT NOT NULL DEFAULT 'attached'");
    },
    close(): void {
      sqlite.close();
    },
    listTables(): string[] {
      const rows = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all() as { name: string }[];
      return rows.map((row) => row.name);
    },
    createTask(task: Task): Task {
      sqlite
        .prepare(
          "INSERT INTO tasks (id, title, stage, created_at, updated_at) VALUES (@id, @title, @stage, @createdAt, @updatedAt)"
        )
        .run(task);
      return task;
    },
    listTasks(options: number | TaskListOptions = 20): Task[] {
      const normalized = typeof options === "number" ? { limit: options, view: "active" as const } : options;
      const limit = normalized.limit ?? 20;
      const view = normalized.view ?? "active";
      const archivedFilter = view === "archived" ? "archived_at IS NOT NULL" : "archived_at IS NULL";
      const orderBy = view === "archived" ? "archived_at DESC, created_at DESC, id DESC" : "updated_at DESC, created_at DESC, id DESC";
      const rows = sqlite
        .prepare(`SELECT * FROM tasks WHERE ${archivedFilter} ORDER BY ${orderBy} LIMIT ?`)
        .all(limit) as TaskRow[];
      return rows.map(mapTask);
    },
    countTasks(view: "active" | "archived" = "active"): number {
      const archivedFilter = view === "archived" ? "archived_at IS NOT NULL" : "archived_at IS NULL";
      const row = sqlite.prepare(`SELECT COUNT(*) AS count FROM tasks WHERE ${archivedFilter}`).get() as { count: number };
      return row.count;
    },
    getTask(id: string): Task | undefined {
      const row = sqlite.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
      return row ? mapTask(row) : undefined;
    },
    updateTaskStage(id: string, stage: TaskStage, updatedAt: string): Task {
      sqlite.prepare("UPDATE tasks SET stage = ?, updated_at = ? WHERE id = ?").run(stage, updatedAt, id);
      const task = this.getTask(id);
      if (!task) {
        throw new Error(`Task not found: ${id}`);
      }
      return task;
    },
    archiveTask(id: string, archivedAt: string): Task {
      sqlite.prepare("UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL").run(archivedAt, archivedAt, id);
      const task = this.getTask(id);
      if (!task) {
        throw new Error(`Task not found: ${id}`);
      }
      return task;
    },
    unarchiveTask(id: string, updatedAt: string): Task {
      sqlite.prepare("UPDATE tasks SET archived_at = NULL, updated_at = ? WHERE id = ? AND archived_at IS NOT NULL").run(updatedAt, id);
      const task = this.getTask(id);
      if (!task) {
        throw new Error(`Task not found: ${id}`);
      }
      return task;
    },
    appendEvent(event: TaskEvent): TaskEvent {
      sqlite
        .prepare(
          `INSERT INTO task_events (id, task_id, type, stage, payload_json, created_at)
           VALUES (@id, @taskId, @type, @stage, @payloadJson, @createdAt)`
        )
        .run({ ...event, payloadJson: JSON.stringify(event.payload) });
      return event;
    },
    listEvents(taskId: string): TaskEvent[] {
      const rows = sqlite
        .prepare("SELECT * FROM task_events WHERE task_id = ? ORDER BY created_at ASC, id ASC")
        .all(taskId) as TaskEventRow[];
      return rows.map(mapTaskEvent);
    },
    saveArtifact<TPayload>(input: SaveArtifactInput<TPayload>): StoredArtifact<TPayload> {
      return sqlite.transaction(() => {
        const nextVersion = getNextArtifactVersion(sqlite, input.taskId, input.kind);
        sqlite
          .prepare("UPDATE artifacts SET status = 'stale' WHERE task_id = ? AND kind = ? AND status = 'current'")
          .run(input.taskId, input.kind);

        const record: ArtifactRecord = {
          id: input.id ?? randomUUID(),
          kind: input.kind,
          version: nextVersion,
          status: "current"
        };
        const stored: StoredArtifact<TPayload> = {
          record,
          taskId: input.taskId,
          path: input.path ?? `artifacts/${input.taskId}/${input.kind}/v${nextVersion}.json`,
          payload: input.payload,
          sourceVersions: input.sourceVersions ?? {},
          createdAt: input.createdAt ?? new Date().toISOString()
        };

        sqlite
          .prepare(
            `INSERT INTO artifacts
             (id, task_id, kind, version, status, payload_json, path, source_versions_json, created_at)
             VALUES (@id, @taskId, @kind, @version, @status, @payloadJson, @path, @sourceVersionsJson, @createdAt)`
          )
          .run({
            id: record.id,
            taskId: stored.taskId,
            kind: record.kind,
            version: record.version,
            status: record.status,
            payloadJson: JSON.stringify(stored.payload),
            path: stored.path,
            sourceVersionsJson: JSON.stringify(stored.sourceVersions),
            createdAt: stored.createdAt
          });

        return stored;
      })();
    },
    getArtifact<TPayload = unknown>(id: string): StoredArtifact<TPayload> | undefined {
      const row = sqlite.prepare("SELECT * FROM artifacts WHERE id = ?").get(id) as ArtifactRow | undefined;
      return row ? mapArtifact<TPayload>(row) : undefined;
    },
    listArtifactRecords(taskId: string, kind?: ArtifactKind): ArtifactRecord[] {
      const rows = (
        kind
          ? sqlite
              .prepare("SELECT * FROM artifacts WHERE task_id = ? AND kind = ? ORDER BY version ASC")
              .all(taskId, kind)
          : sqlite.prepare("SELECT * FROM artifacts WHERE task_id = ? ORDER BY kind ASC, version ASC").all(taskId)
      ) as ArtifactRow[];
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        version: row.version,
        status: row.status
      }));
    },
    createRuntimeBinding(binding: TaskRuntimeBinding): TaskRuntimeBinding {
      const parsedBinding = TaskRuntimeBindingSchema.parse(binding);
      return sqlite.transaction(() => {
        const existing = this.getRuntimeBinding(parsedBinding.taskId);
        if (existing) {
          return existing;
        }

        sqlite
          .prepare(
            `INSERT INTO worktrees
             (id, task_id, repo_id, branch, path, base_sha, status, created_at, cleaned_at)
             VALUES (@id, @taskId, NULL, @branch, @path, @baseSha, 'active', @createdAt, NULL)`
          )
          .run({
            id: parsedBinding.worktree.id,
            taskId: parsedBinding.taskId,
            branch: parsedBinding.worktree.branch,
            path: parsedBinding.worktree.path,
            baseSha: parsedBinding.worktree.baseSha,
            createdAt: parsedBinding.createdAt
          });

        sqlite
          .prepare(
            `INSERT INTO task_runtime_bindings
             (id, task_id, worktree_id, runtime_kind, runtime_status, runtime_ownership, server_process_ref_json, primary_session_ref_json,
              active_message_ref_json, last_event_ref_json, created_at, updated_at)
             VALUES (@id, @taskId, @worktreeId, @runtimeKind, @runtimeStatus, @runtimeOwnership, @serverProcessRefJson, @primarySessionRefJson,
              @activeMessageRefJson, @lastEventRefJson, @createdAt, @updatedAt)`
          )
          .run({
            id: parsedBinding.id,
            taskId: parsedBinding.taskId,
            worktreeId: parsedBinding.worktree.id,
            runtimeKind: parsedBinding.runtime.kind,
            runtimeStatus: parsedBinding.runtime.status,
            runtimeOwnership: parsedBinding.runtime.ownership,
            serverProcessRefJson: parsedBinding.runtime.serverProcessRef
              ? JSON.stringify(parsedBinding.runtime.serverProcessRef)
              : null,
            primarySessionRefJson: JSON.stringify(parsedBinding.runtime.primarySessionRef),
            activeMessageRefJson: parsedBinding.runtime.activeMessageRef
              ? JSON.stringify(parsedBinding.runtime.activeMessageRef)
              : null,
            lastEventRefJson: parsedBinding.runtime.lastEventRef
              ? JSON.stringify(parsedBinding.runtime.lastEventRef)
              : null,
            createdAt: parsedBinding.createdAt,
            updatedAt: parsedBinding.updatedAt
          });

        return parsedBinding;
      })();
    },
    updateRuntimeBinding(taskId, input): TaskRuntimeBinding {
      const existing = this.getRuntimeBinding(taskId);
      if (!existing) {
        throw new Error(`runtime binding not found: ${taskId}`);
      }

      const updated = TaskRuntimeBindingSchema.parse({
        ...existing,
        runtime: input.runtime,
        updatedAt: input.updatedAt
      });

      sqlite
        .prepare(
          `UPDATE task_runtime_bindings
           SET runtime_status = @runtimeStatus,
               runtime_ownership = @runtimeOwnership,
               server_process_ref_json = @serverProcessRefJson,
               primary_session_ref_json = @primarySessionRefJson,
               active_message_ref_json = @activeMessageRefJson,
               last_event_ref_json = @lastEventRefJson,
               updated_at = @updatedAt
           WHERE task_id = @taskId`
        )
        .run({
          taskId,
          runtimeStatus: updated.runtime.status,
          runtimeOwnership: updated.runtime.ownership,
          serverProcessRefJson: updated.runtime.serverProcessRef ? JSON.stringify(updated.runtime.serverProcessRef) : null,
          primarySessionRefJson: JSON.stringify(updated.runtime.primarySessionRef),
          activeMessageRefJson: updated.runtime.activeMessageRef ? JSON.stringify(updated.runtime.activeMessageRef) : null,
          lastEventRefJson: updated.runtime.lastEventRef ? JSON.stringify(updated.runtime.lastEventRef) : null,
          updatedAt: updated.updatedAt
        });

      return updated;
    },
    getRuntimeBinding(taskId: string): TaskRuntimeBinding | undefined {
      const row = sqlite
        .prepare(
          `SELECT
             trb.id,
             trb.task_id,
             trb.runtime_kind,
             trb.runtime_status,
             trb.runtime_ownership,
             trb.server_process_ref_json,
             trb.primary_session_ref_json,
             trb.active_message_ref_json,
             trb.last_event_ref_json,
             trb.created_at,
             trb.updated_at,
             wt.id AS worktree_id,
             wt.path AS worktree_path,
             wt.branch AS worktree_branch,
             wt.base_sha AS worktree_base_sha
           FROM task_runtime_bindings trb
           JOIN worktrees wt ON wt.id = trb.worktree_id
           WHERE trb.task_id = ?`
        )
        .get(taskId) as RuntimeBindingRow | undefined;
      return row ? mapRuntimeBinding(row) : undefined;
    },
    getWorktreeForTask(taskId: string): WorktreeRecord | undefined {
      const row = sqlite.prepare("SELECT * FROM worktrees WHERE task_id = ?").get(taskId) as WorktreeRow | undefined;
      return row ? mapWorktree(row) : undefined;
    },
    createExecutionRun(input: CreateExecutionRunInput): ExecutionRunRecord {
      const record: ExecutionRunRecord = {
        ...input,
        completedAt: input.completedAt ?? null,
        result: input.result ?? null
      };
      sqlite
        .prepare(
          `INSERT INTO execution_runs
           (id, task_id, worktree_id, opencode_session_id, status, started_at, completed_at, result_json)
           VALUES (@id, @taskId, @worktreeId, @opencodeSessionId, @status, @startedAt, @completedAt, @resultJson)`
        )
        .run({ ...record, resultJson: record.result ? JSON.stringify(record.result) : null });
      return record;
    },
    updateExecutionRun(id: string, input: UpdateExecutionRunInput): ExecutionRunRecord {
      const existing = sqlite.prepare("SELECT * FROM execution_runs WHERE id = ?").get(id) as ExecutionRunRow | undefined;
      if (!existing) {
        throw new Error(`Execution run not found: ${id}`);
      }
      const next = {
        status: input.status ?? existing.status,
        completedAt: input.completedAt === undefined ? existing.completed_at : input.completedAt,
        resultJson: input.result === undefined ? existing.result_json : input.result ? JSON.stringify(input.result) : null
      };
      sqlite
        .prepare("UPDATE execution_runs SET status = @status, completed_at = @completedAt, result_json = @resultJson WHERE id = @id")
        .run({ id, ...next });
      const updated = sqlite.prepare("SELECT * FROM execution_runs WHERE id = ?").get(id) as ExecutionRunRow | undefined;
      if (!updated) {
        throw new Error(`Execution run not found after update: ${id}`);
      }
      return mapExecutionRun(updated);
    },
    listExecutionRuns(taskId: string): ExecutionRunRecord[] {
      const rows = sqlite
        .prepare("SELECT * FROM execution_runs WHERE task_id = ? ORDER BY started_at ASC, id ASC")
        .all(taskId) as ExecutionRunRow[];
      return rows.map(mapExecutionRun);
    },
    createPermissionRequest(input: CreatePermissionRequestInput): PermissionRequestRecord {
      const record: PermissionRequestRecord = {
        ...input,
        response: input.response ?? null,
        resolvedAt: input.resolvedAt ?? null
      };
      sqlite
        .prepare(
          `INSERT INTO permission_requests
           (id, task_id, execution_run_id, backend_permission_id, tool, input_summary, risk_level, status, response, created_at, resolved_at)
           VALUES (@id, @taskId, @executionRunId, @backendPermissionId, @tool, @inputSummary, @riskLevel, @status, @response, @createdAt, @resolvedAt)`
        )
        .run(record);
      return record;
    },
    resolvePermissionRequest(id: string, input: ResolvePermissionRequestInput): PermissionRequestRecord {
      sqlite
        .prepare("UPDATE permission_requests SET status = @status, response = @response, resolved_at = @resolvedAt WHERE id = @id")
        .run({ id, ...input });
      const row = sqlite.prepare("SELECT * FROM permission_requests WHERE id = ?").get(id) as PermissionRequestRow | undefined;
      if (!row) {
        throw new Error(`Permission request not found: ${id}`);
      }
      return mapPermissionRequest(row);
    },
    listPermissionRequests(taskId: string): PermissionRequestRecord[] {
      const rows = sqlite
        .prepare("SELECT * FROM permission_requests WHERE task_id = ? ORDER BY created_at ASC, id ASC")
        .all(taskId) as PermissionRequestRow[];
      return rows.map(mapPermissionRequest);
    },
    createQuestionRequest(input: CreateQuestionRequestInput): QuestionRequestRecord {
      const record: QuestionRequestRecord = {
        ...input,
        answers: input.answers ?? null,
        resolvedAt: input.resolvedAt ?? null
      };
      sqlite
        .prepare(
          `INSERT INTO question_requests
           (id, task_id, execution_run_id, backend_question_id, payload_json, status, answers_json, created_at, resolved_at)
           VALUES (@id, @taskId, @executionRunId, @backendQuestionId, @payloadJson, @status, @answersJson, @createdAt, @resolvedAt)`
        )
        .run({
          ...record,
          payloadJson: JSON.stringify(record.payload),
          answersJson: record.answers ? JSON.stringify(record.answers) : null
        });
      return record;
    },
    resolveQuestionRequest(id: string, input: ResolveQuestionRequestInput): QuestionRequestRecord {
      sqlite
        .prepare("UPDATE question_requests SET status = @status, answers_json = @answersJson, resolved_at = @resolvedAt WHERE id = @id")
        .run({ id, status: input.status, answersJson: JSON.stringify(input.answers), resolvedAt: input.resolvedAt });
      const row = sqlite.prepare("SELECT * FROM question_requests WHERE id = ?").get(id) as QuestionRequestRow | undefined;
      if (!row) {
        throw new Error(`Question request not found: ${id}`);
      }
      return mapQuestionRequest(row);
    },
    listQuestionRequests(taskId: string): QuestionRequestRecord[] {
      const rows = sqlite
        .prepare("SELECT * FROM question_requests WHERE task_id = ? ORDER BY created_at ASC, id ASC")
        .all(taskId) as QuestionRequestRow[];
      return rows.map(mapQuestionRequest);
    },
    createVerifyRun(input: CreateVerifyRunInput): VerifyRunRecord {
      const record: VerifyRunRecord = { ...input, completedAt: input.completedAt ?? null };
      sqlite
        .prepare(
          `INSERT INTO verify_runs
           (id, task_id, execution_run_id, status, command_results_json, started_at, completed_at)
           VALUES (@id, @taskId, @executionRunId, @status, @commandResultsJson, @startedAt, @completedAt)`
        )
        .run({ ...record, commandResultsJson: JSON.stringify(record.commandResults) });
      return record;
    },
    listVerifyRuns(taskId: string): VerifyRunRecord[] {
      const rows = sqlite
        .prepare("SELECT * FROM verify_runs WHERE task_id = ? ORDER BY started_at ASC, id ASC")
        .all(taskId) as VerifyRunRow[];
      return rows.map(mapVerifyRun);
    },
    createPrArtifactRecord(input: PrArtifactRecord): PrArtifactRecord {
      sqlite
        .prepare(
          `INSERT INTO pr_artifacts
           (id, task_id, provider, owner, repo, branch, commit_sha, url, status, payload_json, created_at)
           VALUES (@id, @taskId, @provider, @owner, @repo, @branch, @commitSha, @url, @status, @payloadJson, @createdAt)`
        )
        .run({ ...input, payloadJson: JSON.stringify(input.payload) });
      return input;
    },
    listPrArtifactRecords(taskId: string): PrArtifactRecord[] {
      const rows = sqlite
        .prepare("SELECT * FROM pr_artifacts WHERE task_id = ? ORDER BY created_at ASC, id ASC")
        .all(taskId) as PrArtifactRow[];
      return rows.map(mapPrArtifactRecord);
    }
  };
}

function getNextArtifactVersion(sqlite: Database.Database, taskId: string, kind: ArtifactKind): number {
  const row = sqlite
    .prepare("SELECT MAX(version) AS maxVersion FROM artifacts WHERE task_id = ? AND kind = ?")
    .get(taskId, kind) as { maxVersion: number | null };
  return (row.maxVersion ?? 0) + 1;
}

type TaskRow = {
  id: string;
  title: string;
  stage: TaskStage;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

function mapTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    stage: row.stage,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at
  };
}

type TaskEventRow = {
  id: string;
  task_id: string;
  type: TaskEvent["type"];
  stage: TaskStage;
  payload_json: string;
  created_at: string;
};

function mapTaskEvent(row: TaskEventRow): TaskEvent {
  return {
    id: row.id,
    taskId: row.task_id,
    type: row.type,
    stage: row.stage,
    createdAt: row.created_at,
    payload: parseJsonObject(row.payload_json)
  };
}

type ArtifactRow = {
  id: string;
  task_id: string;
  kind: ArtifactKind;
  version: number;
  status: ArtifactStatus;
  payload_json: string;
  path: string;
  source_versions_json: string;
  created_at: string;
};

type RuntimeBindingRow = {
  id: string;
  task_id: string;
  runtime_kind: "opencode";
  runtime_status: TaskRuntimeBinding["runtime"]["status"];
  runtime_ownership: TaskRuntimeBinding["runtime"]["ownership"];
  server_process_ref_json: string | null;
  primary_session_ref_json: string;
  active_message_ref_json: string | null;
  last_event_ref_json: string | null;
  created_at: string;
  updated_at: string;
  worktree_id: string;
  worktree_path: string;
  worktree_branch: string;
  worktree_base_sha: string;
};

type WorktreeRow = {
  id: string;
  task_id: string;
  repo_id: string | null;
  branch: string;
  path: string;
  base_sha: string;
  status: string;
  created_at: string;
  cleaned_at: string | null;
};

type ExecutionRunRow = {
  id: string;
  task_id: string;
  worktree_id: string | null;
  opencode_session_id: string | null;
  status: string;
  started_at: string;
  completed_at: string | null;
  result_json: string | null;
};

type PermissionRequestRow = {
  id: string;
  task_id: string;
  execution_run_id: string | null;
  backend_permission_id: string | null;
  tool: string;
  input_summary: string;
  risk_level: string;
  status: string;
  response: string | null;
  created_at: string;
  resolved_at: string | null;
};

type QuestionRequestRow = {
  id: string;
  task_id: string;
  execution_run_id: string | null;
  backend_question_id: string | null;
  payload_json: string;
  status: string;
  answers_json: string | null;
  created_at: string;
  resolved_at: string | null;
};

type VerifyRunRow = {
  id: string;
  task_id: string;
  execution_run_id: string | null;
  status: string;
  command_results_json: string;
  started_at: string;
  completed_at: string | null;
};

type PrArtifactRow = {
  id: string;
  task_id: string;
  provider: string;
  owner: string;
  repo: string;
  branch: string;
  commit_sha: string;
  url: string;
  status: string;
  payload_json: string;
  created_at: string;
};

function mapRuntimeBinding(row: RuntimeBindingRow): TaskRuntimeBinding {
  return TaskRuntimeBindingSchema.parse({
    schemaVersion: "vela.runtime_binding.v1",
    id: row.id,
    taskId: row.task_id,
    worktree: {
      id: row.worktree_id,
      path: row.worktree_path,
      branch: row.worktree_branch,
      baseSha: row.worktree_base_sha
    },
    runtime: {
      kind: row.runtime_kind,
      status: row.runtime_status,
      ownership: row.runtime_ownership,
      serverProcessRef: row.server_process_ref_json ? parseJsonObject(row.server_process_ref_json) : undefined,
      primarySessionRef: parseJsonObject(row.primary_session_ref_json),
      activeMessageRef: row.active_message_ref_json ? parseJsonObject(row.active_message_ref_json) : undefined,
      lastEventRef: row.last_event_ref_json ? parseJsonObject(row.last_event_ref_json) : undefined
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

function ensureColumn(sqlite: Database.Database, table: string, column: string, definition: string): void {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (columns.some((entry) => entry.name === column)) {
    return;
  }
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function mapWorktree(row: WorktreeRow): WorktreeRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    repoId: row.repo_id,
    branch: row.branch,
    path: row.path,
    baseSha: row.base_sha,
    status: row.status,
    createdAt: row.created_at,
    cleanedAt: row.cleaned_at
  };
}

function mapExecutionRun(row: ExecutionRunRow): ExecutionRunRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    worktreeId: row.worktree_id,
    opencodeSessionId: row.opencode_session_id,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    result: row.result_json ? parseJsonObject(row.result_json) : null
  };
}

function mapPermissionRequest(row: PermissionRequestRow): PermissionRequestRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    executionRunId: row.execution_run_id,
    backendPermissionId: row.backend_permission_id,
    tool: row.tool,
    inputSummary: row.input_summary,
    riskLevel: row.risk_level,
    status: row.status,
    response: row.response,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at
  };
}

function mapQuestionRequest(row: QuestionRequestRow): QuestionRequestRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    executionRunId: row.execution_run_id,
    backendQuestionId: row.backend_question_id,
    payload: parseJsonObject(row.payload_json),
    status: row.status,
    answers: row.answers_json ? parseStringMatrix(row.answers_json) : null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at
  };
}

function mapVerifyRun(row: VerifyRunRow): VerifyRunRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    executionRunId: row.execution_run_id,
    status: row.status,
    commandResults: parseJsonArray(row.command_results_json),
    startedAt: row.started_at,
    completedAt: row.completed_at
  };
}

function mapPrArtifactRecord(row: PrArtifactRow): PrArtifactRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    provider: row.provider,
    owner: row.owner,
    repo: row.repo,
    branch: row.branch,
    commitSha: row.commit_sha,
    url: row.url,
    status: row.status,
    payload: parseJsonObject(row.payload_json),
    createdAt: row.created_at
  };
}

function mapArtifact<TPayload>(row: ArtifactRow): StoredArtifact<TPayload> {
  return {
    record: {
      id: row.id,
      kind: row.kind,
      version: row.version,
      status: row.status
    },
    taskId: row.task_id,
    path: row.path,
    payload: JSON.parse(row.payload_json) as TPayload,
    sourceVersions: parseVersionMap(row.source_versions_json),
    createdAt: row.created_at
  };
}

function parseJsonObject(value: string): JsonRecord {
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Expected JSON object payload");
  }
  return parsed as JsonRecord;
}

function parseJsonArray(value: string): unknown[] {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error("Expected JSON array payload");
  }
  return parsed;
}

function parseStringMatrix(value: string): string[][] {
  const parsed = parseJsonArray(value);
  if (parsed.some((entry) => !Array.isArray(entry) || entry.some((item) => typeof item !== "string"))) {
    throw new Error("Expected JSON string matrix payload");
  }
  return parsed as string[][];
}

function parseVersionMap(value: string): Record<string, number> {
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter((entry): entry is [string, number] => {
      return typeof entry[1] === "number";
    })
  );
}
