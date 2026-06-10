import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";
import type {
  ArtifactKind,
  ChangeArtifact,
  PrHandoffArtifact,
  PrArtifact,
  Task,
  TaskEvent,
  TaskRuntimeBinding,
  TaskShellTarget,
  VerifyReport
} from "@vela/core";
import {
  DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
  DEFAULT_VELA_TASK_ARTIFACT_ROOT,
  DEFAULT_VELA_TASK_WORKTREE_ROOT,
  isInternalRuntimeMessage,
  prHandoffPublicBody,
  prHandoffPublicTitle,
  prHandoffSourceMarkdown,
  runtimeTimelineFromEvents
} from "@vela/core";
import { createSqliteStorage, type PermissionRequestRecord, type QuestionRequestRecord, type SqliteStorage } from "@vela/storage";
import {
  buildVelaArtifactWorkspace,
  buildVelaOpenCodeProfileFiles,
  translateOpenCodeEvent,
  VELA_EXPLORER_AGENT,
  VELA_PLAN_READY_MARKER,
  VELA_REVIEWER_AGENT,
  type OpenCodeGlobalEvent,
  type OpenCodePermissionRequest,
  type OpenCodeQuestionRequest,
  type OpenCodeSessionRef,
  type PromptDelivery,
  type VelaOpenCodeEvent
} from "@vela/opencode-runner";
import type { CommandRunner } from "@vela/verifier";
import {
  type GhRunner,
  type GitRunner
} from "@vela/pr";

export const apiAppName = "@vela/api";

export type RuntimePermissionReply = {
  reply: "once" | "always" | "reject";
  message?: string;
};

type TaskEventSubscriber = (event: TaskEvent) => void;

export type RuntimeAdapter = {
  startPlanning?(
    binding: TaskRuntimeBinding,
    input: { task: Task; requirement: string; autoPrompt?: boolean }
  ): Promise<{ primarySessionRef?: OpenCodeSessionRef } | void>;
  steer(binding: TaskRuntimeBinding, message: string, delivery?: PromptDelivery): Promise<void>;
  abort(binding: TaskRuntimeBinding): Promise<boolean | void>;
  kill?(binding: TaskRuntimeBinding): Promise<void>;
  listPermissions?(binding: TaskRuntimeBinding): Promise<OpenCodePermissionRequest[]>;
  listQuestions?(binding: TaskRuntimeBinding): Promise<OpenCodeQuestionRequest[]>;
  respondPermission(binding: TaskRuntimeBinding, permissionId: string, reply: RuntimePermissionReply): Promise<void>;
  respondQuestion?(binding: TaskRuntimeBinding, questionId: string, answers: string[][]): Promise<void>;
  rejectQuestion?(binding: TaskRuntimeBinding, questionId: string): Promise<void>;
};

export type RuntimeStatusMode = "chat_only" | "misconfigured" | "unreachable" | "full_runtime";
export type VelaRuntimeDeploymentMode = "local" | "cloud-single-tenant";
export type RuntimeStatusCheck = {
  ok: boolean;
  reason?: string;
  mode?: string;
};

export type RuntimeStatusReport = {
  deploymentMode?: VelaRuntimeDeploymentMode;
  ready?: boolean;
  mode: RuntimeStatusMode;
  requireRuntime: boolean;
  sandboxRepoConfigured: boolean;
  opencodeServerConfigured: boolean;
  opencodeServerReachable?: boolean;
  webReachable?: boolean;
  webProbeError?: string;
  runtimeAdapterConfigured: boolean;
  sandboxRepoPath?: string;
  worktreeRoot?: string;
  taskWorktreeRoot?: string;
  taskArtifactRoot?: string;
  opencodeProfileRoot?: string;
  velaRuntimeRoot?: string;
  liveRunRoot?: string;
  opencodeServerUrl?: string;
  opencodeServerPublicUrl?: string;
  apiPublicUrl?: string;
  webPublicUrl?: string;
  opencodePublicUrl?: string;
  allowedOrigins?: string[];
  checks?: Record<string, RuntimeStatusCheck>;
  runtimeUnavailableReason?: string;
  missing: string[];
};

type PrReadyGateReason =
  | "missing_pr_handoff"
  | "missing_commit"
  | "verification_missing"
  | "verification_failed"
  | "commit_mismatch"
  | "pending_question"
  | "pending_permission"
  | "api_binding_error"
  | "test_evidence_missing";

type PrReadyGate = {
  ready: boolean;
  reasons: PrReadyGateReason[];
  testFiles: string[];
  noTestWaiver: boolean;
  commitSha?: string;
  handoffCommitSha?: string;
};

export type CreatePrRequest = {
  title?: string;
  body?: string;
  headBranch?: string;
  baseBranch?: string;
};

export type CreatePrInput = {
  task: Task;
  binding: TaskRuntimeBinding;
  prHandoff?: PrHandoffArtifact;
  changeArtifact: ChangeArtifact;
  verifyReport: VerifyReport;
  request: CreatePrRequest;
};

export type BuildApiAppOptions = {
  databasePath: string;
  verifyRun?: CommandRunner;
  clarificationGate?: boolean;
  requireRuntime?: boolean;
  bindRuntime?: (input: { task: Task; requirement: string; now: string }) => TaskRuntimeBinding | undefined;
  createPr?: (input: CreatePrInput) => Promise<PrArtifact>;
  githubEnv?: Record<string, string | undefined>;
  gitRun?: GitRunner;
  ghRun?: GhRunner;
  fetch?: typeof fetch;
  runtimeAdapter?: RuntimeAdapter;
  exposeOpenCodeShell?: boolean;
  exposeOpenCodeShellChrome?: boolean;
  opencodeAppUrl?: string;
  runtimeStatus?: RuntimeStatusReport;
  cleanupDeletedTask?: (input: { taskId: string; worktreePath?: string }) => void;
  deliverySkillRoot?: string;
};

type VelaPlanArtifact = {
  schemaVersion: "vela.plan.v1";
  taskId: string;
  path: string;
  ready: boolean;
  content: string;
  goal?: string;
  blockers: string[];
  verifyCommands: string[];
};

function createTaskEventBus() {
  const subscribers = new Map<string, Set<TaskEventSubscriber>>();
  return {
    emit(event: TaskEvent) {
      for (const subscriber of subscribers.get(event.taskId) ?? []) subscriber(event);
    },
    subscribe(taskId: string, subscriber: TaskEventSubscriber) {
      const set = subscribers.get(taskId) ?? new Set<TaskEventSubscriber>();
      set.add(subscriber);
      subscribers.set(taskId, set);
      return () => {
        set.delete(subscriber);
        if (set.size === 0) subscribers.delete(taskId);
      };
    }
  };
}

function installCors(app: FastifyInstance, env: Record<string, string | undefined> = {}) {
  const deploymentMode = env.VELA_RUNTIME_MODE?.trim() === "cloud-single-tenant" ? "cloud-single-tenant" : "local";
  const allowedOrigins = parseAllowedOrigins(env.VELA_ALLOWED_ORIGINS);
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    const allowed =
      typeof origin === "string" &&
      (deploymentMode === "cloud-single-tenant" ? allowedOrigins.includes(origin) : isAllowedLocalOrigin(origin));
    if (allowed) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
      reply.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
    }
    if (request.method === "OPTIONS") return reply.code(204).send();
  });
}

function parseAllowedOrigins(input?: string) {
  return (input ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function isAllowedLocalOrigin(origin: string) {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function describeApiApp(): string {
  return `${apiAppName} exposes Vela API routes`;
}

export function buildApiApp(options: BuildApiAppOptions): FastifyInstance {
  const app = Fastify({ logger: false });
  installCors(app, options.githubEnv);
  const storage = createSqliteStorage({ databasePath: options.databasePath });
  const eventBus = createTaskEventBus();
  storage.migrate();
  const appendStoredEvent = storage.appendEvent.bind(storage);
  storage.appendEvent = (event) => {
    const stored = appendStoredEvent(event);
    eventBus.emit(stored);
    return stored;
  };

  app.addHook("onClose", async () => storage.close());

  app.get("/api/runtime/status", async () => runtimeStatusForOptions(options));

  app.get("/api/workbench-target", async (_request, reply) => reply.redirect(workbenchShellHref(options)));

  app.post<{ Body: { requirement?: string } }>("/api/tasks", async (request, reply) => {
    const requirement = request.body.requirement?.trim();
    if (!requirement) return reply.code(400).send({ error: "requirement is required" });

    const runtimeError = await runtimeRequiredError(options);
    if (runtimeError) return reply.code(409).send(runtimeError);

    const now = new Date().toISOString();
    let task = storage.createTask({
      id: randomUUID(),
      title: titleFromRequirement(requirement),
      stage: "created",
      createdAt: now,
      updatedAt: now
    });
    appendEvent(storage, task.id, "message_received", "created", { requirement, message: requirement });

    const binding = bindRuntimeForTask(storage, options, task, requirement);
    if (binding && options.runtimeAdapter?.startPlanning) {
      const autoPrompt = options.exposeOpenCodeShell !== true;
      task = storage.updateTaskStage(task.id, "planning", new Date().toISOString());
      appendEvent(storage, task.id, "stage_transitioned", "planning", {
        reason: "opencode_planning_started",
        autoPrompt,
        shellPromptPrepared: !autoPrompt
      });
      void startPlanning(storage, options, task, requirement, binding, autoPrompt);
    }

    return reply.code(202).send({ task, runtime: publicRuntimeBinding(storage.getRuntimeBinding(task.id)) });
  });

  app.get("/api/tasks", async (request) => {
    const query = request.query as { view?: string; limit?: string; search?: string };
    const limit = query.limit ? Number(query.limit) : undefined;
    const options: { view: "active" | "archived"; limit?: number; search?: string } = {
      view: query.view === "archived" ? "archived" : "active",
      ...(Number.isFinite(limit) ? { limit } : {}),
      ...(query.search?.trim() ? { search: query.search.trim() } : {})
    };
    const tasks = storage.listTasks(options).map((task) => taskListItem(storage, task));
    return { tasks, total: storage.countTasks(options) };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    return { task: taskListItem(storage, task) };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/archive", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    return { task: storage.archiveTask(task.id, new Date().toISOString()) };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/unarchive", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    return { task: storage.unarchiveTask(task.id, new Date().toISOString()) };
  });

  app.delete("/api/tasks/archived", async () => {
    const archivedTotal = storage.countTasks("archived");
    const archivedTasks = archivedTotal > 0 ? storage.listTasks({ view: "archived", limit: archivedTotal }) : [];
    let deleted = 0;
    for (const task of archivedTasks) {
      const worktree = storage.getWorktreeForTask(task.id);
      if (storage.deleteArchivedTask(task.id)) {
        deleted += 1;
        try {
          options.cleanupDeletedTask?.({ taskId: task.id, worktreePath: worktree?.path });
        } catch {
          // best-effort: DB row is already removed; filesystem cleanup failure is non-fatal
        }
      }
    }
    return { deleted };
  });

  app.delete<{ Params: { id: string } }>("/api/tasks/:id", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    if (!task.archivedAt) {
      return reply.code(409).send({ error: "task must be archived before deletion", code: "TASK_NOT_ARCHIVED" });
    }
    const worktree = storage.getWorktreeForTask(task.id);
    storage.deleteArchivedTask(task.id);
    try {
      options.cleanupDeletedTask?.({ taskId: task.id, worktreePath: worktree?.path });
    } catch {
      // best-effort: DB row is already removed; filesystem cleanup failure is non-fatal
    }
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/events", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    return { events: storage.listEvents(task.id) };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/artifacts", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    return { artifacts: artifactsForTask(storage, task.id) };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/artifact-gates/sync", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    return syncArtifacts(storage, task, options);
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/artifact-gates", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    return artifactGatesForTask(storage, task.id);
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/artifact-workspace", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    return artifactWorkspaceForTask(storage, task);
  });

  app.put<{ Params: { id: string; key: string }; Body: { content?: string } }>("/api/tasks/:id/artifact-workspace/:key", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    const path = editableTaskArtifactPath(request.params.key);
    if (!path) return reply.code(404).send({ error: "artifact is not editable", key: request.params.key });
    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    writeWorkspaceArtifactText(binding.worktree.path, path, String(request.body?.content ?? ""));
    const synced = syncArtifacts(storage, task, options);
    return {
      schemaVersion: "vela.artifact_workspace_update.v1",
      taskId: task.id,
      key: request.params.key,
      path,
      task: synced.task
    };
  });

  app.get<{ Querystring: { taskId?: string } }>("/api/skills", async (request) => {
    const task = request.query.taskId ? getTaskOrRecoverFromWorktree(storage, options, request.query.taskId) : undefined;
    return skillLibraryForTask(storage, options, task);
  });

  app.put<{ Params: { slug: string }; Body: { content?: string } }>("/api/skills/custom/:slug", async (request, reply) => {
    const slug = sanitizeSkillSlug(request.params.slug, "custom-skill");
    const root = resolveDeliverySkillRoot(options);
    const targetPath = resolvePath(root, `${slug}.md`);
    if (!isSameOrInside(root, targetPath)) return reply.code(400).send({ error: "invalid skill target path" });
    mkdirSync(root, { recursive: true });
    writeFileSync(targetPath, String(request.body?.content ?? ""));
    return { schemaVersion: "vela.skill_update.v1", scope: "custom", slug, path: targetPath };
  });

  app.delete<{ Params: { slug: string } }>("/api/skills/custom/:slug", async (request, reply) => {
    const slug = sanitizeSkillSlug(request.params.slug, "custom-skill");
    const root = resolveDeliverySkillRoot(options);
    const targetPath = resolvePath(root, `${slug}.md`);
    if (!isSameOrInside(root, targetPath)) return reply.code(400).send({ error: "invalid skill target path" });
    if (!existsSync(targetPath)) return reply.code(404).send({ error: "skill not found", slug });
    unlinkSync(targetPath);
    return { schemaVersion: "vela.skill_delete.v1", scope: "custom", slug, path: targetPath, deleted: true };
  });

  app.put<{ Params: { id: string }; Body: { content?: string } }>("/api/tasks/:id/skill-proposal", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    const sourcePath = ".vela/skill-proposal.md";
    writeWorkspaceArtifactText(binding.worktree.path, sourcePath, String(request.body?.content ?? ""));
    return { schemaVersion: "vela.skill_draft_update.v1", taskId: task.id, path: sourcePath };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/snapshot", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    syncArtifacts(storage, task, options);
    return taskSnapshot(storage, options, storage.getTask(task.id) ?? task);
  });

  app.post<{ Params: { id: string }; Body: { message?: string } }>("/api/tasks/:id/messages", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const message = request.body.message?.trim();
    if (!message) return reply.code(400).send({ error: "message is required" });
    appendEvent(storage, task.id, "message_received", task.stage, { message, source: "user" });
    const binding = storage.getRuntimeBinding(task.id);
    if (binding && options.runtimeAdapter?.steer) {
      await options.runtimeAdapter.steer(binding, message, "deferred");
      return reply.code(202).send({ accepted: true, forwardedToExecution: true });
    }
    return reply.code(202).send({ accepted: true, forwardedToExecution: false });
  });
  app.post<{ Params: { id: string }; Body: { message?: string } }>("/api/tasks/:id/steer", async (request, reply) => {
    return app.inject({ method: "POST", url: `/api/tasks/${request.params.id}/messages`, payload: request.body }).then((response) => {
      reply.code(response.statusCode).headers(response.headers).send(response.body);
    });
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/execute-plan", async (request, reply) => acceptPilotPlanExecution(storage, options, request.params.id, reply));
  app.post<{ Params: { id: string } }>("/api/tasks/:id/plan/accept", async (request, reply) => acceptPilotPlanExecution(storage, options, request.params.id, reply));
  app.post<{ Params: { id: string } }>("/api/tasks/:id/run", async (request, reply) => acceptPilotPlanExecution(storage, options, request.params.id, reply));

  app.post<{ Params: { id: string }; Body: OpenCodeGlobalEvent }>("/api/tasks/:id/runtime-events", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    const validation = validateRuntimeEventBinding(binding, request.body);
    if (validation) return reply.code(409).send({ error: validation });
    const translated = translateOpenCodeEvent(request.body);
    const matchedQuestionRecord =
      translated.type === "question_replied" ? matchedStoredQuestionRequestRecord(storage, task.id, translated.questionId) : undefined;
    const matchedQuestion = matchedQuestionRecord ? storedQuestionRequest(matchedQuestionRecord) : undefined;
    const result = appendTranslatedOpenCodeEvent(storage, task, translated, matchedQuestionRecord);
    if (translated.type === "runtime_event" && translated.eventType === "runtime.session.error") {
      const message = typeof translated.payload.message === "string" ? translated.payload.message : "OpenCode session error";
      const reason = `opencode_session_error: ${message}`;
      finishCurrentExecutionRun(storage, task, "failed", reason);
      const repairedTask = storage.updateTaskStage(task.id, "needs_repair", new Date().toISOString());
      appendEvent(storage, task.id, "stage_transitioned", "needs_repair", { reason: "opencode_session_error", message });
      return reply.code(202).send({ accepted: true, action: "runtime_session_error", task: repairedTask });
    }
    if (translated.type === "question_replied") {
      const decision = velaPlanDecisionAnswer(matchedQuestion, translated.answers);
      if (decision === "execute_plan") {
        const synced = syncArtifacts(storage, task, options);
        const syncedTask = synced.task;
        if (syncedTask.stage !== "plan_ready" && syncedTask.stage !== "executing") {
          appendEvent(storage, task.id, "runtime_event", syncedTask.stage, {
            subtype: "plan_decision_ignored",
            reason: "plan_not_ready",
            questionId: translated.questionId
          });
          const repairedTask = storage.updateTaskStage(task.id, "needs_repair", new Date().toISOString());
          appendEvent(storage, task.id, "stage_transitioned", "needs_repair", { reason: "post_plan_decision_before_plan_ready" });
          return reply.code(202).send({ accepted: true, action: "pilot_plan_decision_ignored", task: repairedTask });
        }
        const started = await startPilotExecution(storage, options, task.id, reply);
        if (!started) return;
        return reply.code(202).send({ accepted: true, action: "pilot_execute_plan", task: started.task, executionRunId: started.executionRunId });
      }
      if (decision === "request_review") {
        const synced = syncArtifacts(storage, task, options);
        appendEvent(storage, task.id, "runtime_event", synced.task.stage, {
          subtype: "plan_review_requested",
          questionId: translated.questionId,
          mode: "pilot_subagent_review"
        });
        return reply.code(202).send({ accepted: true, action: "pilot_request_plan_review", task: synced.task });
      }
      if (decision === "revise_plan") {
        appendEvent(storage, task.id, "runtime_event", task.stage, {
          subtype: "plan_revision_requested",
          questionId: translated.questionId
        });
        return reply.code(202).send({ accepted: true, action: "pilot_revise_plan", task });
      }
    }
    return reply.code(202).send({ accepted: true, permissionId: result.permissionId, questionId: result.questionId });
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/permissions", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const binding = storage.getRuntimeBinding(task.id);
    const pending = binding && options.runtimeAdapter?.listPermissions ? await options.runtimeAdapter.listPermissions(binding) : [];
    return { permissions: pending };
  });

  app.post<{ Params: { id: string; permissionId: string }; Body: RuntimePermissionReply }>(
    "/api/tasks/:id/permissions/:permissionId/respond",
    async (request, reply) => {
      const task = storage.getTask(request.params.id);
      if (!task) return taskNotFound(reply);
      const binding = storage.getRuntimeBinding(task.id);
      if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
      const record = matchedStoredPermissionRequestRecord(storage, task.id, request.params.permissionId);
      let runtimeResponded = false;
      let stale = false;
      let runtimeError: string | undefined;
      try {
        await options.runtimeAdapter?.respondPermission(binding, request.params.permissionId, request.body);
        runtimeResponded = true;
      } catch (error) {
        runtimeError = formatUnknownError(error);
        appendEvent(storage, task.id, "runtime_event", task.stage, {
          subtype: "permission_reply_failed",
          permissionId: request.params.permissionId,
          error: runtimeError
        });
        if (!isStalePermissionNotFoundError(error)) {
          return reply.code(502).send({ error: runtimeError, code: "PERMISSION_REPLY_FAILED" });
        }
        stale = true;
      }
      resolveStoredPermissionRequest(storage, record, {
        status: request.body.reply === "reject" ? "rejected" : "approved",
        response: request.body.reply
      });
      appendEvent(storage, task.id, "permission_resolved", task.stage, {
        permissionId: request.params.permissionId,
        reply: request.body.reply,
        runtimeResponded,
        stale,
        ...(runtimeError ? { runtimeError } : {})
      });
      return { accepted: true, runtimeResponded, ...(stale ? { stale } : {}), ...(runtimeError ? { runtimeError } : {}) };
    }
  );

  app.get<{ Params: { id: string } }>("/api/tasks/:id/questions", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const binding = storage.getRuntimeBinding(task.id);
    const pending = binding && options.runtimeAdapter?.listQuestions ? await options.runtimeAdapter.listQuestions(binding) : [];
    return { questions: pending };
  });

  app.post<{ Params: { id: string; questionId: string }; Body: { answers?: string[][] } }>(
    "/api/tasks/:id/questions/:questionId/respond",
    async (request, reply) => {
      const task = storage.getTask(request.params.id);
      if (!task) return taskNotFound(reply);
      const binding = storage.getRuntimeBinding(task.id);
      if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
      const pendingQuestions = options.runtimeAdapter?.listQuestions ? await options.runtimeAdapter.listQuestions(binding) : [];
      const pendingQuestion = pendingQuestions.find((item) => item.id === request.params.questionId);
      const decision = velaPlanDecisionAnswer(pendingQuestion, request.body.answers ?? []);
      await options.runtimeAdapter?.respondQuestion?.(binding, request.params.questionId, request.body.answers ?? []);
      resolveStoredQuestionReply(storage, matchedStoredQuestionRequestRecord(storage, task.id, request.params.questionId), request.body.answers ?? []);
      if (decision === "execute_plan") {
        const started = await startPilotExecution(storage, options, task.id, reply);
        if (!started) return;
        return reply.code(202).send({ accepted: true, action: "pilot_execute_plan", task: started.task, executionRunId: started.executionRunId });
      }
      if (decision === "request_review") {
        appendEvent(storage, task.id, "runtime_event", task.stage, {
          subtype: "plan_review_requested",
          questionId: request.params.questionId,
          mode: "pilot_subagent_review"
        });
        return { accepted: true, action: "pilot_request_plan_review", task };
      }
      return { accepted: true };
    }
  );

  app.post<{ Params: { id: string; questionId: string } }>("/api/tasks/:id/questions/:questionId/reject", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    let runtimeRejected = false;
    let runtimeError: string | undefined;
    try {
      if (options.runtimeAdapter?.rejectQuestion) {
        await options.runtimeAdapter.rejectQuestion(binding, request.params.questionId);
        runtimeRejected = true;
      }
    } catch (error) {
      runtimeError = formatUnknownError(error);
      appendEvent(storage, task.id, "runtime_event", task.stage, {
        subtype: "question_reject_failed",
        questionId: request.params.questionId,
        message: runtimeError
      });
    }
    resolveStoredQuestionReject(storage, matchedStoredQuestionRequestRecord(storage, task.id, request.params.questionId));
    return { accepted: true, runtimeRejected, ...(runtimeError ? { runtimeError } : {}) };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/abort", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const binding = storage.getRuntimeBinding(task.id);
    if (binding) await options.runtimeAdapter?.abort(binding);
    const updated = storage.updateTaskStage(task.id, "cancelled", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "cancelled", { reason: "user_abort" });
    return { task: updated };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/diff", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_summary");
    return { files: change?.filesChanged.map((file) => file.path) ?? [], unifiedDiff: change?.patch ?? "" };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/shell-target", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) return taskNotFound(reply);
    return taskShellTarget(storage, options, task);
  });

  app.post<{ Params: { id: string }; Body: { slug?: string } }>("/api/tasks/:id/skill-proposals/promote", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    const synced = syncArtifacts(storage, task, options);
    const currentTask = synced.task;
    if (currentTask.stage !== "pr_ready" && currentTask.stage !== "pr_created") {
      return reply.code(409).send({ error: "task is not ready for skill promotion", task: currentTask });
    }
    const binding = storage.getRuntimeBinding(currentTask.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    const sourcePath = ".vela/skill-proposal.md";
    const content = readWorkspaceArtifactText(binding.worktree.path, sourcePath);
    if (!content?.trim()) return reply.code(404).send({ error: "skill proposal is missing", sourcePath });

    const title = firstMarkdownHeading(content) ?? currentTask.title;
    const slug = sanitizeSkillSlug(request.body?.slug ?? title, currentTask.id);
    const root = resolveDeliverySkillRoot(options);
    const targetPath = resolvePath(root, `${slug}.md`);
    if (!isSameOrInside(root, targetPath)) return reply.code(400).send({ error: "invalid skill target path" });
    mkdirSync(root, { recursive: true });
    writeFileSync(targetPath, content);
    appendEvent(storage, currentTask.id, "skill_proposal_promoted", currentTask.stage, {
      sourcePath,
      path: targetPath,
      slug,
      title
    });

    return {
      promoted: true,
      skill: {
        sourcePath,
        path: targetPath,
        slug,
        title
      }
    };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/pr/repair", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    const synced = syncArtifacts(storage, task, options);
    const currentTask = synced.task;
    const snapshot = taskSnapshot(storage, options, currentTask);
    if (!snapshot.controls.canRepairPr) {
      return reply.code(409).send({ error: "task is not in a repairable PR delivery state", task: currentTask });
    }
    const binding = storage.getRuntimeBinding(currentTask.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    if (!options.runtimeAdapter?.steer) return reply.code(409).send({ error: "task session is not bound", code: "TASK_SESSION_NOT_BOUND" });
    const started = startPrRepairExecution(storage, currentTask, binding);
    const message = prRepairPrompt(snapshot.prReadyGate);
    await options.runtimeAdapter.steer(started.binding, message, "deferred");
    appendEvent(storage, currentTask.id, "message_received", started.task.stage, { message, source: "vela_pr_repair" });
    return reply.code(202).send({ accepted: true, forwardedToExecution: true, task: started.task, executionRunId: started.executionRunId });
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/repair", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    const synced = syncArtifacts(storage, task, options);
    const currentTask = synced.task;
    const snapshot = taskSnapshot(storage, options, currentTask);
    if (!snapshot.controls.canRepairTask || !snapshot.repair) {
      return reply.code(409).send({ error: "task is not in a repairable state", task: currentTask });
    }
    const binding = storage.getRuntimeBinding(currentTask.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    if (!options.runtimeAdapter?.steer) return reply.code(409).send({ error: "task session is not bound", code: "TASK_SESSION_NOT_BOUND" });
    const started = startTaskRepairExecution(storage, currentTask, binding, snapshot.repair.reason);
    const message = taskRepairPrompt(snapshot.repair, snapshot.prReadyGate);
    await options.runtimeAdapter.steer(started.binding, message, "deferred");
    appendEvent(storage, currentTask.id, "message_received", started.task.stage, { message, source: "vela_task_repair" });
    return reply.code(202).send({ accepted: true, forwardedToExecution: true, task: started.task, executionRunId: started.executionRunId });
  });

  app.post<{ Params: { id: string }; Body: CreatePrRequest }>("/api/tasks/:id/pr", async (request, reply) => {
    const task = getTaskOrRecoverFromWorktree(storage, options, request.params.id);
    if (!task) return taskNotFound(reply);
    const synced = syncArtifacts(storage, task, options);
    const currentTask = synced.task;
    const existing = latestArtifactPayload<PrArtifact>(storage, currentTask.id, "pr_artifact");
    if (existing) return { pr: existing };
    if (currentTask.stage !== "pr_ready" && currentTask.stage !== "pr_created") {
      const snapshot = taskSnapshot(storage, options, currentTask);
      const repairReason = latestRepairReason(storage.listEvents(currentTask.id));
      const code =
        repairReason === "plugin_verification_failed"
          ? "TASK_VERIFICATION_FAILED"
          : currentTask.stage === "needs_repair" && snapshot.controls.canRepairPr
            ? "PR_READY_GATE_FAILED"
            : "TASK_NOT_PR_READY";
      return reply.code(409).send({
        error: "task is not ready for PR",
        code,
        task: currentTask,
        prReadyGate: snapshot.prReadyGate
      });
    }
    const snapshot = taskSnapshot(storage, options, currentTask);
    if (!snapshot.controls.canCreatePr) {
      const updated = storage.updateTaskStage(currentTask.id, "needs_repair", new Date().toISOString());
      appendEvent(storage, currentTask.id, "stage_transitioned", "needs_repair", {
        reason: "pr_ready_gate_failed_before_pr",
        gateReasons: snapshot.prReadyGate.reasons
      });
      return reply.code(409).send({ error: "task is not ready for PR", code: "PR_READY_GATE_FAILED", task: updated, prReadyGate: snapshot.prReadyGate });
    }
    const binding = storage.getRuntimeBinding(currentTask.id);
    if (!binding) return reply.code(409).send({ error: "task has no runtime binding" });
    if (hasFailedPluginVerificationStatus(binding.worktree.path)) {
      const updated = storage.updateTaskStage(currentTask.id, "needs_repair", new Date().toISOString());
      appendEvent(storage, currentTask.id, "stage_transitioned", "needs_repair", { reason: "plugin_verification_failed_before_pr" });
      return reply.code(409).send({ error: "task verification failed", code: "TASK_VERIFICATION_FAILED", task: updated });
    }
    const handoff = latestArtifactPayload<PrHandoffArtifact>(storage, currentTask.id, "pr_handoff");
    const handoffFailure = prHandoffVerificationFailureReason(handoff);
    if (handoffFailure) {
      const updated = storage.updateTaskStage(currentTask.id, "needs_repair", new Date().toISOString());
      appendEvent(storage, currentTask.id, "stage_transitioned", "needs_repair", { reason: "pr_handoff_verification_failed_before_pr", detail: handoffFailure });
      return reply.code(409).send({ error: "task verification failed", code: "TASK_VERIFICATION_FAILED", task: updated });
    }
    if (!options.createPr) return reply.code(501).send({ error: "PR provider is not configured", code: "PR_PROVIDER_NOT_CONFIGURED" });
    const prRequest = {
      ...request.body,
      ...(request.body.title || !handoff ? {} : { title: prHandoffPublicTitle(handoff) }),
      ...(request.body.body || !handoff ? {} : { body: prHandoffPublicBody(handoff) }),
      ...(request.body.headBranch ? {} : { headBranch: handoff?.headBranch }),
      ...(request.body.baseBranch ? {} : { baseBranch: handoff?.baseBranch })
    };
    try {
      const pr = await options.createPr({
        task: currentTask,
        binding,
        prHandoff: handoff,
        changeArtifact: latestArtifactPayload<ChangeArtifact>(storage, currentTask.id, "change_summary") ?? emptyChangeArtifact(binding.worktree.baseSha),
        verifyReport: latestArtifactPayload<VerifyReport>(storage, currentTask.id, "verify_report") ?? emptyVerifyReport(binding.worktree.path),
        request: prRequest
      });
      storage.saveArtifact({ taskId: currentTask.id, kind: "pr_artifact", payload: pr });
      const updated = storage.updateTaskStage(currentTask.id, "pr_created", new Date().toISOString());
      appendEvent(storage, currentTask.id, "pr_created", updated.stage, pr);
      return { pr, task: updated };
    } catch (error) {
      return reply.code(502).send({ error: formatUnknownError(error), code: "PR_CREATE_FAILED" });
    }
  });

  return app;
}

async function runtimeRequiredError(options: BuildApiAppOptions) {
  if (!options.requireRuntime) return null;
  const status = options.runtimeStatus;
  if (status?.ready === false) {
    const failedChecks = Object.entries(status.checks ?? {})
      .filter(([, check]) => !check.ok)
      .map(([name]) => name);
    const details = status.missing.length > 0 ? status.missing.join(", ") : failedChecks.join(", ");
    return {
      code: "RUNTIME_NOT_CONFIGURED",
      error: `Runtime-required mode is not ready.${details ? ` Missing or failed: ${details}` : ""}`
    };
  }
  if (!options.bindRuntime) return { code: "RUNTIME_NOT_CONFIGURED", error: "Runtime-required mode needs VELA_SANDBOX_REPO_PATH." };
  if (!options.runtimeAdapter) return { code: "RUNTIME_NOT_CONFIGURED", error: "Runtime-required mode needs VELA_OPENCODE_SERVER_URL." };
  return null;
}
async function runtimeStatusForOptions(options: BuildApiAppOptions): Promise<RuntimeStatusReport> {
  if (options.runtimeStatus) return options.runtimeStatus;
  const env = options.githubEnv ?? process.env;
  const requireRuntime = options.requireRuntime === true;
  const sandboxRepoPath = env.VELA_SANDBOX_REPO_PATH?.trim();
  const opencodeServerUrl = env.VELA_OPENCODE_SERVER_URL?.trim();
  const opencodeServerPublicUrl = env.VELA_OPENCODE_SERVER_PUBLIC_URL?.trim();
  const taskWorktreeRoot = env.VELA_WORKTREE_ROOT?.trim() || DEFAULT_VELA_TASK_WORKTREE_ROOT;
  const taskArtifactRoot = env.VELA_TASK_ARTIFACT_ROOT?.trim() || DEFAULT_VELA_TASK_ARTIFACT_ROOT;
  const opencodeProfileRoot = env.VELA_OPENCODE_PROFILE_ROOT?.trim() || DEFAULT_VELA_OPENCODE_PROFILE_ROOT;
  const liveRunRoot = env.VELA_LIVE_RUN_ROOT?.trim();
  const velaRuntimeRoot = options.databasePath && options.databasePath !== ":memory:" ? dirname(resolvePath(options.databasePath)) : undefined;
  const missing = [
    ...(requireRuntime && !sandboxRepoPath ? ["VELA_SANDBOX_REPO_PATH"] : []),
    ...(requireRuntime && !opencodeServerUrl ? ["VELA_OPENCODE_SERVER_URL"] : [])
  ];
  const isFullRuntime = !(missing.length > 0) && sandboxRepoPath && opencodeServerUrl;

  const report: RuntimeStatusReport = {
    mode: missing.length > 0 ? "misconfigured" : isFullRuntime ? "full_runtime" : "chat_only",
    requireRuntime,
    sandboxRepoConfigured: Boolean(sandboxRepoPath),
    opencodeServerConfigured: Boolean(opencodeServerUrl),
    runtimeAdapterConfigured: Boolean(options.runtimeAdapter || opencodeServerUrl),
    ...(sandboxRepoPath ? { sandboxRepoPath } : {}),
    worktreeRoot: taskWorktreeRoot,
    taskWorktreeRoot,
    taskArtifactRoot,
    opencodeProfileRoot,
    ...(velaRuntimeRoot ? { velaRuntimeRoot } : {}),
    ...(liveRunRoot ? { liveRunRoot } : {}),
    ...(opencodeServerUrl ? { opencodeServerUrl } : {}),
    ...(opencodeServerPublicUrl ? { opencodeServerPublicUrl } : {}),
    missing
  };

  if (isFullRuntime) {
    const webPort = env.VELA_WEB_PORT?.trim() || "5173";
    const webUrl = `http://127.0.0.1:${webPort}/health`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const resp = await fetch(webUrl, { signal: controller.signal });
      clearTimeout(timeout);
      report.webReachable = resp.ok;
      if (!resp.ok) report.webProbeError = `web health returned ${resp.status}`;
    } catch (e: unknown) {
      report.webReachable = false;
      report.webProbeError = e instanceof Error ? e.message : String(e);
    }
  }

  return report;
}

async function startPlanning(
  storage: SqliteStorage,
  options: BuildApiAppOptions,
  task: Task,
  requirement: string,
  binding: TaskRuntimeBinding,
  autoPrompt = true
) {
  try {
    const result = await options.runtimeAdapter?.startPlanning?.(binding, { task, requirement, autoPrompt });
    if (result?.primarySessionRef) {
      storage.updateRuntimeBinding(task.id, {
        runtime: { ...binding.runtime, status: "ready", primarySessionRef: result.primarySessionRef },
        updatedAt: new Date().toISOString()
      });
    }
  } catch (error) {
    const failed = storage.updateTaskStage(task.id, "failed", new Date().toISOString());
    appendEvent(storage, task.id, "error", failed.stage, { code: "opencode_planning_failed", message: formatUnknownError(error) });
  }
}

function bindRuntimeForTask(storage: SqliteStorage, options: BuildApiAppOptions, task: Task, requirement: string) {
  const existing = storage.getRuntimeBinding(task.id);
  if (existing) return existing;
  const binding = options.bindRuntime?.({ task, requirement, now: new Date().toISOString() });
  return binding ? storage.createRuntimeBinding(binding) : undefined;
}

function getTaskOrRecoverFromWorktree(storage: SqliteStorage, options: BuildApiAppOptions, taskId: string): Task | undefined {
  const existing = storage.getTask(taskId);
  if (existing) return existing;

  const worktreePath = recoverableWorktreePath(options, taskId);
  if (!worktreePath) return undefined;
  const agentModeText = readWorkspaceArtifactText(worktreePath, ".vela/agent-mode.json");
  if (agentModeText) {
    try {
      const agentMode = JSON.parse(agentModeText) as { taskId?: unknown };
      if (typeof agentMode.taskId === "string" && agentMode.taskId !== taskId) return undefined;
    } catch {
      return undefined;
    }
  }

  const planText = readWorkspaceArtifactText(worktreePath, ".vela/plan.md");
  const prText = readWorkspaceArtifactText(worktreePath, ".vela/pr.md");
  if (!planText?.trim() && !prText?.trim()) return undefined;

  const now = new Date().toISOString();
  const head = runGitCommand(worktreePath, ["rev-parse", "HEAD"], options).trim();
  const task = storage.createTask({
    id: taskId,
    title: firstMarkdownHeading(planText ?? prText ?? "") ?? `Vela task ${taskId.slice(0, 8)}`,
    stage: "verified",
    createdAt: now,
    updatedAt: now
  });
  storage.createRuntimeBinding({
    schemaVersion: "vela.runtime_binding.v1",
    id: `runtime-${taskId}`,
    taskId,
    worktree: {
      id: `worktree-${taskId}`,
      path: worktreePath,
      branch: recoverWorktreeBranch(worktreePath, options, taskId),
      baseSha: recoverWorktreeBaseSha(worktreePath, options, head, taskId)
    },
    runtime: {
      kind: "opencode",
      status: "completed",
      ownership: "attached",
      primarySessionRef: {
        provider: "opencode",
        rawId: `recovered-${taskId}`,
        ...(options.runtimeStatus?.opencodeServerUrl ? { serverUrl: options.runtimeStatus.opencodeServerUrl } : {})
      }
    },
    createdAt: now,
    updatedAt: now
  });
  appendEvent(storage, task.id, "stage_transitioned", task.stage, { reason: "recovered_from_worktree_artifacts", worktreePath });
  return task;
}

function recoverableWorktreePath(options: BuildApiAppOptions, taskId: string): string | undefined {
  for (const root of candidateWorktreeRoots(options)) {
    for (const candidate of [resolvePath(root, taskId), resolvePath(root, taskId, "worktree")]) {
      if (existsSync(candidate) && (existsSync(resolvePath(candidate, ".vela", "pr.md")) || existsSync(resolvePath(candidate, ".vela", "plan.md")))) {
        return candidate;
      }
    }
  }
  return undefined;
}

function candidateWorktreeRoots(options: BuildApiAppOptions): string[] {
  const roots = new Set<string>();
  const configured = options.runtimeStatus?.taskWorktreeRoot?.trim() ?? options.runtimeStatus?.worktreeRoot?.trim();
  if (configured) {
    roots.add(isAbsolute(configured) ? configured : resolvePath(process.cwd(), configured));
    const projectRoot = projectRootFromDatabasePath(options.databasePath);
    if (projectRoot) roots.add(resolvePath(projectRoot, configured));
  }
  const projectRoot = projectRootFromDatabasePath(options.databasePath);
  if (projectRoot) {
    roots.add(resolvePath(projectRoot, DEFAULT_VELA_TASK_WORKTREE_ROOT));
    roots.add(resolvePath(projectRoot, ".vela", "tasks"));
  }
  return Array.from(roots);
}

function projectRootFromDatabasePath(databasePath: string): string | undefined {
  if (!databasePath || databasePath === ":memory:") return undefined;
  const absolute = resolvePath(databasePath);
  return dirname(dirname(dirname(absolute)));
}

function resolveDeliverySkillRoot(options: BuildApiAppOptions): string {
  const configured = options.deliverySkillRoot?.trim() || options.githubEnv?.VELA_DELIVERY_SKILL_ROOT?.trim() || process.env.VELA_DELIVERY_SKILL_ROOT?.trim();
  if (configured) return isAbsolute(configured) ? resolvePath(configured) : resolvePath(process.cwd(), configured);
  const projectRoot = projectRootFromDatabasePath(options.databasePath);
  return projectRoot ? resolvePath(projectRoot, "delivery-skills") : resolvePath(process.cwd(), "delivery-skills");
}

function sanitizeSkillSlug(value: string, taskId: string): string {
  const slug = value
    .normalize("NFKC")
    .trim()
    .replace(/[\\/]+/g, "-")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/[-_]{2,}/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80);
  return slug || `skill-${taskId.slice(0, 8)}`;
}

function recoverWorktreeBranch(worktreePath: string, options: BuildApiAppOptions, taskId: string): string {
  return runGitCommand(worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"], options).trim() || `vela/${taskId}`;
}

function recoverWorktreeBaseSha(worktreePath: string, options: BuildApiAppOptions, head: string, taskId: string): string {
  for (const ref of ["origin/main", "main", "upstream/main"]) {
    const base = runGitCommand(worktreePath, ["merge-base", "HEAD", ref], options).trim();
    if (base && base !== head) return base;
  }
  const parent = runGitCommand(worktreePath, ["rev-parse", "HEAD^"], options).trim();
  return parent && parent !== head ? parent : `recovered-base-${taskId}`;
}

function syncPlanArtifact(storage: SqliteStorage, task: Task) {
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding) return { synced: false, task };
  const workspace = buildVelaArtifactWorkspace(task.id);
  const content = readWorkspaceArtifactText(binding.worktree.path, workspace.files.plan);
  if (!content?.trim()) return { synced: false, task };
  const ready = content.includes(VELA_PLAN_READY_MARKER);
  if (!ready) return { synced: false, task };
  const plan: VelaPlanArtifact = {
    schemaVersion: "vela.plan.v1",
    taskId: task.id,
    path: workspace.files.plan,
    ready,
    content,
    goal: firstMarkdownHeading(content) ?? task.title,
    blockers: extractListUnderHeading(content, /blocker|待确认|问题/i),
    verifyCommands: extractVerifyCommands(content)
  };
  const current = latestArtifactPayload<VelaPlanArtifact>(storage, task.id, "plan");
  if (current?.content !== content) {
    const saved = storage.saveArtifact({ taskId: task.id, kind: "plan", path: workspace.files.plan, payload: plan });
    appendEvent(storage, task.id, "artifact_recorded", task.stage, { artifactId: saved.record.id, kind: "plan", path: workspace.files.plan });
  }
  const latest = storage.getTask(task.id) ?? task;
  if (["created", "planning", "waiting_question"].includes(latest.stage)) {
    const updated = storage.updateTaskStage(task.id, "plan_ready", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "plan_ready", { reason: "plan_workspace_synced" });
    return { synced: true, task: updated };
  }
  if (latest.stage === "needs_repair" && latestRepairReason(storage.listEvents(task.id)) === "post_plan_decision_before_plan_ready") {
    const updated = storage.updateTaskStage(task.id, "plan_ready", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "plan_ready", { reason: "post_plan_repair_resolved" });
    return { synced: true, task: updated };
  }
  return { synced: true, task: latest };
}

function syncArtifacts(storage: SqliteStorage, task: Task, options: BuildApiAppOptions) {
  syncStoredQuestionRepliesFromEvents(storage, task);
  const invalidRuntime = syncExecutionWithoutOpenCodeSession(storage, task);
  if (invalidRuntime.synced) return { synced: true, task: invalidRuntime.task };
  const planSynced = syncPlanArtifact(storage, task);
  const latestTask = planSynced.task;
  const failedVerification = syncFailedPluginVerificationStatus(storage, latestTask);
  if (failedVerification.synced) return { synced: true, task: failedVerification.task };
  const prSynced = syncPrHandoffArtifact(storage, latestTask, options);
  const failedHandoffVerification = syncFailedPrHandoffVerificationStatus(storage, prSynced.task);
  if (failedHandoffVerification.synced) return { synced: true, task: failedHandoffVerification.task };
  const prReadyRegression = syncPrReadyGateRegression(storage, failedHandoffVerification.task, options);
  if (prReadyRegression.synced) return { synced: true, task: prReadyRegression.task };
  const promoted = promotePrReadyWhenArtifactsComplete(storage, failedHandoffVerification.task, options);
  if (promoted.synced) return { synced: true, task: promoted.task };
  const incompletePrDelivery = syncIncompletePrDeliveryAttempt(storage, promoted.task, options);
  if (incompletePrDelivery.synced) return { synced: true, task: incompletePrDelivery.task };
  return { synced: planSynced.synced || prSynced.synced || promoted.synced, task: promoted.task };
}

function syncExecutionWithoutOpenCodeSession(storage: SqliteStorage, task: Task) {
  if (task.stage !== "executing") return { synced: false, task };
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding || isOpenCodeSessionId(binding.runtime.primarySessionRef.rawId)) return { synced: false, task };

  const updated = storage.updateTaskStage(task.id, "failed", new Date().toISOString());
  finishCurrentExecutionRun(storage, updated, "failed", "execution_without_session");
  const runtimeWithoutRun = { ...binding.runtime };
  delete runtimeWithoutRun.currentExecutionRunId;
  storage.updateRuntimeBinding(task.id, {
    runtime: { ...runtimeWithoutRun, status: "ready" },
    updatedAt: new Date().toISOString()
  });
  appendEvent(storage, task.id, "stage_transitioned", "failed", { reason: "execution_without_session" });
  return { synced: true, task: updated };
}

function syncFailedPluginVerificationStatus(storage: SqliteStorage, task: Task) {
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding || !hasFailedPluginVerificationStatus(binding.worktree.path)) return { synced: false, task };
  if (["executing", "verifying"].includes(task.stage) && hasRunningExecutionRun(storage, task)) return { synced: false, task };
  if (!["executing", "verifying", "verified", "pr_ready"].includes(task.stage)) return { synced: false, task };
  if (task.stage === "needs_repair") return { synced: false, task };
  const updated = storage.updateTaskStage(task.id, "needs_repair", new Date().toISOString());
  finishCurrentExecutionRun(storage, updated, "failed", "plugin_verification_failed");
  appendEvent(storage, task.id, "stage_transitioned", "needs_repair", { reason: "plugin_verification_failed" });
  return { synced: true, task: updated };
}

function hasRunningExecutionRun(storage: SqliteStorage, task: Task) {
  const binding = storage.getRuntimeBinding(task.id);
  const runs = storage.listExecutionRuns(task.id);
  if (binding?.runtime.currentExecutionRunId) {
    return runs.find((item) => item.id === binding.runtime.currentExecutionRunId)?.status === "running";
  }
  return runs.some((item) => item.status === "running");
}

function syncFailedPrHandoffVerificationStatus(storage: SqliteStorage, task: Task) {
  const handoff = latestArtifactPayload<PrHandoffArtifact>(storage, task.id, "pr_handoff");
  const reason = prHandoffVerificationFailureReason(handoff);
  if (!reason) return { synced: false, task };
  if (!["planning", "plan_ready", "executing", "verifying", "verified", "pr_ready"].includes(task.stage)) return { synced: false, task };
  const updated = storage.updateTaskStage(task.id, "needs_repair", new Date().toISOString());
  finishCurrentExecutionRun(storage, updated, "failed", "pr_handoff_verification_failed");
  appendEvent(storage, task.id, "stage_transitioned", "needs_repair", { reason: "pr_handoff_verification_failed", detail: reason });
  return { synced: true, task: updated };
}

function syncPrHandoffArtifact(storage: SqliteStorage, task: Task, options: BuildApiAppOptions) {
  if (task.stage === "pr_ready" || task.stage === "pr_created") return { synced: false, task };
  if (requiresExplicitPrRepair(storage, task)) return { synced: false, task };
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding) return { synced: false, task };
  const workspace = buildVelaArtifactWorkspace(task.id);
  const content = readWorkspaceArtifactText(binding.worktree.path, workspace.files.pr);
  if (!content?.trim()) return { synced: false, task };
  const verify = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  const commitSha = currentWorktreeHeadAfterBase(binding, options);
  if (!commitSha) return { synced: false, task };
  const handoff = parsePrHandoff(task, content, binding.worktree.branch, commitSha, verify);
  if (!handoff) return { synced: false, task };
  const current = latestArtifactPayload<PrHandoffArtifact>(storage, task.id, "pr_handoff");
  if (
    current &&
    prHandoffPublicTitle(current) === prHandoffPublicTitle(handoff) &&
    prHandoffPublicBody(current) === prHandoffPublicBody(handoff) &&
    prHandoffSourceMarkdown(current) === prHandoffSourceMarkdown(handoff) &&
    current.commitSha === handoff.commitSha &&
    current.verificationSummary === handoff.verificationSummary
  ) {
    return { synced: false, task };
  }
  const saved = storage.saveArtifact({ taskId: task.id, kind: "pr_handoff", path: workspace.files.pr, payload: handoff });
  appendEvent(storage, task.id, "artifact_recorded", task.stage, { artifactId: saved.record.id, kind: "pr_handoff", path: workspace.files.pr });
  return { synced: true, task };
}

function syncPrReadyGateRegression(storage: SqliteStorage, task: Task, options: BuildApiAppOptions) {
  if (task.stage !== "pr_ready") return { synced: false, task };
  const binding = storage.getRuntimeBinding(task.id);
  const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_summary");
  const verify = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  const handoff = latestArtifactPayload<PrHandoffArtifact>(storage, task.id, "pr_handoff");
  const gate = prReadyGateForTask(storage, task, options, {
    binding,
    prHandoff: handoff,
    verify,
    change,
    failedPluginVerification: Boolean(binding && hasFailedPluginVerificationStatus(binding.worktree.path)),
    failedPrHandoffVerification: Boolean(prHandoffVerificationFailureReason(handoff)),
    hasVerificationEvidence: verify?.status === "passed" || (binding ? hasPassedPluginVerificationStatus(binding.worktree.path) : false)
  });
  if (gate.ready) return { synced: false, task };
  const updated = storage.updateTaskStage(task.id, "needs_repair", new Date().toISOString());
  finishCurrentExecutionRun(storage, updated, "failed", "pr_ready_gate_regressed");
  appendEvent(storage, task.id, "stage_transitioned", "needs_repair", {
    reason: "pr_ready_gate_regressed",
    gateReasons: gate.reasons
  });
  return { synced: true, task: updated };
}

function requiresExplicitPrRepair(storage: SqliteStorage, task: Task) {
  if (task.stage !== "needs_repair") return false;
  const reason = latestRepairReason(storage.listEvents(task.id));
  return reason === "pr_ready_gate_regressed" || reason === "pr_ready_gate_failed_before_pr";
}

function promotePrReadyWhenArtifactsComplete(storage: SqliteStorage, task: Task, options: BuildApiAppOptions) {
  if (!["planning", "plan_ready", "executing", "verifying", "verified", "needs_repair"].includes(task.stage)) return { synced: false, task };
  if (requiresExplicitPrRepair(storage, task)) return { synced: false, task };
  if (hasPendingRuntimeInteraction(storage, task)) return { synced: false, task };
  const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_summary");
  const verify = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  const handoff = latestArtifactPayload<PrHandoffArtifact>(storage, task.id, "pr_handoff");
  if (prHandoffVerificationFailureReason(handoff)) return { synced: false, task };
  const binding = storage.getRuntimeBinding(task.id);
  if (binding && hasFailedPluginVerificationStatus(binding.worktree.path)) return { synced: false, task };
  const commitSha = binding ? currentWorktreeHeadAfterBase(binding, options) : undefined;
  const hasVerificationEvidence = verify?.status === "passed" || (binding ? hasPassedPluginVerificationStatus(binding.worktree.path) : false);
  const hasStructuredExecutionEvidence = Boolean(change && verify?.status === "passed");
  const hasManualShellHandoffEvidence = Boolean(handoff && commitSha && handoff.commitSha === commitSha && hasVerificationEvidence);
  if (!hasStructuredExecutionEvidence && !hasManualShellHandoffEvidence) return { synced: false, task };
  if (!binding || !handoff || !commitSha || handoff.commitSha !== commitSha) return { synced: false, task };
  const testEvidence = trackedTestEvidenceForTask(binding, options, change, handoff);
  if (testEvidence.required && testEvidence.testFiles.length === 0 && !testEvidence.noTestWaiver) return { synced: false, task };
  const updated = storage.updateTaskStage(task.id, "pr_ready", new Date().toISOString());
  finishCurrentExecutionRun(storage, updated, "completed", "pr_handoff_artifacts_ready");
  appendEvent(storage, task.id, "stage_transitioned", "pr_ready", { reason: "pr_handoff_artifacts_ready" });
  return { synced: true, task: updated };
}

function syncIncompletePrDeliveryAttempt(storage: SqliteStorage, task: Task, options: BuildApiAppOptions) {
  if (!["executing", "verifying", "verified"].includes(task.stage)) return { synced: false, task };
  const handoff = latestArtifactPayload<PrHandoffArtifact>(storage, task.id, "pr_handoff");
  if (!handoff) return { synced: false, task };
  const binding = storage.getRuntimeBinding(task.id);
  const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_summary");
  const verify = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  const gate = prReadyGateForTask(storage, task, options, {
    binding,
    prHandoff: handoff,
    verify,
    change,
    failedPluginVerification: Boolean(binding && hasFailedPluginVerificationStatus(binding.worktree.path)),
    failedPrHandoffVerification: Boolean(prHandoffVerificationFailureReason(handoff)),
    hasVerificationEvidence: verify?.status === "passed" || (binding ? hasPassedPluginVerificationStatus(binding.worktree.path) : false)
  });
  if (gate.ready) return { synced: false, task };
  const updated = storage.updateTaskStage(task.id, "needs_repair", new Date().toISOString());
  finishCurrentExecutionRun(storage, updated, "failed", "pr_delivery_gate_failed");
  appendEvent(storage, task.id, "stage_transitioned", "needs_repair", {
    reason: "pr_delivery_gate_failed",
    gateReasons: gate.reasons
  });
  return { synced: true, task: updated };
}

function hasPendingRuntimeInteraction(storage: SqliteStorage, task: Task) {
  return (
    storage.listQuestionRequests(task.id).some((item) => item.status === "pending") ||
    storage.listPermissionRequests(task.id).some((item) => item.status === "pending")
  );
}

function parsePrHandoff(task: Task, content: string, headBranch: string, commitSha: string, verify: VerifyReport | undefined): PrHandoffArtifact | undefined {
  const handoffMarkdown = content.trim();
  const explicitPrTitle = hasExplicitPrTitle(handoffMarkdown);
  const extractedTitle = extractPrTitleFromHandoff(handoffMarkdown);
  const prTitle = (extractedTitle || (explicitPrTitle ? "" : task.title)).trim();
  const prBody = (extractPublicPrBodyFromHandoff(handoffMarkdown) || `## 改动摘要\n\n${task.title}`).trim();
  if (!prTitle || !prBody) return undefined;
  return {
    schemaVersion: "vela.pr_handoff.v2",
    taskId: task.id,
    prTitle,
    prBody,
    handoffMarkdown,
    headBranch,
    commitSha,
    verificationSummary: summarizeVerifyReport(verify) ?? extractPrHandoffVerificationSummary(handoffMarkdown) ?? "未记录验证报告"
  };
}

function prHandoffHasVerificationEvidence(handoff: PrHandoffArtifact | undefined) {
  if (!handoff) return false;
  if (prHandoffVerificationFailureReason(handoff)) return false;
  if (handoff.verificationSummary && handoff.verificationSummary !== "未记录验证报告") return true;
  return Boolean(extractPrHandoffVerificationSummary(prHandoffSourceMarkdown(handoff)));
}

function hasFailedPluginVerificationStatus(worktreePath: string) {
  const statusPath = join(worktreePath, ".vela", "verification-status.json");
  if (!existsSync(statusPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(statusPath, "utf8")) as { verified?: unknown };
    return parsed.verified === false;
  } catch {
    return true;
  }
}

function pluginVerificationRepair(worktreePath: string) {
  if (!hasFailedPluginVerificationStatus(worktreePath)) return undefined;
  return {
    reason: "plugin_verification_failed",
    message: "代码改动后没有重新运行验证，已阻止进入 PR-ready。"
  };
}

function taskRepair(task: Task, events: TaskEvent[], runtimeBinding: TaskRuntimeBinding | undefined) {
  if (task.stage !== "needs_repair") return undefined;
  const pluginRepair = runtimeBinding ? pluginVerificationRepair(runtimeBinding.worktree.path) : undefined;
  if (pluginRepair) return pluginRepair;

  const repairEvent = latestRepairEvent(events);
  const repairReason = repairEvent?.payload.reason;
  if (repairReason === "post_plan_decision_before_plan_ready") {
    return {
      reason: repairReason,
      message: "已收到“执行计划”，但计划文件还没有 ready marker，已阻止进入执行。"
    };
  }
  if (repairReason === "opencode_session_error") {
    const message = typeof repairEvent?.payload.message === "string" ? repairEvent.payload.message : "OpenCode 会话异常";
    return {
      reason: repairReason,
      message: `OpenCode 会话发生异常，当前执行已停止并进入修复态：${message}`
    };
  }
  if (repairReason === "pr_delivery_gate_failed" || repairReason === "pr_ready_gate_regressed" || repairReason === "pr_ready_gate_failed_before_pr") {
    return {
      reason: repairReason,
      message: "已检测到 PR handoff，但 PR-ready gate 未通过；请用修复 PR 继续补齐测试、验证或 handoff。"
    };
  }
  return undefined;
}

function isTaskRepairable(task: Task, repair: ReturnType<typeof taskRepair>) {
  return task.stage === "needs_repair" && Boolean(repair);
}

function isPrRepairable(task: Task, gate: PrReadyGate, repair: ReturnType<typeof taskRepair>) {
  if (task.stage !== "needs_repair" || gate.ready) return false;
  if (repair?.reason === "opencode_session_error" || repair?.reason === "post_plan_decision_before_plan_ready") return false;
  return repair?.reason === "pr_delivery_gate_failed" || Boolean(gate.handoffCommitSha);
}

function startPrRepairExecution(storage: SqliteStorage, task: Task, binding: TaskRuntimeBinding) {
  const run = storage.createExecutionRun({
    id: randomUUID(),
    taskId: task.id,
    worktreeId: binding.worktree.id,
    opencodeSessionId: binding.runtime.primarySessionRef.rawId,
    status: "running",
    startedAt: new Date().toISOString()
  }).id;
  const updatedTask = storage.updateTaskStage(task.id, "executing", new Date().toISOString());
  appendEvent(storage, task.id, "stage_transitioned", "executing", { reason: "pr_delivery_repair_started" });
  storage.saveArtifact({
    taskId: task.id,
    kind: "execution_run",
    payload: { schemaVersion: "vela.execution_run.v1", taskId: task.id, executionRunId: run, status: "running", reason: "pr_delivery_repair" }
  });
  const activeBinding = storage.updateRuntimeBinding(task.id, {
    runtime: { ...binding.runtime, status: "executing", primarySessionRef: binding.runtime.primarySessionRef, currentExecutionRunId: run },
    updatedAt: new Date().toISOString()
  });
  return { task: updatedTask, binding: activeBinding, executionRunId: run };
}

function startTaskRepairExecution(storage: SqliteStorage, task: Task, binding: TaskRuntimeBinding, reason: string) {
  const run = storage.createExecutionRun({
    id: randomUUID(),
    taskId: task.id,
    worktreeId: binding.worktree.id,
    opencodeSessionId: binding.runtime.primarySessionRef.rawId,
    status: "running",
    startedAt: new Date().toISOString()
  }).id;
  const updatedTask = storage.updateTaskStage(task.id, "executing", new Date().toISOString());
  appendEvent(storage, task.id, "stage_transitioned", "executing", { reason: "task_repair_started", repairReason: reason });
  storage.saveArtifact({
    taskId: task.id,
    kind: "execution_run",
    payload: { schemaVersion: "vela.execution_run.v1", taskId: task.id, executionRunId: run, status: "running", reason: "task_repair", repairReason: reason }
  });
  const activeBinding = storage.updateRuntimeBinding(task.id, {
    runtime: { ...binding.runtime, status: "executing", primarySessionRef: binding.runtime.primarySessionRef, currentExecutionRunId: run },
    updatedAt: new Date().toISOString()
  });
  return { task: updatedTask, binding: activeBinding, executionRunId: run };
}

function taskRepairPrompt(repair: { reason: string; message: string }, gate: PrReadyGate | undefined) {
  if (
    repair.reason === "pr_delivery_gate_failed" ||
    repair.reason === "pr_ready_gate_regressed" ||
    repair.reason === "pr_ready_gate_failed_before_pr" ||
    repair.reason === "plugin_verification_failed"
  ) {
    return prRepairPrompt(gate);
  }
  return [
    "Vela 检测到当前任务进入 needs_repair，需要你在同一个 OpenCode session 中修复任务状态。",
    "",
    `修复原因: ${repair.reason}`,
    `状态说明: ${repair.message}`,
    "",
    "请按以下顺序处理:",
    "1. 先读取当前 snapshot、近期事件和工作树状态，确认任务停在哪个阶段。",
    "2. 如果是 OpenCode 会话认证、连接或供应商错误，先验证当前模型/供应商配置是否可用；不可用时必须用 OpenCode question 上浮阻塞，不要假装完成。",
    "3. 如果任务代码已经完成但状态未闭环，补齐缺失的测试、验证、commit、.vela/pr.md 或 artifact sync。",
    "4. 修复后重新读取 snapshot；只有 snapshot 达到 pr_ready/pr_created 或进入明确 blocking question，才报告阶段结果。",
    "",
    "不要新开任务或新 session。只有遇到真正 blocking 的用户决策时，才使用 OpenCode question 上浮。"
  ].join("\n");
}

function prRepairPrompt(gate: PrReadyGate | undefined) {
  const reasons = gate?.reasons.length ? gate.reasons.join(", ") : "unknown";
  return [
    "Vela 检测到 PR 交付尚未就绪，需要你在同一个 OpenCode session 中修复交付闭环。",
    "",
    `未就绪原因: ${reasons}`,
    "",
    "请按以下顺序处理:",
    "1. 重新检查当前 worktree 的代码、测试、commit 和 .vela/pr.md。",
    "2. 修复缺失或过期的验证证据、测试文件、commit mismatch、PR handoff 或运行时绑定问题。",
    "3. 如果原因包含 test_evidence_missing，必须先加载并遵循 `superpowers/test-driven-development`，补可跟踪测试文件或 test seam；除非用户已通过 OpenCode question 明确豁免，否则不要再写 PR handoff。",
    "4. 必须运行相关测试/构建/类型检查，并确保测试证据写入可跟踪文件和 .vela/pr.md。",
    "5. 修复后提交必要改动，更新 .vela/pr.md，重新触发 artifact sync 并读取 snapshot；只有 snapshot 到 pr_ready/pr_created 后才报告完成或进入 Gate 4。",
    "",
    "不要新开任务或新 session。只有遇到真正 blocking 的用户决策时，才使用 OpenCode question 上浮。"
  ].join("\n");
}

function latestRepairReason(events: TaskEvent[]) {
  return latestRepairEvent(events)?.payload.reason;
}

function latestRepairEvent(events: TaskEvent[]) {
  return [...events]
    .reverse()
    .find((event) => event.type === "stage_transitioned" && event.stage === "needs_repair" && typeof event.payload.reason === "string");
}

function hasPassedPluginVerificationStatus(worktreePath: string) {
  const statusPath = join(worktreePath, ".vela", "verification-status.json");
  if (!existsSync(statusPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(statusPath, "utf8")) as { verified?: unknown };
    return parsed.verified === true;
  } catch {
    return false;
  }
}

function extractPrTitleFromHandoff(content: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const labeledTitle = lines.map((line) => line.trim()).find((line) => /^(?:PR\s*)?(?:标题|title)\s*[:：]\s*/i.test(line));
  const titleFromLabel = normalizePrTitle(labeledTitle?.replace(/^(?:PR\s*)?(?:标题|title)\s*[:：]\s*/i, "") ?? "");
  if (titleFromLabel) return titleFromLabel;

  const titleSectionStart = lines.findIndex((line) => {
    const heading = markdownHeading(line);
    return Boolean(heading && isPrTitleHeading(heading.text));
  });
  if (titleSectionStart >= 0) {
    const section: string[] = [];
    for (const line of lines.slice(titleSectionStart + 1)) {
      if (markdownHeading(line)) break;
      section.push(line);
    }
    return extractPrTitleFromSection(section);
  }

  const firstHeading = lines.map(markdownHeading).find((heading) => heading?.level === 1);
  const fallback = normalizePrTitle(firstHeading?.text.replace(/^PR\s*交接\s*[:：]\s*/i, "") ?? "");
  return fallback || undefined;
}

function extractPublicPrBodyFromHandoff(content: string): string | undefined {
  const explicit = extractMarkdownSection(content, isPublicPrBodyHeading);
  if (explicit) return explicit;

  const output: string[] = [];
  let dropSection = false;
  for (const line of content.split(/\r?\n/)) {
    const heading = markdownHeading(line);
    if (heading) {
      if (heading.level === 1) {
        dropSection = false;
        continue;
      }
      dropSection = isInternalPrHandoffSection(heading.text);
      if (dropSection) continue;
    }
    if (!dropSection) output.push(line);
  }
  const body = output.join("\n").replace(/^\s+/, "").replace(/\s+$/, "");
  return body || undefined;
}

function isInternalPrHandoffSection(heading: string): boolean {
  const normalized = heading.trim().toLowerCase();
  return (
    isPrTitleHeading(normalized) ||
    /^(?:任务上下文|task context|context)$/.test(normalized) ||
    /^(?:branch\s*&\s*commit|branch and commit|分支与提交)$/.test(normalized) ||
    /^(?:internal notes|内部备注)$/.test(normalized) ||
    /^用户已确认/.test(normalized)
  );
}

function hasExplicitPrTitle(content: string): boolean {
  return content.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    const heading = markdownHeading(trimmed);
    return Boolean((heading && isPrTitleHeading(heading.text)) || /^(?:PR\s*)?(?:标题|title)\s*[:：]\s*/i.test(trimmed));
  });
}

function extractPrTitleFromSection(lines: string[]): string | undefined {
  const section = stripMarkdownFence(lines.join("\n"));
  for (const line of section.split(/\r?\n/)) {
    const title = normalizePrTitle(line);
    if (title) return title;
  }
  return undefined;
}

function isPrTitleHeading(heading: string): boolean {
  return /^(?:public\s*)?(?:pr\s*)?(?:标题|title)$/.test(heading.trim().toLowerCase());
}

function isPublicPrBodyHeading(heading: string): boolean {
  return /^(?:public\s*)?(?:pr\s*)?(?:body|description|描述|正文)$/.test(heading.trim().toLowerCase());
}

function extractMarkdownSection(content: string, predicate: (heading: string) => boolean): string | undefined {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => {
    const heading = markdownHeading(line);
    return Boolean(heading && predicate(heading.text));
  });
  if (start < 0) return undefined;
  const startHeading = markdownHeading(lines[start] ?? "");
  const output: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const heading = markdownHeading(line);
    if (heading && heading.level <= (startHeading?.level ?? 6)) break;
    output.push(line);
  }
  const body = stripMarkdownFence(output.join("\n")).replace(/^\s+/, "").replace(/\s+$/, "");
  return body || undefined;
}

function markdownHeading(line: string): { level: number; text: string } | undefined {
  const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line.trim());
  if (!match) return undefined;
  return { level: match[1]?.length ?? 1, text: stripInlineMarkdown(match[2] ?? "") };
}

function stripInlineMarkdown(value: string): string {
  return value
    .trim()
    .replace(/^[-*+]\s+/, "")
    .replace(/^`(.+)`$/, "$1")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .replace(/^__(.+)__$/, "$1")
    .trim();
}

function stripMarkdownFence(value: string): string {
  const trimmed = value.trim();
  const match = /^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(trimmed);
  return (match?.[1] ?? trimmed).trim();
}

function normalizePrTitle(value: string): string | undefined {
  const title = stripInlineMarkdown(stripMarkdownFence(value));
  if (!title || /^`+$/.test(title) || /^```/.test(title) || !/[\p{L}\p{N}]/u.test(title)) return undefined;
  return title;
}

function extractPrHandoffVerificationSummary(content: string) {
  const section = extractPrHandoffVerificationSection(content);
  if (!section) return undefined;
  const summary = section
    .map((line) => line.trim())
    .filter((line) => line && (/`[^`]+`/.test(line) || /(passed?|passing|通过|成功|success|succeeded|✅|✓)/i.test(line)))
    .join("\n");
  return summary || undefined;
}

function extractPrHandoffVerificationSection(content: string) {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => /^#+\s*(?:验证|verification)(?:\s+(?:evidence|summary|report|证据|结果|报告))?/i.test(line.trim()));
  if (start < 0) return undefined;
  const startHeadingLine = lines[start] ?? "";
  const startLevel = markdownHeading(startHeadingLine)?.level ?? 1;
  const section: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const heading = markdownHeading(line);
    if (heading && heading.level <= startLevel) break;
    section.push(line);
  }
  return section;
}

function prHandoffVerificationFailureReason(handoff: PrHandoffArtifact | undefined) {
  if (!handoff) return undefined;
  if (hasExplicitNoTestWaiver(handoff)) return undefined;
  const section = extractPrHandoffVerificationSection(prHandoffSourceMarkdown(handoff));
  const text = (section?.join("\n") || handoff.verificationSummary || "").trim();
  if (!text) return undefined;
  const missingRegressionTestPattern =
    /(?:未(?:新增|添加|修改|写入|编写|补充|创建).{0,12}(?:可回归)?测试(?:文件)?|没有(?:新增|添加|修改|写入|编写|补充|创建).{0,12}(?:可回归)?测试(?:文件)?|未(?:运行|执行|跑).{0,12}(?:测试|test)|没有(?:运行|执行|跑).{0,12}(?:测试|test)|no\s+(?:regression\s+)?tests?\s+(?:added|written|changed|run)|tests?\s+(?:not\s+run|were\s+not\s+run)|without\s+(?:regression\s+)?tests?)/i;
  return missingRegressionTestPattern.test(text) ? "PR handoff discloses missing regression test evidence" : undefined;
}

function currentWorktreeHeadAfterBase(binding: TaskRuntimeBinding, options: BuildApiAppOptions): string | undefined {
  const head = runGitCommand(binding.worktree.path, ["rev-parse", "HEAD"], options).trim();
  return head && head !== binding.worktree.baseSha ? head : undefined;
}

function runGitCommand(cwd: string, args: string[], options: BuildApiAppOptions): string {
  const run = options.gitRun ?? defaultGitRun;
  try {
    return run(cwd, args).stdout;
  } catch {
    return "";
  }
}

function defaultGitRun(cwd: string, args: string[]) {
  return {
    stdout: execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    })
  };
}

function summarizeVerifyReport(verify: VerifyReport | undefined) {
  if (!verify) return undefined;
  return verify.commands.map((command) => `${command.command}: ${command.status}`).join("\n");
}

function velaPlanDecisionAnswer(question: OpenCodeQuestionRequest | undefined, answers: string[][]) {
  const prompt = question?.questions?.[0];
  if (!prompt) return undefined;
  if (prompt.header !== "Vela 下一步") return undefined;
  const labels = prompt.options.map((option) => option.label);
  if (!["执行计划", "请求高标准审查", "修改计划"].every((label) => labels.includes(label))) return undefined;
  return velaPlanDecisionFromAnswers(answers);
}

function matchedStoredQuestionRequest(storage: SqliteStorage, taskId: string, backendQuestionId: string): OpenCodeQuestionRequest | undefined {
  const record = matchedStoredQuestionRequestRecord(storage, taskId, backendQuestionId);
  return record ? storedQuestionRequest(record) : undefined;
}

function matchedStoredQuestionRequestRecord(storage: SqliteStorage, taskId: string, backendQuestionId: string): QuestionRequestRecord | undefined {
  return [...storage.listQuestionRequests(taskId)]
    .reverse()
    .find((question) => question.backendQuestionId === backendQuestionId && question.status === "pending");
}

function resolveStoredQuestionReply(storage: SqliteStorage, record: QuestionRequestRecord | undefined, answers: string[][], resolvedAt = new Date().toISOString()): void {
  if (!record) return;
  storage.resolveQuestionRequest(record.id, {
    status: "answered",
    answers,
    resolvedAt
  });
}

function resolveStoredQuestionReject(storage: SqliteStorage, record: QuestionRequestRecord | undefined): void {
  if (!record) return;
  storage.resolveQuestionRequest(record.id, {
    status: "rejected",
    answers: [],
    resolvedAt: new Date().toISOString()
  });
}

function matchedStoredPermissionRequestRecord(storage: SqliteStorage, taskId: string, backendPermissionId: string): PermissionRequestRecord | undefined {
  return [...storage.listPermissionRequests(taskId)]
    .reverse()
    .find((permission) => permission.backendPermissionId === backendPermissionId && permission.status === "pending");
}

function resolveStoredPermissionRequest(
  storage: SqliteStorage,
  record: PermissionRequestRecord | undefined,
  input: { status: "approved" | "rejected"; response: string; resolvedAt?: string }
): void {
  if (!record) return;
  storage.resolvePermissionRequest(record.id, {
    status: input.status,
    response: input.response,
    resolvedAt: input.resolvedAt ?? new Date().toISOString()
  });
}

function isStalePermissionNotFoundError(error: unknown) {
  return /Permission request not found|permission request not found|permission.*not found/i.test(formatUnknownError(error));
}

function syncStoredQuestionRepliesFromEvents(storage: SqliteStorage, task: Task): void {
  const repliesByQuestionId = new Map<string, { answers: string[][]; createdAt: string }>();
  for (const event of storage.listEvents(task.id)) {
    if (event.type !== "runtime_event" || event.payload.subtype !== "question_replied") continue;
    const questionId = typeof event.payload.questionId === "string" ? event.payload.questionId : undefined;
    const answers = stringMatrix(event.payload.answers);
    if (!questionId || !answers) continue;
    repliesByQuestionId.set(questionId, { answers, createdAt: event.createdAt });
  }
  if (repliesByQuestionId.size === 0) return;
  for (const question of storage.listQuestionRequests(task.id)) {
    if (question.status !== "pending" || !question.backendQuestionId) continue;
    const reply = repliesByQuestionId.get(question.backendQuestionId);
    if (!reply) continue;
    resolveStoredQuestionReply(storage, question, reply.answers, reply.createdAt);
  }
}

function stringMatrix(value: unknown): string[][] | undefined {
  if (!Array.isArray(value)) return undefined;
  const matrix: string[][] = [];
  for (const row of value) {
    if (!Array.isArray(row) || row.some((item) => typeof item !== "string")) return undefined;
    matrix.push([...row]);
  }
  return matrix;
}

function storedQuestionRequest(record: QuestionRequestRecord): OpenCodeQuestionRequest | undefined {
  const questions = Array.isArray(record.payload.questions) ? record.payload.questions.map(storedQuestionInfo).filter((item): item is OpenCodeQuestionRequest["questions"][number] => Boolean(item)) : [];
  if (questions.length === 0) return undefined;
  return {
    id: record.backendQuestionId ?? record.id,
    sessionID: "",
    questions
  };
}

function storedQuestionInfo(value: unknown): OpenCodeQuestionRequest["questions"][number] | undefined {
  if (!isJsonRecord(value)) return undefined;
  return {
    header: typeof value.header === "string" ? value.header : "",
    question: typeof value.question === "string" ? value.question : "",
    options: Array.isArray(value.options)
      ? value.options.filter(isJsonRecord).map((option) => ({
          label: typeof option.label === "string" ? option.label : "",
          description: typeof option.description === "string" ? option.description : ""
        }))
      : [],
    multiple: typeof value.multiple === "boolean" ? value.multiple : undefined,
    custom: typeof value.custom === "boolean" ? value.custom : undefined
  };
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function velaPlanDecisionFromAnswers(answers: string[][]) {
  if (answers[0]?.includes("执行计划")) return "execute_plan";
  if (answers[0]?.includes("请求高标准审查")) return "request_review";
  if (answers[0]?.includes("修改计划")) return "revise_plan";
  return undefined;
}

async function startPilotExecution(storage: SqliteStorage, options: BuildApiAppOptions, taskId: string, reply: FastifyReply) {
  let task = storage.getTask(taskId);
  if (!task) {
    taskNotFound(reply);
    return undefined;
  }
  const synced = syncArtifacts(storage, task, options);
  task = synced.task;
  if (!["plan_ready", "executing", "failed"].includes(task.stage)) {
    reply.code(409).send({ error: "task does not have a ready plan" });
    return undefined;
  }
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding) {
    reply.code(409).send({ error: "task has no runtime binding" });
    return undefined;
  }
  if (task.stage === "failed" && !isOpenCodeSessionId(binding.runtime.primarySessionRef.rawId)) {
    if (!options.runtimeAdapter?.startPlanning) {
      reply.code(409).send({ error: "task session is not bound", code: "TASK_SESSION_NOT_BOUND" });
      return undefined;
    }
    const autoPrompt = options.exposeOpenCodeShell !== true;
    const retriedTask = storage.updateTaskStage(task.id, "planning", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "planning", {
      reason: "opencode_planning_retry_started",
      autoPrompt,
      shellPromptPrepared: !autoPrompt
    });
    void startPlanning(storage, options, retriedTask, requirementForTask(storage, task), binding, autoPrompt);
    return { task: retriedTask, binding, action: "pilot_retry_planning" as const };
  }

  const currentExecutionRunId =
    binding.runtime.currentExecutionRunId ??
    storage
      .listExecutionRuns(task.id)
      .filter((run) => run.status === "running")
      .at(-1)?.id;
  const run =
    currentExecutionRunId ??
    storage.createExecutionRun({
      id: randomUUID(),
      taskId: task.id,
      worktreeId: binding.worktree.id,
      opencodeSessionId: binding.runtime.primarySessionRef.rawId,
      status: "running",
      startedAt: new Date().toISOString()
    }).id;
  const updatedTask = task.stage === "executing" ? task : storage.updateTaskStage(task.id, "executing", new Date().toISOString());
  if (task.stage !== "executing") {
    appendEvent(storage, task.id, "stage_transitioned", "executing", { reason: "pilot_plan_execution_started" });
    storage.saveArtifact({
      taskId: task.id,
      kind: "execution_run",
      payload: { schemaVersion: "vela.execution_run.v1", taskId: task.id, executionRunId: run, status: "running" }
    });
  }
  const activeBinding = storage.updateRuntimeBinding(task.id, {
    runtime: { ...binding.runtime, status: "executing", primarySessionRef: binding.runtime.primarySessionRef, currentExecutionRunId: run },
    updatedAt: new Date().toISOString()
  });
  return { task: updatedTask, binding: activeBinding, executionRunId: run, action: "pilot_execute_plan" as const };
}

async function acceptPilotPlanExecution(storage: SqliteStorage, options: BuildApiAppOptions, taskId: string, reply: FastifyReply) {
  const started = await startPilotExecution(storage, options, taskId, reply);
  if (!started) return;
  return reply
    .code(202)
    .send({ accepted: true, action: started.action, task: started.task, ...(started.executionRunId ? { executionRunId: started.executionRunId } : {}) });
}

function appendTranslatedOpenCodeEvent(storage: SqliteStorage, task: Task, event: VelaOpenCodeEvent, matchedQuestionRecord?: QuestionRequestRecord) {
  if (event.type === "permission_requested") {
    const existing = matchedStoredPermissionRequestRecord(storage, task.id, event.permissionId);
    if (existing) return { permissionId: event.permissionId };
    storage.createPermissionRequest({
      id: randomUUID(),
      taskId: task.id,
      executionRunId: null,
      backendPermissionId: event.permissionId,
      tool: event.permission,
      inputSummary: event.patterns.join(", "),
      riskLevel: "unknown",
      status: "pending",
      createdAt: new Date().toISOString()
    });
    appendEvent(storage, task.id, "permission_requested", "waiting_permission", {
      permissionId: event.permissionId,
      permission: event.permission,
      patterns: event.patterns,
      metadata: event.metadata
    });
    return { permissionId: event.permissionId };
  }
  if (event.type === "permission_replied") {
    resolveStoredPermissionRequest(storage, matchedStoredPermissionRequestRecord(storage, task.id, event.permissionId), {
      status: "approved",
      response: "resolved"
    });
    appendEvent(storage, task.id, "permission_resolved", task.stage, {
      permissionId: event.permissionId,
      source: "opencode_runtime"
    });
    return { permissionId: event.permissionId };
  }
  if (event.type === "question_requested") {
    storage.createQuestionRequest({
      id: randomUUID(),
      taskId: task.id,
      executionRunId: null,
      backendQuestionId: event.questionId,
      payload: { questions: event.questions },
      status: "pending",
      createdAt: new Date().toISOString()
    });
    appendEvent(storage, task.id, "message_received", "waiting_question", {
      subtype: "question_requested",
      questionId: event.questionId,
      questions: event.questions
    });
    return { questionId: event.questionId };
  }
  if (event.type === "question_replied") {
    resolveStoredQuestionReply(storage, matchedQuestionRecord, event.answers);
    appendEvent(storage, task.id, "runtime_event", task.stage, {
      subtype: "question_replied",
      questionId: event.questionId,
      answers: event.answers
    });
    return { questionId: event.questionId };
  }
  if (event.type === "runtime_event") {
    appendEvent(storage, task.id, "runtime_event", task.stage, { subtype: event.eventType, ...event.payload });
  }
  return {};
}

function validateRuntimeEventBinding(binding: TaskRuntimeBinding, event: OpenCodeGlobalEvent): string | undefined {
  const sessionId = event.payload.properties?.sessionID;
  if (typeof sessionId === "string" && sessionId !== binding.runtime.primarySessionRef.rawId) {
    return "runtime event does not belong to this task session";
  }
  return undefined;
}

function artifactGatesForTask(storage: SqliteStorage, taskId: string) {
  const kinds: ArtifactKind[] = ["plan", "execution_run", "change_summary", "verify_report", "pr_handoff", "pr_artifact"];
  const workspace = buildVelaArtifactWorkspace(taskId);
  return {
    schemaVersion: "vela.artifact_gates.v1",
    taskId,
    sessionContinuity: "same_primary_session",
    artifactWorkspace: workspace,
    gates: kinds.map((kind) => {
      const record = currentArtifactRecord(storage, taskId, kind);
      return {
        kind,
        label: artifactGateLabel(kind),
        required: kind === "plan",
        ready: Boolean(record),
        status: record ? "ready" : "pending",
        ...(record ? { artifactId: record.id, version: record.version } : {})
      };
    })
  };
}

function artifactWorkspaceForTask(storage: SqliteStorage, task: Task) {
  const workspace = buildVelaArtifactWorkspace(task.id);
  const binding = storage.getRuntimeBinding(task.id);
  const deliveryKeys = new Set(["plan", "pr"]);
  return {
    schemaVersion: "vela.artifact_workspace.v1",
    taskId: task.id,
    sessionContinuity: "same_primary_session",
    root: workspace.root,
    files: Object.entries(workspace.files)
      .filter(([key]) => deliveryKeys.has(key))
      .map(([key, path]) => ({
        key,
        label: key === "plan" ? "计划" : key === "pr" ? "PR 草稿" : key,
        path,
        editable: true,
        content: binding ? (readWorkspaceArtifactText(binding.worktree.path, path) ?? "") : ""
      }))
  };
}

function editableTaskArtifactPath(key: string): string | undefined {
  if (key === "plan") return ".vela/plan.md";
  if (key === "pr") return ".vela/pr.md";
  return undefined;
}

function skillLibraryForTask(storage: SqliteStorage, options: BuildApiAppOptions, task?: Task) {
  const customRoot = resolveDeliverySkillRoot(options);
  const customSkills = existsSync(customRoot)
    ? readdirSync(customRoot, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => {
          const slug = entry.name.replace(/\.md$/, "");
          const path = resolvePath(customRoot, entry.name);
          const content = readFileSync(path, "utf8");
          return {
            scope: "custom",
            slug,
            title: firstMarkdownHeading(content) ?? slug,
            path,
            editable: true,
            content
          };
        })
    : [];
  const builtInSkills = buildVelaOpenCodeProfileFiles()
    .filter((file) => file.path.startsWith("skills/") && file.path.endsWith("/SKILL.md"))
    .map((file) => {
      const slug = file.path.replace(/^skills\//, "").replace(/\/SKILL\.md$/, "");
      const title = skillTitle(file.content) ?? slug;
      return {
        scope: "builtin",
        slug,
        title,
        path: file.path,
        editable: false,
        content: file.content
      };
    });
  return {
    schemaVersion: "vela.skill_library.v1",
    taskId: task?.id,
    roots: {
      custom: customRoot
    },
    builtIn: builtInSkills,
    custom: customSkills
  };
}

function taskSnapshot(storage: SqliteStorage, options: BuildApiAppOptions, task: Task) {
  const events = storage.listEvents(task.id);
  const plan = latestArtifactPayload<VelaPlanArtifact>(storage, task.id, "plan");
  const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_summary");
  const verify = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  const prHandoff = latestArtifactPayload<PrHandoffArtifact>(storage, task.id, "pr_handoff");
  const pr = latestArtifactPayload<PrArtifact>(storage, task.id, "pr_artifact");
  const runtimeBinding = storage.getRuntimeBinding(task.id);
  const failedPluginVerification = runtimeBinding ? hasFailedPluginVerificationStatus(runtimeBinding.worktree.path) : false;
  const repair = taskRepair(task, events, runtimeBinding);
  const failedPrHandoffVerification = Boolean(prHandoffVerificationFailureReason(prHandoff));
  const hasVerificationEvidence = verify?.status === "passed" || (runtimeBinding ? hasPassedPluginVerificationStatus(runtimeBinding.worktree.path) : false);
  const prReadyGate = prReadyGateForTask(storage, task, options, {
    binding: runtimeBinding,
    change,
    prHandoff,
    verify,
    failedPluginVerification,
    failedPrHandoffVerification,
    hasVerificationEvidence
  });
  const prHandoffReady = task.stage === "pr_ready" && prReadyGate.ready;
  const runtime = publicRuntimeBinding(runtimeBinding);
  return {
    task,
    plan,
    runtime: runtime ? { ...runtime, profile: opencodeProfileSnapshot(options) } : null,
    artifacts: artifactsForTask(storage, task.id),
    events,
    timeline: runtimeTimelineFromEvents(events),
    logs: { lines: publicLogLines(events) },
    repair,
    blockingInteraction: blockingInteraction(storage, task),
    verify: verify ?? null,
    prReadyGate,
    pr: pr
      ?? (prHandoff && prHandoffReady
        ? {
            status: "ready",
            url: null,
            title: prHandoffPublicTitle(prHandoff),
            body: prHandoffPublicBody(prHandoff),
            headBranch: prHandoff.headBranch,
            commitSha: prHandoff.commitSha
          }
        : null),
    controls: {
      canAcceptPlan: task.stage === "plan_ready",
      canRun: ["plan_ready", "failed"].includes(task.stage),
      canAbort: ["planning", "executing", "waiting_permission", "waiting_question"].includes(task.stage),
      canCreatePr: prHandoffReady,
      canRepairTask: isTaskRepairable(task, repair),
      canRepairPr: isPrRepairable(task, prReadyGate, repair)
    },
    shellTarget: taskShellTarget(storage, options, task)
  };
}

function prReadyGateForTask(
  storage: SqliteStorage,
  task: Task,
  options: BuildApiAppOptions,
  input: {
    binding: TaskRuntimeBinding | undefined;
    prHandoff: PrHandoffArtifact | undefined;
    verify: VerifyReport | undefined;
    change: ChangeArtifact | undefined;
    failedPluginVerification: boolean;
    failedPrHandoffVerification: boolean;
    hasVerificationEvidence: boolean;
  }
): PrReadyGate {
  const reasons: PrReadyGateReason[] = [];
  const deliveryAlreadyReady = task.stage === "pr_ready" || task.stage === "pr_created" || isPostDeliveryRepairState(storage, task);
  const pendingQuestion = !deliveryAlreadyReady && storage.listQuestionRequests(task.id).some((item) => item.status === "pending");
  const pendingPermission = !deliveryAlreadyReady && storage.listPermissionRequests(task.id).some((item) => item.status === "pending");
  const commitSha = input.binding ? currentWorktreeHeadAfterBase(input.binding, options) : undefined;
  const testEvidence = input.binding ? trackedTestEvidenceForTask(input.binding, options, input.change, input.prHandoff) : { required: true, testFiles: [], noTestWaiver: false };

  if (!input.binding) reasons.push("api_binding_error");
  if (!input.prHandoff) reasons.push("missing_pr_handoff");
  if (input.binding && !commitSha) reasons.push("missing_commit");
  if (input.failedPluginVerification || input.failedPrHandoffVerification || input.verify?.status === "failed") {
    reasons.push("verification_failed");
  } else if (!input.hasVerificationEvidence) {
    reasons.push("verification_missing");
  }
  if (input.prHandoff && commitSha && input.prHandoff.commitSha !== commitSha) reasons.push("commit_mismatch");
  if (testEvidence.required && testEvidence.testFiles.length === 0 && !testEvidence.noTestWaiver) reasons.push("test_evidence_missing");
  if (pendingQuestion) reasons.push("pending_question");
  if (pendingPermission) reasons.push("pending_permission");

  return {
    ready: reasons.length === 0,
    reasons,
    testFiles: testEvidence.testFiles,
    noTestWaiver: testEvidence.noTestWaiver,
    ...(commitSha ? { commitSha } : {}),
    ...(input.prHandoff?.commitSha ? { handoffCommitSha: input.prHandoff.commitSha } : {})
  };
}

function isPostDeliveryRepairState(storage: SqliteStorage, task: Task) {
  if (task.stage !== "needs_repair") return false;
  const reason = latestRepairReason(storage.listEvents(task.id));
  return reason === "pr_ready_gate_regressed" || reason === "pr_ready_gate_failed_before_pr";
}

function trackedTestEvidenceForTask(
  binding: TaskRuntimeBinding,
  options: BuildApiAppOptions,
  change: ChangeArtifact | undefined,
  handoff: PrHandoffArtifact | undefined
) {
  const changedFiles = changedFilePathsAfterBase(binding, options, change);
  const testFiles = changedFiles.filter(isTestFilePath);
  return {
    required: requiresTrackedTestEvidence(changedFiles),
    testFiles,
    noTestWaiver: hasExplicitNoTestWaiver(handoff)
  };
}

function changedFilePathsAfterBase(binding: TaskRuntimeBinding, options: BuildApiAppOptions, change: ChangeArtifact | undefined): string[] {
  const fromArtifact = change?.filesChanged.map((file) => file.path).filter(Boolean) ?? [];
  if (fromArtifact.length > 0) return Array.from(new Set(fromArtifact));
  const output = runGitCommand(binding.worktree.path, ["diff", "--name-only", binding.worktree.baseSha, "HEAD"], options);
  return Array.from(new Set(output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)));
}

function requiresTrackedTestEvidence(changedFiles: string[]) {
  if (changedFiles.length === 0) return true;
  return changedFiles.some((file) => isBehaviorSourceFile(file) && !isTestFilePath(file));
}

function isBehaviorSourceFile(file: string) {
  return /\.(?:[cm]?[jt]sx?|mjs|cjs|py|go|rs|java|kt|swift|css|scss|sql)$/i.test(file);
}

function isTestFilePath(file: string) {
  const segments = file.split(/[\\/]+/).map((segment) => segment.toLowerCase());
  if (segments.some((segment) => ["test", "tests", "__tests__", "spec", "specs"].includes(segment))) return true;
  return /(?:^|[._-])(?:test|spec)\.[^\\/]+$/i.test(file);
}

function hasExplicitNoTestWaiver(handoff: PrHandoffArtifact | undefined) {
  if (!handoff) return false;
  const text = prHandoffSourceMarkdown(handoff);
  return (
    /(?:测试豁免|test\s+waiver|no-?test\s+waiver|豁免)/i.test(text) &&
    /(?:未新增可回归测试文件|未(?:新增|添加|修改|写入|编写|补充|创建).{0,12}(?:可回归)?测试(?:文件)?|no\s+(?:regression\s+)?tests?\s+(?:added|written|changed))/i.test(text) &&
    /(?:用户|OpenCode\s+question|question|同意|确认|批准|approved|waiv)/i.test(text)
  );
}

function artifactsForTask(storage: SqliteStorage, taskId: string) {
  return storage.listArtifactRecords(taskId).map((record) => ({ ...record, payload: storage.getArtifact(record.id)?.payload }));
}

function blockingInteraction(storage: SqliteStorage, task: Task) {
  const question = storage.listQuestionRequests(task.id).find((item) => item.status === "pending");
  const questionRequest = question ? storedQuestionRequest(question) : undefined;
  if (questionRequest) {
    return {
      kind: "question",
      source: "opencode_runtime",
      question: {
        answerMode: "runtime_question",
        questionId: questionRequest.id,
        questions: questionRequest.questions
      }
    };
  }
  const permission = storage.listPermissionRequests(task.id).find((item) => item.status === "pending");
  if (permission) {
    return {
      kind: "permission",
      source: "opencode_runtime",
      permission: {
        id: permission.backendPermissionId ?? permission.id,
        title: permission.tool,
        command: permission.inputSummary,
        risk: permission.riskLevel
      }
    };
  }
  return null;
}

function taskShellTarget(storage: SqliteStorage, options: BuildApiAppOptions, task: Task): TaskShellTarget {
  const binding = storage.getRuntimeBinding(task.id);
  const runtimeStatus = binding?.runtime.status ?? "not_bound";
  const hasOpenCodeSession = Boolean(binding && isOpenCodeSessionId(binding.runtime.primarySessionRef.rawId));
  const sessionBound = hasOpenCodeSession;
  const base = options.opencodeAppUrl?.replace(/\/+$/, "") || "";
  return {
    schemaVersion: "vela.task_shell_target.v1",
    taskId: task.id,
    mode: options.exposeOpenCodeShell ? "opencode_app" : "vela_shell",
    href:
      base && binding && hasOpenCodeSession
        ? opencodeAppHref(base, binding, task, options, sessionBound, launchPromptForTask(storage, options, task))
        : `/tasks/${encodeURIComponent(task.id)}`,
    runtimeStatus,
    sessionBound
  };
}

function workbenchShellHref(options: BuildApiAppOptions): string {
  const base = options.opencodeAppUrl?.replace(/\/+$/, "") || "http://127.0.0.1:5174";
  const url = new URL(`${base64UrlEncode(workbenchDirectory(options))}/session`, `${base}/`);
  url.searchParams.set("prompt", "vela:");
  const serverUrl = options.githubEnv?.VELA_OPENCODE_SERVER_PUBLIC_URL?.trim() || options.githubEnv?.VELA_OPENCODE_SERVER_URL?.trim();
  if (serverUrl) url.searchParams.set("server_url", serverUrl);
  const apiUrl = options.githubEnv?.VELA_API_PUBLIC_URL?.trim() || options.githubEnv?.VELA_API_URL?.trim();
  if (apiUrl) url.searchParams.set("vela_api_url", apiUrl);
  const homeUrl = velaHomeUrlFromOptions(options);
  if (homeUrl) url.searchParams.set("vela_home_url", homeUrl);
  if (options.exposeOpenCodeShellChrome) url.searchParams.set("vela_debug_chrome", "1");
  return url.toString();
}

function workbenchDirectory(options: BuildApiAppOptions): string {
  return options.githubEnv?.VELA_SANDBOX_REPO_PATH?.trim() || process.cwd();
}

function requirementForTask(storage: SqliteStorage, task: Task): string {
  const event = storage.listEvents(task.id).find((item) => item.type === "message_received");
  return typeof event?.payload.requirement === "string" ? event.payload.requirement : task.title;
}

function launchPromptForTask(storage: SqliteStorage, options: BuildApiAppOptions, task: Task): string | undefined {
  if (!options.exposeOpenCodeShell) return undefined;
  if (!["created", "planning"].includes(task.stage)) return undefined;
  const events = storage.listEvents(task.id);
  const preparedForManualSend = events.some(
    (event) =>
      event.type === "stage_transitioned" &&
      event.stage === "planning" &&
      event.payload.reason === "opencode_planning_started" &&
      event.payload.shellPromptPrepared === true
  );
  if (!preparedForManualSend) return undefined;
  const hasRuntimeProgress = events.some((event) => event.type === "runtime_event" || event.type === "permission_requested" || event.payload.subtype === "question_requested");
  if (hasRuntimeProgress) return undefined;
  return initialOpenCodePrompt(storage, task);
}

function initialOpenCodePrompt(storage: SqliteStorage, task: Task): string {
  return `vela: ${requirementForTask(storage, task).trim()}`;
}

function opencodeAppSessionHref(base: string, binding: TaskRuntimeBinding, task: Task, options: BuildApiAppOptions, launchPrompt?: string): string {
  const url = new URL(
    `${base64UrlEncode(binding.worktree.path)}/session/${encodeURIComponent(binding.runtime.primarySessionRef.rawId)}`,
    `${base}/`
  );
  setOpenCodeAppLaunchParams(url, binding, task, options, launchPrompt);
  return url.toString();
}

function opencodeAppWorktreeHref(base: string, binding: TaskRuntimeBinding, task: Task, options: BuildApiAppOptions, launchPrompt?: string): string {
  const url = new URL(`${base64UrlEncode(binding.worktree.path)}/session`, `${base}/`);
  setOpenCodeAppLaunchParams(url, binding, task, options, launchPrompt);
  return url.toString();
}

function opencodeAppHref(
  base: string,
  binding: TaskRuntimeBinding,
  task: Task,
  options: BuildApiAppOptions,
  sessionBound: boolean,
  launchPrompt?: string
): string {
  return sessionBound ? opencodeAppSessionHref(base, binding, task, options, launchPrompt) : opencodeAppWorktreeHref(base, binding, task, options, launchPrompt);
}

function setOpenCodeAppLaunchParams(
  url: URL,
  binding: TaskRuntimeBinding,
  task: Task,
  options: BuildApiAppOptions,
  launchPrompt?: string
): void {
  const serverUrl =
    options.githubEnv?.VELA_OPENCODE_SERVER_PUBLIC_URL?.trim() ||
    binding.runtime.primarySessionRef.serverUrl ||
    options.githubEnv?.VELA_OPENCODE_SERVER_URL;
  if (serverUrl) url.searchParams.set("server_url", serverUrl);
  url.searchParams.set("vela_task_id", task.id);
  if (launchPrompt) url.searchParams.set("prompt", launchPrompt);
  const apiUrl = options.githubEnv?.VELA_API_PUBLIC_URL || options.githubEnv?.VELA_API_URL;
  if (apiUrl) url.searchParams.set("vela_api_url", apiUrl);
  const homeUrl = velaHomeUrlFromOptions(options);
  if (homeUrl) url.searchParams.set("vela_home_url", homeUrl);
  if (options.exposeOpenCodeShellChrome) url.searchParams.set("vela_debug_chrome", "1");
}

function velaHomeUrlFromOptions(options: BuildApiAppOptions): string | undefined {
  const env = options.githubEnv ?? {};
  const explicit = env.VELA_HOME_URL?.trim() || env.VELA_WEB_URL?.trim() || env.VELA_WEB_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const webPort = env.VELA_WEB_PORT?.trim() || "5173";
  return `http://127.0.0.1:${webPort}`;
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function isOpenCodeSessionId(value: string | undefined): boolean {
  return typeof value === "string" && value.startsWith("ses");
}

function latestArtifactPayload<T>(storage: SqliteStorage, taskId: string, kind: ArtifactKind): T | undefined {
  const record = currentArtifactRecord(storage, taskId, kind);
  return record ? storage.getArtifact<T>(record.id)?.payload : undefined;
}

function currentArtifactRecord(storage: SqliteStorage, taskId: string, kind: ArtifactKind) {
  return storage
    .listArtifactRecords(taskId, kind)
    .filter((record) => record.status === "current")
    .sort((left, right) => right.version - left.version)[0];
}

function appendEvent(storage: SqliteStorage, taskId: string, type: TaskEvent["type"], stage: TaskEvent["stage"], payload: Record<string, unknown>) {
  return storage.appendEvent({ id: randomUUID(), taskId, type, stage, payload, createdAt: new Date().toISOString() });
}

function finishCurrentExecutionRun(storage: SqliteStorage, task: Task, status: "completed" | "failed", reason: string) {
  const binding = storage.getRuntimeBinding(task.id);
  const run =
    (binding?.runtime.currentExecutionRunId
      ? storage.listExecutionRuns(task.id).find((item) => item.id === binding.runtime.currentExecutionRunId)
      : undefined) ??
    storage
      .listExecutionRuns(task.id)
      .filter((item) => item.status === "running")
      .at(-1);
  if (!run || (run.status === status && run.completedAt)) return;

  const completedAt = new Date().toISOString();
  storage.updateExecutionRun(run.id, {
    status,
    completedAt,
    result: { reason }
  });
  storage.saveArtifact({
    taskId: task.id,
    kind: "execution_run",
    payload: {
      schemaVersion: "vela.execution_run.v1",
      taskId: task.id,
      executionRunId: run.id,
      status,
      reason
    }
  });
  if (binding) {
    const { currentExecutionRunId: _currentExecutionRunId, ...runtimeWithoutRun } = binding.runtime;
    storage.updateRuntimeBinding(task.id, {
      runtime: {
        ...runtimeWithoutRun,
        status: status === "completed" ? "completed" : "failed"
      },
      updatedAt: completedAt
    });
  }
}

function taskNotFound(reply: FastifyReply) {
  return reply.code(404).send({ error: "task not found", code: "TASK_NOT_FOUND", redirectTo: "/" });
}

function publicRuntimeBinding(binding: TaskRuntimeBinding | undefined) {
  if (!binding) return null;
  return {
    id: binding.id,
    status: binding.runtime.status,
    ownership: binding.runtime.ownership,
    worktree: { branch: binding.worktree.branch, path: binding.worktree.path },
    sessionBound: isOpenCodeSessionId(binding.runtime.primarySessionRef.rawId)
  };
}

function opencodeProfileSnapshot(options: BuildApiAppOptions) {
  const profileRoot = resolvePath(options.githubEnv?.VELA_OPENCODE_PROFILE_ROOT?.trim() || process.env.VELA_OPENCODE_PROFILE_ROOT?.trim() || DEFAULT_VELA_OPENCODE_PROFILE_ROOT);
  const configPath = resolvePath(profileRoot, "xdg/config/opencode/opencode.json");
  if (!existsSync(configPath)) {
    return {
      status: "missing",
      configExists: false,
      missingRequiredAgents: [VELA_REVIEWER_AGENT, VELA_EXPLORER_AGENT],
      promptHashes: {}
    };
  }
  const configContent = readFileSync(configPath, "utf8");
  const config = parseJsonObject(configContent);
  const agents = Object.keys(isPlainObject(config.agent) ? config.agent : {});
  const missingRequiredAgents = [VELA_REVIEWER_AGENT, VELA_EXPLORER_AGENT].filter((agent) => !agents.includes(agent));
  const promptHashes = Object.fromEntries(
    ["agents/vela-pilot.md", "agents/vela-reviewer.md", "agents/vela-explorer.md"].map((relativePath) => {
      const filePath = resolvePath(profileRoot, "xdg/config/opencode", relativePath);
      return [relativePath, existsSync(filePath) ? shortHash(readFileSync(filePath, "utf8")) : null];
    })
  );
  return {
    status: missingRequiredAgents.length > 0 ? "stale" : "ok",
    configExists: true,
    configHash: shortHash(configContent),
    agents,
    missingRequiredAgents,
    promptHashes
  };
}

function shortHash(content: string) {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

function parseJsonObject(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function taskListItem(storage: SqliteStorage, task: Task) {
  const binding = storage.getRuntimeBinding(task.id);
  return {
    ...task,
    branch: binding?.worktree.branch ?? null,
    environmentLabel: "Conduit sandbox"
  };
}

function publicLogLines(events: TaskEvent[]) {
  return events
    .map((event) => {
      const message = typeof event.payload.message === "string" ? event.payload.message : undefined;
      const subtype = typeof event.payload.subtype === "string" ? event.payload.subtype : undefined;
      const command = typeof event.payload.command === "string" ? event.payload.command : undefined;
      const line = [event.type, subtype, message, command].filter(Boolean).join(" ");
      return line && !isInternalRuntimeMessage(line) ? line : undefined;
    })
    .filter((line): line is string => Boolean(line));
}

function readWorkspaceArtifactText(worktreePath: string, relativePath: string): string | undefined {
  const absolute = resolvePath(worktreePath, relativePath);
  const worktreeRoot = resolvePath(worktreePath);
  if (!isSameOrInside(worktreeRoot, absolute)) return undefined;
  return existsSync(absolute) ? readFileSync(absolute, "utf8") : undefined;
}

function writeWorkspaceArtifactText(worktreePath: string, relativePath: string, content: string) {
  const absolute = resolvePath(worktreePath, relativePath);
  const worktreeRoot = resolvePath(worktreePath);
  if (!isSameOrInside(worktreeRoot, absolute)) throw new Error(`refusing to write outside worktree: ${relativePath}`);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function isSameOrInside(root: string, target: string) {
  return target === root || target.startsWith(`${root}/`);
}

function titleFromRequirement(requirement: string) {
  return requirement.replace(/\s+/g, " ").trim().slice(0, 120) || "Vela task";
}

function firstMarkdownHeading(markdown: string) {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.match(/^#+\s+(.+)$/)?.[1]?.trim())
    .find(Boolean);
}

function skillTitle(markdown: string): string | undefined {
  const frontmatterName = markdown.match(/^---\s*[\s\S]*?\nname:\s*["']?([^"'\n]+)["']?\s*[\s\S]*?\n---/m)?.[1]?.trim();
  return frontmatterName || firstMarkdownHeading(markdown);
}

function extractVerifyCommands(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.match(/`([^`]*(?:npm|pnpm|yarn|vitest|pytest|cargo|go test)[^`]*)`/)?.[1]?.trim())
    .filter((command): command is string => Boolean(command));
}

function extractListUnderHeading(markdown: string, heading: RegExp): string[] {
  const lines = markdown.split(/\r?\n/);
  const result: string[] = [];
  let active = false;
  for (const line of lines) {
    if (/^#+\s+/.test(line)) {
      active = heading.test(line);
      continue;
    }
    const item = active ? line.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim() : undefined;
    if (item) result.push(item);
  }
  return result;
}

function artifactGateLabel(kind: ArtifactKind) {
  switch (kind) {
    case "plan":
      return "计划";
    case "execution_run":
      return "执行";
    case "change_summary":
      return "改动";
    case "verify_report":
      return "验证";
    case "pr_handoff":
      return "PR 草稿";
    case "pr_artifact":
      return "PR";
  }
}

function emptyChangeArtifact(baseSha: string): ChangeArtifact {
  return {
    schemaVersion: "vela.change.v1",
    baseSha,
    headSha: baseSha,
    filesChanged: [],
    diffSummary: "No recorded diff.",
    patch: "",
    forbiddenFilesTouched: [],
    riskFlags: [],
    auditStatus: "needs_human"
  };
}

function emptyVerifyReport(cwd: string): VerifyReport {
  return {
    schemaVersion: "vela.verify.v1",
    commands: [{ command: "not recorded", cwd, required: true, exitCode: null, durationMs: 0, status: "not_configured" }],
    status: "failed"
  };
}

function formatUnknownError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
