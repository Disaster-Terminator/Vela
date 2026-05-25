import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  stage: text("stage").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  archivedAt: text("archived_at")
});

export const taskEvents = sqliteTable("task_events", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  stage: text("stage").notNull(),
  payloadJson: text("payload_json").notNull(),
  rawRef: text("raw_ref"),
  createdAt: text("created_at").notNull()
});

export const artifacts = sqliteTable(
  "artifacts",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    status: text("status").notNull(),
    payloadJson: text("payload_json").notNull(),
    path: text("path").notNull(),
    sourceVersionsJson: text("source_versions_json").notNull(),
    createdAt: text("created_at").notNull()
  },
  (table) => ({
    taskKindVersion: uniqueIndex("artifacts_task_kind_version_idx").on(table.taskId, table.kind, table.version)
  })
);

export const modelCalls = sqliteTable("model_calls", {
  id: text("id").primaryKey(),
  taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  purpose: text("purpose").notNull(),
  requestJson: text("request_json").notNull(),
  responseJson: text("response_json"),
  status: text("status").notNull(),
  latencyMs: integer("latency_ms"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  totalTokens: integer("total_tokens"),
  error: text("error"),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at")
});

export const deliveryMemories = sqliteTable("delivery_memories", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().unique().references(() => tasks.id, { onDelete: "cascade" }),
  requirementSummary: text("requirement_summary").notNull(),
  decisionsJson: text("decisions_json").notNull(),
  moduleMapJson: text("module_map_json").notNull(),
  issuesJson: text("issues_json").notNull(),
  verificationJson: text("verification_json").notNull(),
  tagsJson: text("tags_json").notNull(),
  createdAt: text("created_at").notNull()
});

export const permissionRequests = sqliteTable("permission_requests", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  executionRunId: text("execution_run_id"),
  backendPermissionId: text("backend_permission_id"),
  tool: text("tool").notNull(),
  inputSummary: text("input_summary").notNull(),
  riskLevel: text("risk_level").notNull(),
  status: text("status").notNull(),
  response: text("response"),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at")
});

export const questionRequests = sqliteTable("question_requests", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  executionRunId: text("execution_run_id"),
  backendQuestionId: text("backend_question_id"),
  payloadJson: text("payload_json").notNull(),
  status: text("status").notNull(),
  answersJson: text("answers_json"),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at")
});

export const repos = sqliteTable("repos", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  name: text("name").notNull(),
  basePath: text("base_path").notNull(),
  createdAt: text("created_at").notNull()
});

export const worktrees = sqliteTable(
  "worktrees",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    repoId: text("repo_id").references(() => repos.id, { onDelete: "set null" }),
    branch: text("branch").notNull(),
    path: text("path").notNull(),
    baseSha: text("base_sha").notNull(),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
    cleanedAt: text("cleaned_at")
  },
  (table) => ({
    taskIdUnique: uniqueIndex("worktrees_task_id_unique_idx").on(table.taskId)
  })
);

export const executionRuns = sqliteTable("execution_runs", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  worktreeId: text("worktree_id").references(() => worktrees.id, { onDelete: "set null" }),
  opencodeSessionId: text("opencode_session_id"),
  status: text("status").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  resultJson: text("result_json")
});

export const taskRuntimeBindings = sqliteTable(
  "task_runtime_bindings",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    worktreeId: text("worktree_id").notNull().references(() => worktrees.id, { onDelete: "cascade" }),
    runtimeKind: text("runtime_kind").notNull(),
    runtimeStatus: text("runtime_status").notNull(),
    runtimeOwnership: text("runtime_ownership").notNull(),
    executionRunId: text("execution_run_id").references(() => executionRuns.id, { onDelete: "set null" }),
    serverProcessRefJson: text("server_process_ref_json"),
    primarySessionRefJson: text("primary_session_ref_json").notNull(),
    activeMessageRefJson: text("active_message_ref_json"),
    lastEventRefJson: text("last_event_ref_json"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => ({
    taskIdUnique: uniqueIndex("task_runtime_bindings_task_id_unique_idx").on(table.taskId)
  })
);

export const verifyRuns = sqliteTable("verify_runs", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  executionRunId: text("execution_run_id").references(() => executionRuns.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  commandResultsJson: text("command_results_json").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at")
});

export const prArtifacts = sqliteTable("pr_artifacts", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  owner: text("owner").notNull(),
  repo: text("repo").notNull(),
  branch: text("branch").notNull(),
  commitSha: text("commit_sha").notNull(),
  url: text("url").notNull(),
  status: text("status").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull()
});
