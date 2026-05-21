import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type {
  ArtifactKind,
  ArtifactRecord,
  ArtifactStatus,
  Task,
  TaskEvent,
  TaskStage
} from "@vela/core";
import { randomUUID } from "node:crypto";
import { p0MigrationSql } from "./db/migrations.js";

export const storagePackageName = "@vela/storage";

type JsonRecord = Record<string, unknown>;

export type SqliteStorageOptions = {
  databasePath: string;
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

export type SqliteStorage = {
  db: BetterSQLite3Database;
  migrate(): void;
  close(): void;
  listTables(): string[];
  createTask(task: Task): Task;
  getTask(id: string): Task | undefined;
  updateTaskStage(id: string, stage: TaskStage, updatedAt: string): Task;
  appendEvent(event: TaskEvent): TaskEvent;
  listEvents(taskId: string): TaskEvent[];
  saveArtifact<TPayload>(input: SaveArtifactInput<TPayload>): StoredArtifact<TPayload>;
  getArtifact<TPayload = unknown>(id: string): StoredArtifact<TPayload> | undefined;
  listArtifactRecords(taskId: string, kind?: ArtifactKind): ArtifactRecord[];
};

export function createSqliteStorage(options: SqliteStorageOptions): SqliteStorage {
  const sqlite = new Database(options.databasePath);
  const db = drizzle(sqlite);

  return {
    db,
    migrate(): void {
      sqlite.exec(p0MigrationSql);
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
};

function mapTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    stage: row.stage,
    createdAt: row.created_at,
    updatedAt: row.updated_at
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
