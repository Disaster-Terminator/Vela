import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve as resolvePath } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type ArtifactKind,
  type ChangeArtifact,
  type ClarificationQuestion,
  type ContextManifest,
  type DeliveryPlan,
  type ExecutionContract,
  type PrArtifact,
  type RequirementArtifact,
  type RequirementBoundaryClaim,
  type RequirementDsl,
  type Task,
  type TaskEvent,
  type TaskRuntimeBinding,
  type TaskShellTarget,
  type VerifyReport,
  isInternalRuntimeMessage,
  runtimeTimelineFromEvents
} from "@vela/core";
import { validateRequirementDsl } from "@vela/dsl";
import { createArkChatClient, type ArkChatClient } from "@vela/model-adapter";
import { createSqliteStorage, type DeliveryMemoryRecord, type SqliteStorage } from "@vela/storage";
import {
  createInitialTaskState,
  buildRequirementBoundaryClaims,
  buildVelaClarificationQuestions,
  buildVelaExecutionContract,
  buildVelaPlanningArtifactsFromWorktree,
  buildVelaSkillMatchPacket,
  executeTaskCommand,
  IllegalTaskCommandError,
  recordArtifact,
  transitionTaskStage,
  validateDeliveryEvidence,
  validateVelaPlanQuality,
  type PlanQualityIssue
} from "@vela/orchestrator";
import {
  buildChangeArtifactFromDiff as buildAuditedChangeArtifactFromDiff
} from "@vela/artifacts";
import {
  buildVelaArtifactWorkspace,
  buildStagePermissionRules,
  buildVelaExecutionPrompt,
  buildVelaPlanningPrompt,
  createOpenCodeHttpClient,
  isPendingOpenCodeSessionRef,
  parseOpenCodeModelRef,
  resolveOpenCodeExecutionSession,
  subscribeOpenCodeEvents,
  toOpenCodeSessionModelRef,
  translateOpenCodeEvent,
  type OpenCodeGlobalEvent,
  type OpenCodeHttpClient,
  type OpenCodePermissionRequest,
  type OpenCodeQuestionRequest,
  type OpenCodeSessionMessage,
  type OpenCodeSessionRef,
  type OpenCodePromptModelRef,
  type PromptAsyncInput,
  type PromptDelivery,
  type OpenCodeSessionStatus,
  type VelaOpenCodeEvent
} from "@vela/opencode-runner";
import { runVerifier, type CommandRunner } from "@vela/verifier";
import {
  commitAndPushBranch,
  createPullRequestArtifact,
  createPullRequestArtifactWithGh,
  mapGithubError,
  type GhRunner,
  type GitRunner
} from "@vela/pr";

export const apiAppName = "@vela/api";
type RuntimePermissionReply = {
  reply: "once" | "always" | "reject";
  message?: string;
};
type TaskEventSubscriber = (event: TaskEvent) => void;
type ActiveExecution = {
  promise: Promise<void>;
};

function createTaskEventBus() {
  const subscribers = new Map<string, Set<TaskEventSubscriber>>();

  return {
    emit(event: TaskEvent) {
      for (const subscriber of subscribers.get(event.taskId) ?? []) {
        subscriber(event);
      }
    },
    subscribe(taskId: string, subscriber: TaskEventSubscriber) {
      const set = subscribers.get(taskId) ?? new Set<TaskEventSubscriber>();
      set.add(subscriber);
      subscribers.set(taskId, set);
      return () => {
        set.delete(subscriber);
        if (set.size === 0) {
          subscribers.delete(taskId);
        }
      };
    }
  };
}

function installLocalCors(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (typeof origin === "string" && isAllowedLocalOrigin(origin)) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      reply.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
    }

    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });
}

function isAllowedLocalOrigin(origin: string) {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1" || url.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function taskNotFound(reply: FastifyReply) {
  return reply.code(404).send({
    error: "task not found",
    code: "TASK_NOT_FOUND",
    redirectTo: "/"
  });
}

async function runtimeRequiredError(
  options: BuildApiAppOptions,
  runTask: BuildApiAppOptions["runTask"],
  requireRuntime = options.requireRuntime === true
): Promise<{ code: "RUNTIME_NOT_CONFIGURED" | "RUNTIME_UNAVAILABLE"; error: string } | null> {
  if (!requireRuntime) {
    return null;
  }
  if (!options.bindRuntime) {
    return { code: "RUNTIME_NOT_CONFIGURED", error: "Runtime-required mode needs VELA_SANDBOX_REPO_PATH so tasks get an isolated worktree." };
  }
  if (!runTask) {
    return { code: "RUNTIME_NOT_CONFIGURED", error: "Runtime-required mode needs VELA_OPENCODE_SERVER_URL so Vela can dispatch execution to OpenCode." };
  }
  if (!options.runtimeAdapter) {
    return {
      code: "RUNTIME_NOT_CONFIGURED",
      error: "Runtime-required mode needs VELA_OPENCODE_SERVER_URL so Vela can answer OpenCode questions, permissions, steering, and aborts."
    };
  }
  const status = await runtimeStatusForOptions(options);
  if (status.mode === "unreachable") {
    return { code: "RUNTIME_UNAVAILABLE", error: status.runtimeUnavailableReason ?? "OpenCode server is configured but unreachable." };
  }
  return null;
}

function taskStateFromTask(task: Task) {
  return {
    ...createInitialTaskState(task.id),
    stage: task.stage
  };
}

export function describeApiApp(): string {
  return `${apiAppName} exposes Vela API routes`;
}

export type BuildApiAppOptions = {
  databasePath: string;
  verifyRun?: CommandRunner;
  clarificationGate?: boolean;
  requireRuntime?: boolean;
  bindRuntime?: (input: { task: Task; requirement: string; now: string }) => TaskRuntimeBinding | undefined;
  runTask?: (input: {
    task: Task;
    binding: TaskRuntimeBinding;
    executionContract: ExecutionContract;
    dsl: RequirementDsl;
  }) => Promise<RunTaskResult>;
  createPr?: (input: CreatePrInput) => Promise<PrArtifact>;
  githubEnv?: Record<string, string | undefined>;
  gitRun?: GitRunner;
  ghRun?: GhRunner;
  fetch?: typeof fetch;
  runtimeAdapter?: RuntimeAdapter;
  exposeOpenCodeShell?: boolean;
  exposeOpenCodeShellChrome?: boolean;
  opencodeAppUrl?: string;
  dslModel?: Pick<ArkChatClient, "complete"> & Partial<Pick<ArkChatClient, "metadata">>;
  runtimeStatus?: RuntimeStatusReport;
};

export type RuntimeStatusMode = "chat_only" | "misconfigured" | "unreachable" | "full_runtime";

export type RuntimeStatusReport = {
  mode: RuntimeStatusMode;
  requireRuntime: boolean;
  sandboxRepoConfigured: boolean;
  opencodeServerConfigured: boolean;
  opencodeServerReachable?: boolean;
  runtimeAdapterConfigured: boolean;
  sandboxRepoPath?: string;
  worktreeRoot?: string;
  opencodeServerUrl?: string;
  runtimeUnavailableReason?: string;
  missing: string[];
};

export type CreatePrInput = {
  task: Task;
  binding: TaskRuntimeBinding;
  changeArtifact: ChangeArtifact;
  verifyReport: VerifyReport;
  request: CreatePrRequest;
};

export type CreatePrRequest = {
  title?: string;
  body?: string;
  headBranch?: string;
  baseBranch?: string;
};

export type RunTaskResult = {
  logs?: string[];
  changeArtifact: ChangeArtifact;
  verifyReport: VerifyReport;
};

export type RuntimeAdapter = {
  startPlanning?(
    binding: TaskRuntimeBinding,
    input: { task: Task; requirement: string }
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

const artifactOrder: ArtifactKind[] = [
  "requirement",
  "requirement_boundary_claims",
  "dsl",
  "skill_match",
  "context_manifest",
  "delivery_plan",
  "opencode_execution",
  "change_artifact",
  "verify_report",
  "pr_artifact"
];
const planReadyMarker = "<!-- vela:plan-ready -->";

export function buildApiApp(options: BuildApiAppOptions): FastifyInstance {
  const app = Fastify({ logger: false });
  installLocalCors(app);
  const storage = createSqliteStorage({ databasePath: options.databasePath });
  const promptDispatchGate = createPromptDispatchGate();
  const configuredRunTask = options.runTask ?? createDefaultOpenCodeRunTask(options, storage, promptDispatchGate);
  const eventBus = createTaskEventBus();
  const activeExecutions = new Map<string, ActiveExecution>();
  storage.migrate();
  const appendStoredEvent = storage.appendEvent.bind(storage);
  storage.appendEvent = (event) => {
    const stored = appendStoredEvent(event);
    eventBus.emit(stored);
    return stored;
  };
  reconcileInterruptedOpenCodeExecutions(storage);

  app.addHook("onClose", async () => {
    storage.close();
  });

  app.get("/api/runtime/status", async () => runtimeStatusForOptions(options));

  async function startTaskExecution(task: Task, reply: FastifyReply) {
    if (task.stage === "pr_ready" || task.stage === "pr_created") {
      return { task, idempotent: true };
    }

    if (task.stage !== "executing") {
      return reply.code(409).send({ error: "task is not ready to run" });
    }

    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) {
      return reply.code(409).send({ error: "task has no runtime binding" });
    }

    const dsl = latestArtifactPayload<RequirementDsl>(storage, task.id, "dsl");
    if (!dsl) {
      return reply.code(409).send({ error: "task has no DSL artifact to run" });
    }

    if (!configuredRunTask) {
      return reply.code(202).send({ accepted: true, task, idempotent: false });
    }

    const activeExecution = activeExecutions.get(task.id);
    if (activeExecution) {
      const executionArtifact = currentArtifactRecord(storage, task.id, "opencode_execution");
      return reply.code(202).send({ accepted: true, task, artifact: executionArtifact, idempotent: true });
    }

    const attempt = createExecutionAttempt(storage, task, binding);
    const attemptBinding = storage.updateRuntimeBinding(task.id, {
      runtime: { ...binding.runtime, status: "executing", currentExecutionRunId: attempt.id },
      updatedAt: new Date().toISOString()
    });
    const executionContract = buildExecutionContract(storage, task, attemptBinding);
    const executionArtifact = storage.saveArtifact({ taskId: task.id, kind: "opencode_execution", payload: executionContract });
    appendEvent(storage, task.id, "artifact_recorded", "executing", {
      artifactId: executionArtifact.record.id,
      kind: executionArtifact.record.kind,
      status: executionArtifact.record.status,
      currentAttemptId: attempt.id
    });

    const executionPromise = runExecutionInBackground({
      storage,
      task,
      binding: attemptBinding,
      executionRunId: attempt.id,
      executionContract,
      dsl,
      runTask: configuredRunTask
    }).finally(() => {
      activeExecutions.delete(task.id);
    });
    activeExecutions.set(task.id, { promise: executionPromise });

    return reply.code(202).send({ accepted: true, task, artifact: executionArtifact?.record, idempotent: false });
  }

  async function bootstrapCreatedTask(task: Task, rawRequirement: string): Promise<void> {
    appendEvent(storage, task.id, "message_received", "created", {
      subtype: "agent_progress",
      message: "正在理解需求，判断是否需要澄清。"
    });
    const earlyRuntimeBinding = options.runtimeAdapter?.startPlanning ? bindRuntimeForTask(storage, options, task, rawRequirement) : undefined;
    if (earlyRuntimeBinding && options.runtimeAdapter?.startPlanning) {
      const planningTask = storage.updateTaskStage(task.id, "clarifying", new Date().toISOString());
      appendEvent(storage, task.id, "stage_transitioned", planningTask.stage, { reason: "opencode_planning_started" });
      appendEvent(storage, task.id, "message_received", planningTask.stage, {
        subtype: "agent_progress",
        message: "已进入 OpenCode 任务会话，我会先检查仓库上下文，再给出计划或提出关键问题。"
      });
      void startRuntimePlanning(planningTask, rawRequirement, earlyRuntimeBinding).catch((error) => {
        const latestTask = storage.getTask(task.id);
        const message = error instanceof Error ? error.message : String(error);
        if (latestTask && latestTask.stage !== "failed" && latestTask.stage !== "cancelled" && latestTask.stage !== "pr_created") {
          storage.updateTaskStage(task.id, "failed", new Date().toISOString());
        }
        appendEvent(storage, task.id, "error", "failed", { code: "opencode_planning_failed", message });
      });
      return;
    }

    const initialDslResolution = await resolveRequirementDsl(rawRequirement, options, { storage, taskId: task.id });
    if (initialDslResolution.source !== "model") {
      appendEvent(storage, task.id, "message_received", "created", {
        message: `DSL fallback: ${initialDslResolution.reason}`
      });
    }

    let requirement = buildRequirementArtifact(rawRequirement, initialDslResolution.dsl);
    const activeQuestions = normalizeClarificationQuestions(requirement.clarificationQuestions);
    const inferredAnswers = options.clarificationGate ? inferClarificationAnswersFromRequirement(rawRequirement, activeQuestions) : [];
    if (inferredAnswers.length > 0) {
      requirement = buildClarifiedRequirementArtifact(requirement, inferredAnswers);
    }
    const requirementArtifact = storage.saveArtifact({ taskId: task.id, kind: "requirement", payload: requirement });
    const claimsArtifact = saveRequirementBoundaryClaimsArtifact(storage, task.id, requirement);
    const missingQuestions = activeQuestions.filter(
      (question) => !hasClarificationAnswer(requirement.clarificationAnswers, question.slot)
    );

    if (options.clarificationGate && missingQuestions.length > 0) {
      appendEvent(storage, task.id, "message_received", "created", {
        subtype: "agent_progress",
        message: `我需要先确认 ${missingQuestions.length} 个会影响实现的问题。`
      });
      let taskState = createInitialTaskState(task.id);
      taskState = transitionTaskStage(taskState, "clarifying");
      taskState = recordArtifact(taskState, requirementArtifact.record);
      taskState = recordArtifact(taskState, claimsArtifact.record);
      const updatedTask = storage.updateTaskStage(task.id, taskState.stage, new Date().toISOString());
      appendEvent(storage, task.id, "stage_transitioned", taskState.stage, { stage: taskState.stage });
      bindRuntimeForTask(storage, options, updatedTask, rawRequirement);
      return;
    }

    if (options.clarificationGate && missingQuestions.length === 0) {
      appendEvent(storage, task.id, "message_received", "created", {
        subtype: "agent_progress",
        message: "需求已经足够明确，我会检查相关文件并整理计划。"
      });
      const runtimeBoundTask = storage.updateTaskStage(task.id, "requirement_ready", new Date().toISOString());
      const runtimeBinding = bindRuntimeForTask(storage, options, runtimeBoundTask, rawRequirement);
      if (runtimeBinding) {
        await recordPlanArtifacts(task.id, requirement, requirementArtifact.record, initialDslResolution.dsl, "requirement_clear");
        return;
      }
    }

    const dsl = initialDslResolution.dsl;
    const dslArtifact = storage.saveArtifact({ taskId: task.id, kind: "dsl", payload: dsl });

    const skillPacket = buildVelaSkillMatchPacket(dsl);
    const skillArtifact = storage.saveArtifact({ taskId: task.id, kind: "skill_match", payload: skillPacket.skillMatch });

    let taskState = createInitialTaskState(task.id);
    taskState = transitionTaskStage(taskState, "clarifying");
    taskState = transitionTaskStage(taskState, "requirement_ready");
    taskState = recordArtifact(taskState, requirementArtifact.record);
    taskState = recordArtifact(taskState, claimsArtifact.record);
    taskState = transitionTaskStage(taskState, "dsl_ready");
    taskState = recordArtifact(taskState, dslArtifact.record);
    taskState = transitionTaskStage(taskState, "skill_matched");
    taskState = recordArtifact(taskState, skillArtifact.record);

    let updatedTask = storage.updateTaskStage(task.id, taskState.stage, new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", taskState.stage, { stage: taskState.stage });

    const runtimeBinding = bindRuntimeForTask(storage, options, updatedTask, rawRequirement);
    if (runtimeBinding?.runtime.status === "executing") {
      updatedTask = storage.updateTaskStage(task.id, "executing", new Date().toISOString());
      appendEvent(storage, task.id, "stage_transitioned", "executing", { reason: "runtime_bound" });
    }
  }

  async function startRuntimePlanning(task: Task, requirement: string, binding: TaskRuntimeBinding): Promise<void> {
    const timeoutMs = parsePlanningStartTimeoutMs((options.githubEnv ?? process.env).VELA_OPENCODE_PLANNING_START_TIMEOUT_MS);
    appendEvent(storage, task.id, "runtime_event", task.stage, {
      subtype: "runtime.planning_prompt_dispatching",
      message: "Dispatching the Vela planning prompt to OpenCode.",
      timeoutMs
    });
    const planned = await startPlanningWithTimeout({
      start: options.runtimeAdapter?.startPlanning?.(binding, { task, requirement }),
      timeoutMs
    });
    if (planned.status === "timeout") {
      const latestTask = storage.getTask(task.id);
      if (latestTask && latestTask.stage !== "failed" && latestTask.stage !== "cancelled" && latestTask.stage !== "pr_created") {
        storage.updateTaskStage(task.id, "failed", new Date().toISOString());
      }
      appendEvent(storage, task.id, "error", "failed", {
        code: "opencode_planning_start_timeout",
        message: `OpenCode planning start did not finish within ${planned.timeoutMs}ms.`
      });
      return;
    }
    if (planned.value?.primarySessionRef) {
      storage.updateRuntimeBinding(task.id, {
        runtime: {
          ...binding.runtime,
          status: "ready",
          primarySessionRef: planned.value.primarySessionRef
        },
        updatedAt: new Date().toISOString()
      });
      appendEvent(storage, task.id, "runtime_event", task.stage, {
        subtype: "runtime.session_bound",
        message: "OpenCode primary session is ready for Vela planning."
      });
    }
    appendEvent(storage, task.id, "runtime_event", task.stage, {
      subtype: "runtime.planning_prompt_sent",
      message: "OpenCode is investigating the repository and preparing a plan in the primary session."
    });
  }

  app.post<{ Body: { requirement?: string; requireRuntime?: boolean } }>("/api/tasks", async (request, reply) => {
    const rawRequirement = request.body.requirement?.trim();
    if (!rawRequirement) {
      return reply.code(400).send({ error: "requirement is required" });
    }

    const runtimeError = await runtimeRequiredError(options, configuredRunTask, request.body.requireRuntime === true || options.requireRuntime === true);
    if (runtimeError) {
      return reply.code(503).send({ error: runtimeError.error, code: runtimeError.code });
    }

    const now = new Date().toISOString();
    const task: Task = {
      id: randomUUID(),
      title: titleFromRequirement(rawRequirement),
      stage: "created",
      createdAt: now,
      updatedAt: now
    };
    storage.createTask(task);
    appendEvent(storage, task.id, "message_received", "created", { requirement: rawRequirement });

    const deliveryMemoryHints = storage.findSimilarDeliveryMemories(rawRequirement, 3);
    void bootstrapCreatedTask(task, rawRequirement).catch((error) => {
      const latestTask = storage.getTask(task.id);
      const message = error instanceof Error ? error.message : String(error);
      if (latestTask && latestTask.stage !== "failed" && latestTask.stage !== "cancelled" && latestTask.stage !== "pr_created") {
        storage.updateTaskStage(task.id, "failed", new Date().toISOString());
      }
      appendEvent(storage, task.id, "error", "failed", { code: "task_bootstrap_failed", message });
    });

    return reply.code(201).send({
      task,
      artifacts: [],
      deliveryMemoryHints: deliveryMemoryHints.map(publicDeliveryMemory)
    });
  });

  app.get<{ Querystring: { view?: string } }>("/api/tasks", async (request) => {
    const view = request.query.view === "archived" ? "archived" : "active";
    return {
      tasks: storage.listTasks({ limit: 20, view }).map(publicTaskListItem),
      total: storage.countTasks(view)
    };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return { task, artifacts: artifactsForTask(storage, task.id) };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/archive", async (request, reply) => {
    if (!storage.getTask(request.params.id)) {
      return taskNotFound(reply);
    }

    const task = storage.archiveTask(request.params.id, new Date().toISOString());
    return { task: publicTaskListItem(task) };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/unarchive", async (request, reply) => {
    if (!storage.getTask(request.params.id)) {
      return taskNotFound(reply);
    }

    const task = storage.unarchiveTask(request.params.id, new Date().toISOString());
    return { task: publicTaskListItem(task) };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/snapshot", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    await reconcileRuntimeBlockingInteractions(storage, options, task);
    let latestTask = storage.getTask(task.id) ?? task;
    const synced = await syncPlanningArtifactsFromWorkspace(storage, options, latestTask);
    latestTask = synced.task;
    return snapshotForTask(storage, latestTask, { executionActive: activeExecutions.has(task.id) });
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/opencode-shell", async (request, reply) => {
    if (!options.exposeOpenCodeShell) {
      return reply.code(404).send({ error: "not found" });
    }
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) {
      return reply.code(409).send({ error: "task has no runtime binding" });
    }

    const serverUrl = binding.runtime.primarySessionRef.serverUrl ?? binding.runtime.serverProcessRef?.serverUrl;
    if (!serverUrl) {
      return reply.code(409).send({ error: "task runtime binding has no OpenCode server URL" });
    }

    return {
      target: openCodeShellTarget({
        taskId: task.id,
        appUrl: options.opencodeAppUrl,
        serverUrl,
        binding,
        velaApiUrl: requestOrigin(request),
        velaHomeUrl: requestQueryParam(request, "vela_home_url"),
        debugChrome: options.exposeOpenCodeShellChrome
      })
    };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/shell-target", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) {
      return reply.code(409).send({ error: "task runtime is not bound", code: "TASK_RUNTIME_NOT_BOUND" });
    }

    return buildTaskShellTarget(task.id, binding);
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/shell-open", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const binding = storage.getRuntimeBinding(task.id);
    if (!binding) {
      return reply.code(409).send({ error: "task runtime is not bound", code: "TASK_RUNTIME_NOT_BOUND" });
    }

    const serverUrl = binding.runtime.primarySessionRef.serverUrl ?? binding.runtime.serverProcessRef?.serverUrl;
    if (!serverUrl) {
      return reply.code(409).send({ error: "task runtime binding has no OpenCode server URL", code: "TASK_RUNTIME_SERVER_MISSING" });
    }

    const target = openCodeShellTarget({
      taskId: task.id,
      appUrl: options.opencodeAppUrl,
      serverUrl,
      binding,
      velaApiUrl: requestOrigin(request),
      velaHomeUrl: requestQueryParam(request, "vela_home_url"),
      debugChrome: options.exposeOpenCodeShellChrome
    });

    if (!target.sessionBound) {
      return reply.code(409).send({ error: "task OpenCode session is not bound yet", code: "TASK_SESSION_NOT_BOUND" });
    }

    if (!target.appUrl) {
      return reply.code(409).send({ error: "OpenCode app URL is not configured", code: "OPENCODE_APP_URL_MISSING" });
    }

    return reply.redirect(target.href);
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/events", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return { events: storage.listEvents(task.id).map(publicEvent) };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/stream", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    if (request.query && typeof request.query === "object" && "live" in request.query) {
      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive"
      });
      for (const frame of storage.listEvents(task.id).map(streamFrameForEvent).filter(Boolean)) {
        reply.raw.write(frame);
      }
      const unsubscribe = eventBus.subscribe(task.id, (event) => {
        const frame = streamFrameForEvent(event);
        if (frame) {
          reply.raw.write(frame);
        }
      });
      request.raw.on("close", unsubscribe);
      return reply;
    }

    return reply
      .header("content-type", "text/event-stream; charset=utf-8")
      .send(storage.listEvents(task.id).map(streamFrameForEvent).filter(Boolean).join(""));
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/artifacts", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return { artifacts: artifactsForTask(storage, task.id) };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/artifact-gates", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return reply.header("access-control-allow-origin", "*").send(artifactGatesForTask(storage, task.id));
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/artifact-gates/sync", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const result = await syncPlanningArtifactsFromWorkspace(storage, options, task);
    return reply.header("access-control-allow-origin", "*").send({
      schemaVersion: "vela.artifact_gates_sync.v1",
      taskId: task.id,
      synced: result.synced,
      task: result.task
    });
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/artifact-workspace", async (request, reply) => {
    let task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const synced = await syncPlanningArtifactsFromWorkspace(storage, options, task);
    task = synced.task;
    return reply.header("access-control-allow-origin", "*").send(artifactWorkspaceForTask(storage, task));
  });

  app.post<{
    Params: { id: string };
    Body: { answers?: Array<{ slot?: string; value?: unknown }> };
  }>("/api/tasks/:id/clarifications", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    if (task.stage !== "clarifying") {
      return reply.code(409).send({ error: "task is not waiting for clarification" });
    }

    const answers = (request.body.answers ?? [])
      .filter((answer): answer is { slot: string; value: unknown } => typeof answer.slot === "string")
      .map((answer) => ({ slot: answer.slot, value: answer.value }));
    if (answers.length === 0) {
      return reply.code(400).send({ error: "answers are required" });
    }

    const currentRequirement = latestArtifactPayload<RequirementArtifact>(storage, task.id, "requirement");
    if (!currentRequirement) {
      return reply.code(409).send({ error: "task has no requirement artifact" });
    }
    const runtimeBinding = storage.getRuntimeBinding(task.id);
    if (!runtimeBinding) {
      return reply.code(409).send({ error: "task has no runtime binding" });
    }

    const activeQuestions = normalizeClarificationQuestions(currentRequirement.clarificationQuestions);
    const activeSlots = new Set(activeQuestions.map((question) => question.slot));
    const acceptedAnswers = answers.filter((answer) => activeSlots.has(answer.slot));
    const clarifiedRequirement = buildClarifiedRequirementArtifact(currentRequirement, acceptedAnswers);
    const missingQuestions = activeQuestions.filter((question) => !hasClarificationAnswer(clarifiedRequirement.clarificationAnswers, question.slot));
    const requirement =
      missingQuestions.length > 0
        ? {
            ...clarifiedRequirement,
            clarificationQuestions: missingQuestions
          }
        : clarifiedRequirement;
    const requirementArtifact = storage.saveArtifact({ taskId: task.id, kind: "requirement", payload: requirement });
    const claimsArtifact = saveRequirementBoundaryClaimsArtifact(storage, task.id, requirement);
    appendEvent(storage, task.id, "message_received", task.stage, {
      subtype: "question_answered",
      questionId: `${requirement.schemaVersion}:clarification-questions`,
      answers: acceptedAnswers.map((answer) => [String(answer.value ?? "")])
    });
    if (missingQuestions.length > 0) {
      const updatedTask = storage.updateTaskStage(task.id, "clarifying", new Date().toISOString());
      appendEvent(storage, task.id, "artifact_recorded", updatedTask.stage, {
        artifactId: requirementArtifact.record.id,
        kind: "requirement",
        status: requirementArtifact.record.status
      });
      appendEvent(storage, task.id, "artifact_recorded", updatedTask.stage, {
        artifactId: claimsArtifact.record.id,
        kind: "requirement_boundary_claims",
        status: claimsArtifact.record.status
      });
      return { task: updatedTask, artifacts: artifactsForTask(storage, task.id).map(({ payload: _payload, ...artifact }) => artifact) };
    }

    const updatedTask = storage.updateTaskStage(task.id, "requirement_ready", new Date().toISOString());
    appendEvent(storage, task.id, "artifact_recorded", updatedTask.stage, {
      artifactId: requirementArtifact.record.id,
      kind: "requirement",
      status: requirementArtifact.record.status
    });
    appendEvent(storage, task.id, "artifact_recorded", updatedTask.stage, {
      artifactId: claimsArtifact.record.id,
      kind: "requirement_boundary_claims",
      status: claimsArtifact.record.status
    });
    void continuePlanningAfterClarification(task.id, requirement, requirementArtifact.record).catch((error) => {
      const latestTask = storage.getTask(task.id);
      const message = error instanceof Error ? error.message : String(error);
      if (latestTask && latestTask.stage !== "failed" && latestTask.stage !== "cancelled" && latestTask.stage !== "pr_created") {
        storage.updateTaskStage(task.id, "failed", new Date().toISOString());
      }
      appendEvent(storage, task.id, "error", "failed", { code: "clarification_planning_failed", message });
    });

    return reply.code(202).send({
      task: updatedTask,
      artifacts: artifactsForTask(storage, task.id).map(({ payload: _payload, ...artifact }) => artifact)
    });
  });

  async function continuePlanningAfterClarification(
    taskId: string,
    requirement: RequirementArtifact,
    requirementRecord: ReturnType<SqliteStorage["saveArtifact"]>["record"]
  ): Promise<void> {
    const dsl = await finalizeRequirementDsl(requirement.summary, options);
    await recordPlanArtifacts(taskId, requirement, requirementRecord, dsl, "clarification_completed");
  }

  async function recordPlanArtifacts(
    taskId: string,
    requirement: RequirementArtifact,
    requirementRecord: ReturnType<SqliteStorage["saveArtifact"]>["record"],
    dsl: RequirementDsl,
    reason: string
  ): Promise<void> {
    const task = storage.getTask(taskId);
    if (!task) {
      return;
    }
    const runtimeBinding = storage.getRuntimeBinding(task.id);
    if (!runtimeBinding) {
      throw new Error("task has no runtime binding");
    }

    const planningArtifacts = buildVelaPlanningArtifactsFromWorktree({
      requirement,
      dsl,
      binding: runtimeBinding
    });
    const existingClaimsRecord = currentArtifactRecord(storage, task.id, "requirement_boundary_claims");
    const claimsArtifact = existingClaimsRecord ? { record: existingClaimsRecord } : saveRequirementBoundaryClaimsArtifact(storage, task.id, requirement);
    const dslArtifact = storage.saveArtifact({ taskId: task.id, kind: "dsl", payload: dsl });
    const skillArtifact = storage.saveArtifact({ taskId: task.id, kind: "skill_match", payload: planningArtifacts.skillMatch });
    const contextArtifact = storage.saveArtifact({
      taskId: task.id,
      kind: "context_manifest",
      payload: planningArtifacts.contextManifest
    });
    const contextManifest = contextArtifact.payload as ContextManifest;
    appendEvent(storage, task.id, "artifact_recorded", "context_ready", {
      artifactId: contextArtifact.record.id,
      kind: "context_manifest",
      status: contextArtifact.record.status,
      selectedFiles: contextManifest.files.map((file) => file.path)
    });
    const planArtifact = storage.saveArtifact({
      taskId: task.id,
      kind: "delivery_plan",
      payload: planningArtifacts.deliveryPlan
    });
    appendEvent(storage, task.id, "artifact_recorded", "plan_ready", {
      artifactId: planArtifact.record.id,
      kind: "delivery_plan",
      status: planArtifact.record.status,
      plannedFiles: planningArtifacts.deliveryPlan.files
    });

    let taskState = createInitialTaskState(task.id);
    taskState = { ...taskState, stage: "requirement_ready" };
    taskState = recordArtifact(taskState, requirementRecord);
    taskState = recordArtifact(taskState, claimsArtifact.record);
    taskState = transitionTaskStage(taskState, "dsl_ready");
    taskState = recordArtifact(taskState, dslArtifact.record);
    taskState = transitionTaskStage(taskState, "skill_matched");
    taskState = recordArtifact(taskState, skillArtifact.record);
    taskState = transitionTaskStage(taskState, "context_ready");
    taskState = recordArtifact(taskState, contextArtifact.record);
    taskState = transitionTaskStage(taskState, "plan_ready");
    taskState = recordArtifact(taskState, planArtifact.record);
    taskState = transitionTaskStage(taskState, "waiting_user");

    const updatedTask = storage.updateTaskStage(task.id, taskState.stage, new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", updatedTask.stage, { reason });
  }

  async function executeAcceptedPlan(taskId: string, reply: FastifyReply) {
    let task = storage.getTask(taskId);
    if (!task) {
      return taskNotFound(reply);
    }
    const synced = await syncPlanningArtifactsFromWorkspace(storage, options, task);
    task = synced.task;

    let nextState;
    try {
      nextState = executeTaskCommand(taskStateFromTask(task), { type: "accept_plan" });
    } catch (error) {
      if (error instanceof IllegalTaskCommandError) {
        return reply.code(409).send({ error: "task is not waiting for plan acceptance" });
      }
      throw error;
    }

    const deliveryPlan = latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan");
    if (!deliveryPlan) {
      return reply.code(409).send({ error: "task has no delivery plan" });
    }
    const planQuality = validateVelaPlanQuality({
      plan: deliveryPlan,
      dsl: latestArtifactPayload<RequirementDsl>(storage, task.id, "dsl"),
      contextManifest: latestArtifactPayload<ContextManifest>(storage, task.id, "context_manifest"),
      requirementClaims: requirementBoundaryClaimsForTask(storage, task.id)
    });
    if (planQuality.status === "failed") {
      appendEvent(storage, task.id, "error", task.stage, {
        code: "plan_quality_failed",
        issues: planQuality.issues
      });
      return reply.code(409).send({
        error: "delivery plan failed quality gate",
        issues: planQuality.issues
      });
    }

    const dirtyProductFiles = dirtyProductFilesForPlanAcceptance(storage, task);
    if (dirtyProductFiles.length > 0) {
      appendEvent(storage, task.id, "error", task.stage, {
        code: "planning_modified_product_files",
        dirtyFiles: dirtyProductFiles
      });
      return reply.code(409).send({
        error: "planning session modified product files before plan acceptance",
        dirtyFiles: dirtyProductFiles
      });
    }

    const runtimeBinding = storage.getRuntimeBinding(task.id);
    await abortPlanningTurnBeforeExecution(storage, options, task, runtimeBinding);

    const updatedTask = storage.updateTaskStage(task.id, nextState.stage, new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", nextState.stage, { reason: "plan_accepted" });
    return startTaskExecution(updatedTask, reply);
  }

  app.post<{ Params: { id: string } }>("/api/tasks/:id/execute-plan", async (request, reply) => {
    return executeAcceptedPlan(request.params.id, reply);
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/plan/accept", async (request, reply) => {
    return executeAcceptedPlan(request.params.id, reply);
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/plan/revise", async (request, reply) => {
    let task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const synced = await syncPlanningArtifactsFromWorkspace(storage, options, task);
    task = synced.task;
    const failure = latestPlanQualityFailure(storage, task.id);
    if (!failure) {
      return reply.code(409).send({ error: "task has no failed plan quality gate to revise" });
    }

    const runtimeBinding = storage.getRuntimeBinding(task.id);
    if (!runtimeBinding || !options.runtimeAdapter?.steer) {
      return reply.code(501).send({ error: "planning revision is not configured" });
    }

    const reservation = promptDispatchGate.reserve({
      taskId: task.id,
      sessionId: runtimeBinding.runtime.primarySessionRef.rawId,
      operation: "plan_revision"
    });
    if (!reservation) {
      return reply.code(409).send({ error: "prompt dispatch already in progress" });
    }

    const message = buildPlanRevisionPrompt(task, failure);
    try {
      try {
        await options.runtimeAdapter.steer(runtimeBinding, message, "deferred");
      } catch (error) {
        appendEvent(storage, task.id, "error", task.stage, {
          code: "plan_revision_failed",
          message: formatUnknownError(error)
        });
        return reply.code(502).send({ error: "planning revision dispatch failed", message: formatUnknownError(error) });
      }
      appendEvent(storage, task.id, "message_received", task.stage, {
        subtype: "plan_revision_requested",
        message: "计划未通过质量门，已要求 agent 修订计划或提出澄清问题。",
        issueCodes: failure.issues.map((issue) => issue.code)
      });
      return reply.code(202).send({
        accepted: true,
        forwardedToPlanning: true,
        issueCodes: failure.issues.map((issue) => issue.code)
      });
    } finally {
      reservation.release();
    }
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/run", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return startTaskExecution(task, reply);
  });

  app.post<{ Params: { id: string }; Body: { message?: string } }>("/api/tasks/:id/messages", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const message = request.body.message?.trim();
    if (!message) {
      return reply.code(400).send({ error: "message is required" });
    }

    const forwarded = await appendAndMaybeForwardRuntimeMessage(storage, options, promptDispatchGate, task, message);
    if (forwarded.status === "conflict") {
      return reply.code(409).send({ error: "prompt dispatch already in progress" });
    }
    return reply.code(202).send({
      accepted: true,
      forwardedToExecution: forwarded.forwardedToExecution
    });
  });

  app.post<{ Params: { id: string }; Body: OpenCodeGlobalEvent }>(
    "/api/tasks/:id/runtime-events",
    async (request, reply) => {
      const task = storage.getTask(request.params.id);
      if (!task) {
        return taskNotFound(reply);
      }

      const runtimeBinding = storage.getRuntimeBinding(task.id);
      if (!runtimeBinding) {
        return reply.code(409).send({ error: "task has no runtime binding" });
      }

      const guardError = validateRuntimeEventBinding(runtimeBinding, request.body);
      if (guardError) {
        return reply.code(409).send({ error: guardError });
      }

      let translated: VelaOpenCodeEvent;
      try {
        translated = translateOpenCodeEvent(request.body);
      } catch (error) {
        return reply.code(400).send({ error: error instanceof Error ? error.message : "invalid runtime event" });
      }
      const result = appendTranslatedOpenCodeEvent(storage, task, translated);
      return reply.code(202).send({ accepted: true, permissionId: result.permissionId });
    }
  );

  app.post<{ Params: { id: string }; Body: { message?: string } }>("/api/tasks/:id/steer", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const message = request.body.message?.trim();
    if (!message) {
      return reply.code(400).send({ error: "message is required" });
    }

    const forwarded = await appendAndMaybeForwardRuntimeMessage(storage, options, promptDispatchGate, task, message);
    if (forwarded.status === "conflict") {
      return reply.code(409).send({ error: "prompt dispatch already in progress" });
    }
    return reply.code(202).send({
      accepted: true,
      forwardedToExecution: forwarded.forwardedToExecution
    });
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/abort", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    try {
      executeTaskCommand(taskStateFromTask(task), { type: "abort_execution" });
    } catch (error) {
      if (error instanceof IllegalTaskCommandError) {
        return reply.code(409).send({ error: "no active execution to abort" });
      }
      throw error;
    }

    const activeExecution = activeExecutions.get(task.id);
    const runtimeBinding = storage.getRuntimeBinding(task.id);
    if (runtimeBinding) {
      const aborted = await options.runtimeAdapter?.abort(runtimeBinding);
      if (aborted === false && runtimeBinding.runtime.ownership === "managed") {
        await options.runtimeAdapter?.kill?.(runtimeBinding);
      }
    }
    const latestTask = storage.getTask(task.id);
    if (!latestTask || (activeExecution && activeExecutions.get(task.id) !== activeExecution) || !isExecutionStage(latestTask.stage)) {
      return { task: latestTask ?? task };
    }
    activeExecutions.delete(task.id);
    updateRuntimeStatus(storage, task.id, "cancelled");
    const nextState = executeTaskCommand(taskStateFromTask(latestTask), { type: "abort_execution" });
    const updatedTask = storage.updateTaskStage(latestTask.id, nextState.stage, new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", nextState.stage, { reason: "user_abort" });
    return { task: updatedTask };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/cancel", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    try {
      executeTaskCommand(taskStateFromTask(task), { type: "abort_execution" });
    } catch (error) {
      if (error instanceof IllegalTaskCommandError) {
        return reply.code(409).send({ error: "no active execution to abort" });
      }
      throw error;
    }

    const activeExecution = activeExecutions.get(task.id);
    const runtimeBinding = storage.getRuntimeBinding(task.id);
    if (runtimeBinding) {
      const aborted = await options.runtimeAdapter?.abort(runtimeBinding);
      if (aborted === false && runtimeBinding.runtime.ownership === "managed") {
        await options.runtimeAdapter?.kill?.(runtimeBinding);
      }
    }
    const latestTask = storage.getTask(task.id);
    if (!latestTask || (activeExecution && activeExecutions.get(task.id) !== activeExecution) || !isExecutionStage(latestTask.stage)) {
      return { task: latestTask ?? task };
    }
    activeExecutions.delete(task.id);
    updateRuntimeStatus(storage, task.id, "cancelled");
    const nextState = executeTaskCommand(taskStateFromTask(latestTask), { type: "abort_execution" });
    const updatedTask = storage.updateTaskStage(latestTask.id, nextState.stage, new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", nextState.stage, { reason: "user_cancel" });
    return { task: updatedTask };
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/retry", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    if (!["failed", "cancelled"].includes(task.stage)) {
      return reply.code(409).send({ error: "task is not retryable from current stage" });
    }

    const retryBinding = storage.getRuntimeBinding(task.id);
    if (retryBinding) {
      storage.updateRuntimeBinding(task.id, {
        runtime: { ...retryBinding.runtime, status: "ready", currentExecutionRunId: undefined },
        updatedAt: new Date().toISOString()
      });
    }
    const updatedTask = storage.updateTaskStage(task.id, "executing", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "executing", { reason: "retry_requested" });
    return { task: updatedTask };
  });

  app.post<{
    Params: { id: string };
    Body: { decision?: "allow" | "deny"; reply?: RuntimePermissionReply["reply"]; message?: string; permissionId?: string };
  }>(
    "/api/tasks/:id/permissions",
    async (request, reply) => {
      const task = storage.getTask(request.params.id);
      if (!task) {
        return taskNotFound(reply);
      }

      let nextState;
      try {
        nextState = executeTaskCommand(taskStateFromTask(task), { type: "resolve_permission" });
      } catch (error) {
        if (!(error instanceof IllegalTaskCommandError)) {
          throw error;
        }
        const resolvedPermission = storage
          .listPermissionRequests(task.id)
          .find((record) => record.id === request.body.permissionId && record.status === "resolved");
        if (resolvedPermission) {
          return { accepted: false, alreadyResolved: true, task };
        }
        return reply.code(409).send({ error: "task is not waiting for permission" });
      }

      const runtimeReply = mapPermissionReply(request.body);
      if (!runtimeReply) {
        return reply.code(400).send({ error: "reply must be once, always, or reject" });
      }

      const runtimeBinding = storage.getRuntimeBinding(task.id);
      const permission = findPendingPermission(storage, task.id, request.body.permissionId);
      if (!permission) {
        return reply.code(404).send({ error: "permission not found" });
      }
      if (runtimeBinding) {
        await options.runtimeAdapter?.respondPermission(runtimeBinding, permission.backendPermissionId, runtimeReply);
      }
      const existingPermissionRecord = storage
        .listPermissionRequests(task.id)
        .find((record) => record.id === permission.publicPermissionId && record.status === "pending");
      if (existingPermissionRecord) {
        storage.resolvePermissionRequest(permission.publicPermissionId, {
          status: "resolved",
          response: runtimeReply.reply,
          resolvedAt: new Date().toISOString()
        });
      }
      appendEvent(storage, task.id, "permission_resolved", task.stage, {
        permissionId: permission.publicPermissionId,
        decision: runtimeReply.reply,
        ...(runtimeReply.message ? { message: runtimeReply.message } : {})
      });
      const updatedTask = storage.updateTaskStage(task.id, nextState.stage, new Date().toISOString());
      appendEvent(storage, task.id, "stage_transitioned", nextState.stage, { reason: "permission_resolved" });
      return { accepted: true, task: updatedTask };
    }
  );

  app.get<{ Params: { id: string } }>("/api/tasks/:id/permissions", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    await reconcileRuntimeBlockingInteractions(storage, options, task);
    const resolvedIds = new Set(
      storage
        .listEvents(task.id)
        .filter((event) => event.type === "permission_resolved" && typeof event.payload.permissionId === "string")
        .map((event) => event.payload.permissionId as string)
    );
    const permissions = pendingPermissionsForTask(storage, task.id, resolvedIds);

    return { permissions };
  });

  app.post<{ Params: { id: string }; Body: { questionId?: string; answers?: string[][] } }>(
    "/api/tasks/:id/questions",
    async (request, reply) => {
      const task = storage.getTask(request.params.id);
      if (!task) {
        return taskNotFound(reply);
      }

      const answers = request.body.answers;
      if (!Array.isArray(answers) || answers.some((answer) => !Array.isArray(answer) || answer.some((value) => typeof value !== "string"))) {
        return reply.code(400).send({ error: "answers must be an array of string arrays" });
      }

      const question = findPendingQuestion(storage, task.id, request.body.questionId);
      if (!question) {
        if (isClosedQuestion(storage, task.id, request.body.questionId)) {
          return { accepted: false, alreadyResolved: true };
        }
        return reply.code(404).send({ error: "question not found" });
      }

      const runtimeBinding = storage.getRuntimeBinding(task.id);
      if (!runtimeBinding || !options.runtimeAdapter?.respondQuestion) {
        return reply.code(501).send({ error: "runtime question reply is not configured" });
      }

      await options.runtimeAdapter.respondQuestion(runtimeBinding, question.backendQuestionId, answers);
      const existingQuestionRecord = storage
        .listQuestionRequests(task.id)
        .find((record) => record.id === question.publicQuestionId && record.status === "pending");
      if (existingQuestionRecord) {
        storage.resolveQuestionRequest(question.publicQuestionId, {
          status: "answered",
          answers,
          resolvedAt: new Date().toISOString()
        });
      }
      appendEvent(storage, task.id, "message_received", task.stage, {
        subtype: "question_answered",
        questionId: question.publicQuestionId,
        answers
      });
      return { accepted: true };
    }
  );

  app.post<{ Params: { id: string; questionId: string } }>("/api/tasks/:id/questions/:questionId/reject", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const question = findPendingQuestion(storage, task.id, request.params.questionId);
    if (!question) {
      if (isClosedQuestion(storage, task.id, request.params.questionId)) {
        return { accepted: false, alreadyResolved: true };
      }
      return reply.code(404).send({ error: "question not found" });
    }

    const runtimeBinding = storage.getRuntimeBinding(task.id);
    if (!runtimeBinding || !options.runtimeAdapter?.rejectQuestion) {
      return reply.code(501).send({ error: "runtime question reject is not configured" });
    }

    await options.runtimeAdapter.rejectQuestion(runtimeBinding, question.backendQuestionId);
    const existingQuestionRecord = storage
      .listQuestionRequests(task.id)
      .find((record) => record.id === question.publicQuestionId && record.status === "pending");
    if (existingQuestionRecord) {
      storage.resolveQuestionRequest(question.publicQuestionId, {
        status: "rejected",
        answers: [],
        resolvedAt: new Date().toISOString()
      });
    }
    appendEvent(storage, task.id, "message_received", task.stage, {
      subtype: "question_rejected",
      questionId: question.publicQuestionId
    });
    return { accepted: true };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/diff", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_artifact");
    if (!change) {
      return { files: [], unifiedDiff: "", source: "no_change_artifact" };
    }

    return {
      files: change.filesChanged.map((file) => file.path),
      unifiedDiff: change.patch,
      source: "change_artifact"
    };
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/logs", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const events = storage.listEvents(task.id).map(publicEvent);
    return {
      events,
      text: events.map((event) => `${event.createdAt} ${event.stage} ${event.type}`).join("\n")
    };
  });

  app.post<{ Params: { id: string }; Body: { cwd?: string } }>("/api/tasks/:id/verify", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    const runtimeBinding = storage.getRuntimeBinding(task.id);
    const cwd = runtimeBinding?.worktree.path ?? request.body.cwd?.trim();
    if (!cwd) {
      return reply.code(409).send({ error: "verification cwd is required" });
    }

    const dsl = latestArtifactPayload<RequirementDsl>(storage, task.id, "dsl");
    if (!dsl) {
      return reply.code(409).send({ error: "task has no DSL artifact to verify" });
    }

    storage.updateTaskStage(task.id, "verifying", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "verifying", { reason: "verify_requested" });
    const report = runVerifier({ cwd, commands: dsl.verify.commands, run: options.verifyRun });
    const artifact = storage.saveArtifact({ taskId: task.id, kind: "verify_report", payload: report });
    appendEvent(storage, task.id, "verification_completed", "verifying", { status: report.status, artifactId: artifact.record.id });
    const updatedTask = storage.updateTaskStage(task.id, report.status === "passed" ? "verified" : "failed", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", updatedTask.stage, { reason: "verification_completed" });

    return { task: updatedTask, artifact: artifact.record, report };
  });

  app.post<{ Params: { id: string }; Body?: CreatePrRequest }>("/api/tasks/:id/pr", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return createPrForTask(storage, options, task, request.body ?? {}, reply);
  });

  app.post<{ Params: { id: string }; Body?: CreatePrRequest }>("/api/tasks/:id/create-pr", async (request, reply) => {
    const task = storage.getTask(request.params.id);
    if (!task) {
      return taskNotFound(reply);
    }

    return createPrForTask(storage, options, task, request.body ?? {}, reply);
  });

  return app;
}

async function runtimeStatusForOptions(options: BuildApiAppOptions): Promise<RuntimeStatusReport> {
  if (options.runtimeStatus) {
    return probeRuntimeStatus(options, options.runtimeStatus);
  }

  const requireRuntime = options.requireRuntime === true;
  const runtimeAdapterConfigured = Boolean(options.runtimeAdapter);
  const sandboxRepoConfigured = Boolean(options.bindRuntime);
  const missing = [
    ...(requireRuntime && !sandboxRepoConfigured ? ["VELA_SANDBOX_REPO_PATH"] : []),
    ...(requireRuntime && !runtimeAdapterConfigured ? ["VELA_OPENCODE_SERVER_URL"] : [])
  ];
  const mode: RuntimeStatusMode = missing.length > 0 ? "misconfigured" : requireRuntime && sandboxRepoConfigured && runtimeAdapterConfigured ? "full_runtime" : "chat_only";

  return probeRuntimeStatus(options, {
    mode,
    requireRuntime,
    sandboxRepoConfigured,
    opencodeServerConfigured: runtimeAdapterConfigured,
    runtimeAdapterConfigured,
    missing
  });
}

async function probeRuntimeStatus(options: BuildApiAppOptions, report: RuntimeStatusReport): Promise<RuntimeStatusReport> {
  if (report.mode !== "full_runtime" || !report.opencodeServerUrl) {
    return report;
  }

  try {
    const response = await fetchOpenCodeStatus(options.fetch ?? fetch, report.opencodeServerUrl);
    if (response.ok) {
      return { ...report, opencodeServerReachable: true };
    }
    return runtimeUnreachable(report, `OpenCode server health check returned HTTP ${response.status}.`);
  } catch (error) {
    return runtimeUnreachable(report, `OpenCode server is unreachable: ${formatUnknownError(error)}`);
  }
}

async function fetchOpenCodeStatus(fetchImpl: typeof fetch, serverUrl: string): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    return await fetchImpl(new URL("/session/status", serverUrl).toString(), { method: "GET", signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function runtimeUnreachable(report: RuntimeStatusReport, reason: string): RuntimeStatusReport {
  return {
    ...report,
    mode: "unreachable",
    opencodeServerReachable: false,
    runtimeUnavailableReason: reason
  };
}

async function createPrForTask(
  storage: SqliteStorage,
  options: BuildApiAppOptions,
  task: Task,
  request: CreatePrRequest,
  reply: FastifyReply
) {
  const existingPrRecord = currentArtifactRecord(storage, task.id, "pr_artifact");
  const existingPr = existingPrRecord ? (storage.getArtifact(existingPrRecord.id)?.payload as PrArtifact | undefined) : undefined;
  if (existingPr) {
    return {
      task,
      artifact: existingPrRecord,
      pr: existingPr,
      idempotent: true
    };
  }

  let nextState;
  try {
    nextState = executeTaskCommand(taskStateFromTask(task), { type: "create_pr" });
  } catch (error) {
    if (error instanceof IllegalTaskCommandError) {
      return reply.code(409).send({ error: "task is not ready for PR creation" });
    }
    throw error;
  }

  const binding = storage.getRuntimeBinding(task.id);
  if (!binding) {
    return reply.code(409).send({ error: "task has no runtime binding" });
  }

  const createPr = options.createPr ?? createGithubPrProvider(options, binding);
  if (!createPr) {
    return reply.code(501).send({ error: "github PR creation is not wired through the API yet" });
  }

  const changeArtifact = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_artifact");
  if (!changeArtifact) {
    return reply.code(409).send({ error: "task has no change artifact" });
  }

  const verifyReport = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  if (!verifyReport) {
    return reply.code(409).send({ error: "task has no verify report" });
  }

  let pr: PrArtifact;
  try {
    pr = await createPr({ task, binding, changeArtifact, verifyReport, request });
  } catch (error) {
    const kind = mapGithubError(error as { status?: number });
    appendEvent(storage, task.id, "error", task.stage, { error: kind });
    return reply.code(502).send({ error: kind });
  }
  const artifact = storage.saveArtifact({ taskId: task.id, kind: "pr_artifact", payload: pr });
  const deliveryMemory = buildDeliveryMemory(storage, task.id);
  if (deliveryMemory) {
    storage.createDeliveryMemory(deliveryMemory);
  }
  const updatedTask = storage.updateTaskStage(task.id, nextState.stage, new Date().toISOString());
  appendEvent(storage, task.id, "pr_created", nextState.stage, {
    artifactId: artifact.record.id,
    url: pr.url,
    status: pr.status
  });
  appendEvent(storage, task.id, "stage_transitioned", nextState.stage, { reason: "pr_created" });

  return {
    task: updatedTask,
    artifact: artifact.record,
    pr,
    idempotent: false
  };
}

function createGithubPrProvider(options: BuildApiAppOptions, binding?: TaskRuntimeBinding): BuildApiAppOptions["createPr"] | undefined {
  const env = options.githubEnv ?? process.env;
  const explicitProvider = env.VELA_GITHUB_PR_PROVIDER?.trim();
  const token = env.VELA_GITHUB_TOKEN ?? env.GITHUB_TOKEN;
  const repoConfig = parseGithubRepo(env.VELA_GITHUB_REPO ?? env.GITHUB_REPO) ?? inferGithubRepoFromRuntime(binding, options.gitRun);
  const owner = env.VELA_GITHUB_OWNER ?? repoConfig?.owner;
  const repo = env.VELA_GITHUB_REPO_NAME ?? repoConfig?.repo;
  const provider = explicitProvider || (token ? "api" : owner && repo ? "gh" : "");
  if (!owner || !repo || (provider !== "gh" && !token)) {
    return undefined;
  }

  return async ({ task, binding, request }) => {
    const commit = commitAndPushBranch({
      cwd: binding.worktree.path,
      branch: request.headBranch?.trim() || binding.worktree.branch,
      message: `Vela: ${task.title}`,
      run: options.gitRun
    });
    const baseBranch = request.baseBranch?.trim() || env.VELA_GITHUB_BASE_BRANCH || env.GITHUB_BASE_BRANCH || "main";
    const title = request.title?.trim() || task.title;
    const body = request.body ?? "Created by Vela.";

    if (provider === "gh") {
      return createPullRequestArtifactWithGh({
        cwd: binding.worktree.path,
        owner,
        repo,
        headBranch: commit.branch,
        baseBranch,
        title,
        body,
        commitSha: commit.commitSha,
        run: options.ghRun
      });
    }

    return createPullRequestArtifact({
      octokit: {
        async request(_route, prRequest) {
          const fetchImpl = options.fetch ?? fetch;
          const response = await fetchImpl(`https://api.github.com/repos/${prRequest.owner}/${prRequest.repo}/pulls`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              accept: "application/vnd.github+json",
              "content-type": "application/json"
            },
            body: JSON.stringify({
              title: prRequest.title,
              head: prRequest.head,
              base: prRequest.base,
              body: prRequest.body
            })
          });

          if (!response.ok) {
            const error = new Error(`GitHub PR request failed: ${response.status}`) as Error & { status?: number };
            error.status = response.status;
            throw error;
          }

          return { data: (await response.json()) as { number: number; html_url: string } };
        }
      },
      owner,
      repo,
      headBranch: commit.branch,
      baseBranch,
      title,
      body,
      commitSha: commit.commitSha
    });
  };
}

function parseGithubRepo(value: string | undefined): { owner: string; repo: string } | undefined {
  const [owner, repo] = value?.split("/", 2) ?? [];
  if (!owner || !repo) {
    return undefined;
  }

  return { owner, repo };
}

function inferGithubRepoFromRuntime(binding: TaskRuntimeBinding | undefined, run?: GitRunner): { owner: string; repo: string } | undefined {
  if (!binding) {
    return undefined;
  }

  try {
    const remoteUrl = (run ?? defaultGitRun)(binding.worktree.path, ["remote", "get-url", "origin"]).stdout.trim();
    return parseGithubRemoteUrl(remoteUrl);
  } catch {
    return undefined;
  }
}

function defaultGitRun(cwd: string, args: string[]): { stdout: string } {
  return {
    stdout: execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    })
  };
}

function parseGithubRemoteUrl(value: string): { owner: string; repo: string } | undefined {
  const normalized = value.trim();
  const sshMatch = /^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/.exec(normalized);
  if (sshMatch?.[1] && sshMatch[2]) {
    return { owner: sshMatch[1], repo: stripGitSuffix(sshMatch[2]) };
  }

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return undefined;
  }

  if (url.hostname !== "github.com") {
    return undefined;
  }
  const [owner, repo] = url.pathname.replace(/^\/+/, "").split("/", 2);
  if (!owner || !repo) {
    return undefined;
  }
  return { owner, repo: stripGitSuffix(repo) };
}

function stripGitSuffix(repo: string): string {
  return repo.endsWith(".git") ? repo.slice(0, -4) : repo;
}

function publicTaskListItem(task: Task) {
  return {
    id: task.id,
    title: task.title,
    stage: task.stage,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    archivedAt: task.archivedAt ?? null
  };
}

function publicDeliveryMemory(memory: DeliveryMemoryRecord) {
  return {
    id: memory.id,
    taskId: memory.taskId,
    requirementSummary: memory.requirementSummary,
    decisions: memory.decisions,
    moduleMap: memory.moduleMap,
    issues: memory.issues,
    verification: memory.verification,
    tags: memory.tags,
    createdAt: memory.createdAt
  };
}

function buildDeliveryMemory(storage: SqliteStorage, taskId: string): DeliveryMemoryRecord | undefined {
  const requirement = latestArtifactPayload<RequirementArtifact>(storage, taskId, "requirement");
  const dsl = latestArtifactPayload<RequirementDsl>(storage, taskId, "dsl");
  const context = latestArtifactPayload<ContextManifest>(storage, taskId, "context_manifest");
  const plan = latestArtifactPayload<DeliveryPlan>(storage, taskId, "delivery_plan");
  const change = latestArtifactPayload<ChangeArtifact>(storage, taskId, "change_artifact");
  const verify = latestArtifactPayload<VerifyReport>(storage, taskId, "verify_report");
  if (!requirement || !dsl || !change || !verify) {
    return undefined;
  }

  const moduleMap = [
    ...(context?.files.map((file) => ({ path: file.path, role: file.role, reason: file.reason })) ?? []),
    ...change.filesChanged.map((file) => ({
      path: file.path,
      role: "changed_file",
      reason: `${file.changeType} in accepted delivery`
    }))
  ];

  return {
    id: `memory-${taskId}`,
    taskId,
    requirementSummary: requirement.summary,
    decisions: uniqueStrings([
      `intent:${dsl.intent}`,
      `entity:${dsl.entity}`,
      `layers:${dsl.layers.join(",")}`,
      `backendChange:${dsl.constraints.backendChange}`,
      `persistence:${dsl.constraints.persistence}`,
      ...(plan?.steps.slice(0, 5) ?? [])
    ]),
    moduleMap: uniqueModules(moduleMap),
    issues: uniqueStrings([
      ...requirement.outOfScope.map((item) => `out_of_scope:${item}`),
      ...(plan?.risks.map((risk) => `risk:${risk}`) ?? []),
      ...change.riskFlags.map((risk) => `change_risk:${risk}`),
      ...verify.commands.flatMap((command) => (command.failedReason ? [`verify:${command.failedReason}`] : []))
    ]),
    verification: verify.commands.map((command) => `${command.command}: ${command.status}`),
    tags: uniqueStrings([
      dsl.intent,
      dsl.entity,
      ...dsl.layers,
      ...dsl.fields.map((field) => field.name),
      ...dsl.surfaces.map((surface) => surface.kind),
      ...change.filesChanged.map((file) => file.path)
    ]),
    createdAt: new Date().toISOString()
  };
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function uniqueModules(modules: DeliveryMemoryRecord["moduleMap"]): DeliveryMemoryRecord["moduleMap"] {
  const seen = new Set<string>();
  return modules.filter((entry) => {
    if (seen.has(entry.path)) {
      return false;
    }
    seen.add(entry.path);
    return true;
  });
}

function artifactsForTask(storage: SqliteStorage, taskId: string) {
  return storage
    .listArtifactRecords(taskId)
    .sort((left, right) => artifactOrder.indexOf(left.kind) - artifactOrder.indexOf(right.kind))
    .map((record) => {
      const stored = storage.getArtifact(record.id);
      return {
        ...record,
        payload: stored?.payload
      };
    });
}

type PublicArtifactGateStatus = "pending" | "ready" | "stale";

const requiredArtifactGates: readonly ArtifactKind[] = [
  "requirement",
  "requirement_boundary_claims",
  "context_manifest",
  "delivery_plan",
  "change_artifact",
  "verify_report"
];

function artifactGatesForTask(storage: SqliteStorage, taskId: string) {
  return {
    schemaVersion: "vela.artifact_gates.v1",
    taskId,
    sessionContinuity: "same_primary_session",
    artifactWorkspace: buildVelaArtifactWorkspace(taskId),
    gates: artifactOrder.map((kind) => artifactGateForKind(storage, taskId, kind))
  };
}

function artifactWorkspaceForTask(storage: SqliteStorage, task: Task) {
  const workspace = buildVelaArtifactWorkspace(task.id);
  const binding = storage.getRuntimeBinding(task.id);
  const files = Object.entries(workspace.files).map(([key, path]) => ({
    key,
    label: artifactWorkspaceFileLabel(key),
    path,
    content: binding ? (readWorkspaceArtifactText(binding.worktree.path, path) ?? "") : ""
  }));
  return {
    schemaVersion: "vela.artifact_workspace.v1",
    taskId: task.id,
    sessionContinuity: "same_primary_session",
    root: workspace.root,
    files
  };
}

function artifactWorkspaceFileLabel(key: string): string {
  switch (key) {
    case "plan":
      return "计划";
    default:
      return key;
  }
}

function artifactGateForKind(storage: SqliteStorage, taskId: string, kind: ArtifactKind) {
  const record = currentArtifactRecord(storage, taskId, kind);
  const status: PublicArtifactGateStatus = record ? (record.status === "current" ? "ready" : "stale") : "pending";
  return {
    kind,
    label: artifactGateLabel(kind),
    required: requiredArtifactGates.includes(kind),
    ready: status === "ready",
    status,
    ...(record ? { source: artifactGateSource(storage, record.id) } : {}),
    ...(record ? { artifactId: record.id, version: record.version } : {})
  };
}

function artifactGateLabel(kind: ArtifactKind): string {
  switch (kind) {
    case "requirement":
      return "需求";
    case "requirement_boundary_claims":
      return "需求边界";
    case "dsl":
      return "任务结构";
    case "skill_match":
      return "方法论";
    case "context_manifest":
      return "上下文证据";
    case "delivery_plan":
      return "交付计划";
    case "opencode_execution":
      return "执行会话";
    case "change_artifact":
      return "文件改动";
    case "verify_report":
      return "验收记录";
    case "pr_artifact":
      return "PR";
  }
}

function artifactGateSource(storage: SqliteStorage, artifactId: string): "artifact_workspace" | "artifact_record" {
  const artifact = storage.getArtifact(artifactId);
  return artifact?.path.startsWith(".vela/tasks/") ? "artifact_workspace" : "artifact_record";
}

async function syncPlanningArtifactsFromWorkspace(
  storage: SqliteStorage,
  options: BuildApiAppOptions,
  task: Task
): Promise<{ synced: boolean; task: Task }> {
  const currentContext = currentArtifactRecord(storage, task.id, "context_manifest");
  const currentPlan = currentArtifactRecord(storage, task.id, "delivery_plan");
  const currentContextFromWorkspace = currentContext ? artifactGateSource(storage, currentContext.id) === "artifact_workspace" : false;
  const currentPlanFromWorkspace = currentPlan ? artifactGateSource(storage, currentPlan.id) === "artifact_workspace" : false;
  if (currentContextFromWorkspace && currentPlanFromWorkspace) {
    return { synced: false, task };
  }

  const binding = storage.getRuntimeBinding(task.id);
  if (!binding) {
    return { synced: false, task };
  }

  const workspace = buildVelaArtifactWorkspace(task.id);
  const planText = readWorkspaceArtifactText(binding.worktree.path, workspace.files.plan);
  if (!planText?.trim()) {
    return { synced: false, task };
  }
  if (!isWorkspacePlanReady(planText)) {
    return { synced: false, task };
  }

  const rawRequirement = rawRequirementForTask(storage, task) ?? task.title;
  const existingRequirement = latestArtifactPayload<RequirementArtifact>(storage, task.id, "requirement");
  const dsl = latestArtifactPayload<RequirementDsl>(storage, task.id, "dsl") ?? buildRequirementDsl(rawRequirement);
  const requirement = existingRequirement ?? buildRequirementArtifact(rawRequirement, dsl);
  const requirementClaims =
    latestArtifactPayload<RequirementBoundaryClaim[]>(storage, task.id, "requirement_boundary_claims") ?? buildRequirementBoundaryClaims(requirement);
  const planningArtifacts = buildVelaPlanningArtifactsFromWorktree({
    requirement,
    dsl,
    binding
  });
  const selectedWorkspacePaths = extractWorkspacePathsFromMarkdown(planText);
  const contextManifest = withWorkspaceSelectedFiles(planningArtifacts.contextManifest, binding, selectedWorkspacePaths);
  const deliveryPlan = deliveryPlanFromWorkspaceMarkdown(planText, planningArtifacts.deliveryPlan, contextManifest, dsl);
  const planQuality = validateVelaPlanQuality({
    plan: deliveryPlan,
    dsl,
    contextManifest,
    requirementClaims
  });
  if (planQuality.status === "failed") {
    appendEvent(storage, task.id, "error", task.stage, {
      code: "workspace_plan_quality_failed",
      message: planQuality.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; "),
      issues: planQuality.issues
    });
    return { synced: false, task };
  }

  const requirementRecord =
    currentArtifactRecord(storage, task.id, "requirement") ??
    storage.saveArtifact({ taskId: task.id, kind: "requirement", payload: requirement }).record;
  if (!currentArtifactRecord(storage, task.id, "requirement_boundary_claims")) {
    storage.saveArtifact({ taskId: task.id, kind: "requirement_boundary_claims", payload: requirementClaims });
  }
  if (!currentArtifactRecord(storage, task.id, "dsl")) {
    storage.saveArtifact({ taskId: task.id, kind: "dsl", payload: dsl });
  }
  if (!currentArtifactRecord(storage, task.id, "skill_match")) {
    storage.saveArtifact({ taskId: task.id, kind: "skill_match", payload: planningArtifacts.skillMatch });
  }

  let contextRecord = currentContextFromWorkspace ? currentContext : undefined;
  if (!contextRecord) {
    contextRecord = storage.saveArtifact({
      taskId: task.id,
      kind: "context_manifest",
      path: workspace.files.plan,
      payload: contextManifest
    }).record;
    appendEvent(storage, task.id, "artifact_recorded", "context_ready", {
      artifactId: contextRecord.id,
      kind: "context_manifest",
      status: contextRecord.status,
      source: "artifact_workspace",
      selectedFiles: contextManifest.files.map((file) => file.path)
    });
  }

  let planRecord = currentPlanFromWorkspace ? currentPlan : undefined;
  if (!planRecord) {
    planRecord = storage.saveArtifact({
      taskId: task.id,
      kind: "delivery_plan",
      path: workspace.files.plan,
      payload: deliveryPlan
    }).record;
    appendEvent(storage, task.id, "artifact_recorded", "plan_ready", {
      artifactId: planRecord.id,
      kind: "delivery_plan",
      status: planRecord.status,
      source: "artifact_workspace",
      plannedFiles: deliveryPlan.files
    });
  }

  const canPromoteToWaitingUser = [
    "created",
    "clarifying",
    "requirement_ready",
    "dsl_ready",
    "skill_matched",
    "context_ready",
    "plan_ready"
  ].includes(task.stage);
  const updatedTask = canPromoteToWaitingUser ? storage.updateTaskStage(task.id, "waiting_user", new Date().toISOString()) : task;
  if (canPromoteToWaitingUser) {
    appendEvent(storage, task.id, "stage_transitioned", "waiting_user", {
      reason: "artifact_workspace_synced",
      requirementArtifactId: requirementRecord.id,
      contextArtifactId: contextRecord.id,
      planArtifactId: planRecord.id
    });
  }

  return { synced: true, task: updatedTask };
}

function latestPlanQualityFailure(storage: SqliteStorage, taskId: string): { code: string; message?: string; issues: PlanQualityIssue[] } | undefined {
  for (const event of [...storage.listEvents(taskId)].reverse()) {
    if (event.type !== "error") {
      continue;
    }
    const code = typeof event.payload.code === "string" ? event.payload.code : "";
    if (code !== "workspace_plan_quality_failed" && code !== "plan_quality_failed") {
      continue;
    }
    const issues = normalizePlanQualityIssues(event.payload.issues);
    return {
      code,
      message: typeof event.payload.message === "string" ? event.payload.message : undefined,
      issues: issues.length > 0 ? issues : [{ code: "missing_plan", message: "Plan quality gate failed." }]
    };
  }
  return undefined;
}

function normalizePlanQualityIssues(value: unknown): PlanQualityIssue[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((issue) => {
      if (!issue || typeof issue !== "object") {
        return undefined;
      }
      const code = (issue as { code?: unknown }).code;
      const message = (issue as { message?: unknown }).message;
      if (typeof code !== "string" || !code.trim()) {
        return undefined;
      }
      return {
        code: code as PlanQualityIssue["code"],
        message: typeof message === "string" && message.trim() ? message : code
      };
    })
    .filter((issue): issue is PlanQualityIssue => Boolean(issue));
}

function buildPlanRevisionPrompt(task: Task, failure: { code: string; message?: string; issues: PlanQualityIssue[] }): string {
  const workspace = buildVelaArtifactWorkspace(task.id);
  const issueLines = failure.issues.map((issue) => `- ${issue.code}: ${issue.message}`).join("\n");
  return [
    "请修订当前 Vela living plan。",
    "",
    `当前计划文件：\`${workspace.files.plan}\`。`,
    "Vela 质量门认为这份计划还不能交给用户批准执行，问题如下：",
    issueLines,
    "",
    "请继续使用当前 OpenCode planning session 处理，不要修改产品源码。",
    "如果这些问题可以通过补充仓库上下文、目标文件、测试文件或验证方式解决，请直接重写同一个 plan.md，并在末尾保留 `<!-- vela:plan-ready -->`。",
    "如果需要用户确认实现边界、验收标准或产品行为，请使用 OpenCode 原生 Question 主动提问，并在 plan.md 中记录待确认点；在问题解决前不要加入 ready marker。",
    "请用中文面向用户说明你为什么修订计划；文件路径、命令和 issue code 可以保留原文。"
  ].join("\n");
}

function rawRequirementForTask(storage: SqliteStorage, task: Task): string | undefined {
  const requirement = latestArtifactPayload<RequirementArtifact>(storage, task.id, "requirement");
  if (requirement?.rawRequirement.trim()) {
    return requirement.rawRequirement.trim();
  }
  for (const event of storage.listEvents(task.id)) {
    const raw = typeof event.payload.requirement === "string" ? event.payload.requirement.trim() : "";
    if (raw) return raw;
  }
  return undefined;
}

function readWorkspaceArtifactText(worktreePath: string, relativePath: string): string | undefined {
  const absolutePath = safeWorkspacePath(worktreePath, relativePath);
  if (!absolutePath || !existsSync(absolutePath)) {
    return undefined;
  }
  try {
    return readFileSync(absolutePath, "utf8");
  } catch {
    return undefined;
  }
}

function safeWorkspacePath(worktreePath: string, relativePath: string): string | undefined {
  const root = resolvePath(worktreePath);
  const absolutePath = resolvePath(root, relativePath);
  const rel = relative(root, absolutePath);
  if (!rel || rel.startsWith("..") || rel.startsWith("/")) {
    return undefined;
  }
  return absolutePath;
}

function extractWorkspacePathsFromMarkdown(markdown: string): string[] {
  const candidates = new Set<string>();
  const codeSpanPattern = /`([^`\n]+)`/g;
  let currentDirectory: string | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const codeSpans = [...line.matchAll(codeSpanPattern)].map((match) => match[1] ?? "");
    const lineDirectory = codeSpans.find(isWorkspaceDirectoryPath);
    if (lineDirectory) {
      currentDirectory = normalizeWorkspaceDirectory(lineDirectory);
    }
    for (const span of codeSpans) {
      collectPathCandidate(candidates, span);
      if (isBasenameFilePath(span) && shouldJoinWithWorkspaceDirectory(line) && (lineDirectory || currentDirectory)) {
        collectPathCandidate(candidates, `${normalizeWorkspaceDirectory(lineDirectory ?? currentDirectory ?? "")}${span}`);
      }
    }
  }
  const inlinePathPattern = /(?:^|[\s([{])((?:frontend|backend|src|app|apps|packages)\/[A-Za-z0-9._@/+:-]+)/gm;
  for (const match of markdown.matchAll(inlinePathPattern)) {
    collectPathCandidate(candidates, match[1] ?? "");
  }
  return [...candidates];
}

function isWorkspaceDirectoryPath(path: string): boolean {
  const trimmed = path.trim();
  return (
    /^(?:frontend|backend|src|app|apps|packages)\//.test(trimmed) &&
    trimmed.endsWith("/") &&
    !trimmed.startsWith("/") &&
    !trimmed.includes("..") &&
    !trimmed.includes("*")
  );
}

function normalizeWorkspaceDirectory(path: string): string {
  return `${path.trim().replace(/\/+$/g, "")}/`;
}

function isBasenameFilePath(path: string): boolean {
  return /^[A-Za-z0-9._@+-]+\.[A-Za-z0-9]+$/.test(path.trim());
}

function shouldJoinWithWorkspaceDirectory(line: string): boolean {
  return /(?:新建|新增|创建|同目录|same directory|create|add)/i.test(line);
}

function collectPathCandidate(candidates: Set<string>, value: string): void {
  const path = value.trim().replace(/[),.;:]+$/g, "");
  if (!isConcreteWorkspaceFilePath(path)) {
    return;
  }
  candidates.add(path);
}

function isConcreteWorkspaceFilePath(path: string): boolean {
  return (
    path.includes("/") &&
    !path.startsWith("/") &&
    !path.startsWith(".vela/") &&
    !path.includes("..") &&
    !path.includes("*") &&
    !/\[[^\]]+\]/.test(path) &&
    /\.[A-Za-z0-9]+$/.test(path)
  );
}

function withWorkspaceSelectedFiles(
  contextManifest: ContextManifest,
  binding: TaskRuntimeBinding,
  selectedPaths: string[]
): ContextManifest {
  const existing = new Map(contextManifest.files.map((file) => [file.path, file]));
  for (const path of selectedPaths) {
    if (existing.has(path)) {
      continue;
    }
    existing.set(path, {
      path,
      role: "workspace_plan_target",
      reason: "Selected by the OpenCode planning artifact in the same Vela task session.",
      sha: workspaceFileSha(binding.worktree.path, path),
      selectedBy: "opencode_artifact_workspace",
      confidence: 0.85
    });
  }
  return {
    ...contextManifest,
    files: [...existing.values()],
    unknowns: uniqueStrings([
      ...contextManifest.unknowns,
      ...selectedPaths.filter((path) => !existsSync(safeWorkspacePath(binding.worktree.path, path) ?? "")).map((path) => `Planned file is not present yet: ${path}`)
    ])
  };
}

function workspaceFileSha(worktreePath: string, path: string): string {
  const absolutePath = safeWorkspacePath(worktreePath, path);
  if (!absolutePath || !existsSync(absolutePath)) {
    return `missing:${hashText(path).slice(0, 16)}`;
  }
  try {
    return hashText(readFileSync(absolutePath, "utf8"));
  } catch {
    return `unreadable:${hashText(path).slice(0, 16)}`;
  }
}

function deliveryPlanFromWorkspaceMarkdown(
  markdown: string,
  fallback: DeliveryPlan,
  contextManifest: ContextManifest,
  dsl: RequirementDsl
): DeliveryPlan {
  const steps = extractMarkdownBulletsFromSection(markdown, ["实施步骤", "执行步骤", "步骤", "Plan", "Implementation"]);
  const verificationScenarios = extractMarkdownBulletsFromSection(markdown, ["验证方式", "验证", "Verification", "Testing"]);
  const verifyCommands = extractVerifyCommands(markdown);
  return {
    ...fallback,
    files: contextManifest.files.map((file) => file.path),
    steps: uniqueStrings([...(steps.length > 0 ? steps : fallback.steps), ...verificationScenarios]).slice(0, 16),
    verifyCommands: verifyCommands.length > 0 ? verifyCommands : dsl.verify.commands,
    risks: uniqueStrings([...fallback.risks, "计划来自同一个 OpenCode primary session 写入的 Vela artifact workspace。"])
  };
}

function extractMarkdownBulletsFromSection(markdown: string, headings: string[]): string[] {
  const section = markdownSection(markdown, headings);
  const source = section || markdown;
  return source
    .split(/\r?\n/)
    .map((line) => /^\s*(?:[-*]|\d+[.)])\s+(.+?)\s*$/.exec(line)?.[1]?.trim())
    .filter((line): line is string => Boolean(line && !isConcreteWorkspaceFilePath(stripMarkdownCode(line)) && !looksLikeCommand(stripMarkdownCode(line))))
    .slice(0, 12);
}

function extractVerifyCommands(markdown: string): DeliveryPlan["verifyCommands"] {
  const section = markdownSection(markdown, ["验证方式", "验证", "Verification", "Testing"]);
  const source = section || markdown;
  const commands = new Set<string>();
  for (const match of source.matchAll(/`([^`\n]+)`/g)) {
    const command = (match[1] ?? "").trim();
    if (looksLikeCommand(command)) {
      commands.add(command);
    }
  }
  return [...commands].map((command) => ({ command, required: true }));
}

function markdownSection(markdown: string, headings: string[]): string {
  const lines = markdown.split(/\r?\n/);
  const normalizedHeadings = headings.map((heading) => heading.toLowerCase());
  let collecting = false;
  let collectingLevel = 0;
  const selected: string[] = [];
  for (const line of lines) {
    const headingMatch = /^\s{0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      if (collecting) {
        const level = (headingMatch[1] ?? "").length;
        if (level <= collectingLevel) {
          break;
        }
        continue;
      }
      const heading = stripMarkdownCode(headingMatch[2] ?? "").toLowerCase();
      collecting = normalizedHeadings.some((candidate) => heading.includes(candidate));
      collectingLevel = collecting ? (headingMatch[1] ?? "").length : 0;
      continue;
    }
    if (collecting) {
      selected.push(line);
    }
  }
  return selected.join("\n").trim();
}

function stripMarkdownCode(value: string): string {
  return value.replace(/`([^`]+)`/g, "$1").trim();
}

function looksLikeCommand(value: string): boolean {
  return /^(pnpm|npm|yarn|bun|uv|python|pytest|vitest|cargo|go|make)\b/.test(value.trim());
}

function snapshotForTask(storage: SqliteStorage, task: Task, options: { executionActive?: boolean } = {}) {
  const runtimeBinding = storage.getRuntimeBinding(task.id);
  const canUseExecutionControls = Boolean(runtimeBinding && isExecutionStage(task.stage));
  const executionActive = options.executionActive ?? false;
  const events = storage.listEvents(task.id).map(publicEvent);
  const requirement = latestArtifactPayload<RequirementArtifact>(storage, task.id, "requirement");
  const context = latestArtifactPayload<ContextManifest>(storage, task.id, "context_manifest");
  const plan = latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan");
  const change = latestArtifactPayload<ChangeArtifact>(storage, task.id, "change_artifact");
  const verify = latestArtifactPayload<VerifyReport>(storage, task.id, "verify_report");
  const pr = latestArtifactPayload<{ url?: string; status?: string }>(storage, task.id, "pr_artifact");
  const permissions = pendingPermissionsForTask(storage, task.id);
  const questions = pendingQuestionsForTask(storage, task.id);
  const attempts = storage.listExecutionRuns(task.id);

  return {
    task,
    artifacts: storage
      .listArtifactRecords(task.id)
      .sort((left, right) => artifactOrder.indexOf(left.kind) - artifactOrder.indexOf(right.kind)),
    events,
    plan: plan ? publicDeliveryPlan(plan) : null,
    evidence: publicTaskEvidence(context, plan, change),
    transcript: transcriptForSnapshot(events, task, requirement),
    blockingInteraction: blockingInteractionForSnapshot(events, task, requirement, permissions, questions),
    permissions,
    diff: change
      ? {
          files: change.filesChanged.map((file) => file.path),
          unifiedDiff: change.patch,
          source: "change_artifact"
        }
      : { files: [], unifiedDiff: "", source: "no_change_artifact" },
    logs: {
      lines: events.map(logLineForEvent)
    },
    runtimeTimeline: runtimeTimelineFromEvents(events),
	    verify: verify
	      ? {
	          status: verify.status,
	          commands: verify.commands.map((command) => ({ command: command.command, required: command.required, status: command.status }))
	        }
	      : null,
    pr: {
      status: pr?.status ?? (task.stage === "pr_ready" ? "ready" : "not_ready"),
      url: pr?.url ?? null
    },
    controls: {
      canStop: executionActive,
      canVerify: task.stage === "diff_ready" || task.stage === "audit_passed",
      canRetry: task.stage === "failed" || task.stage === "cancelled",
      canCreatePr: task.stage === "pr_ready",
      canRun: task.stage === "executing" && !executionActive
    },
    runtime: runtimeBinding
      ? {
          status: runtimeBinding.runtime.status,
          worktree: { branch: runtimeBinding.worktree.branch },
          currentAttemptId: runtimeBinding.runtime.currentExecutionRunId ?? null,
          attempts: attempts.map((attempt) => ({
            id: attempt.id,
            status: attempt.status,
            startedAt: attempt.startedAt,
            completedAt: attempt.completedAt
          })),
          controls: {
            canSteer: canUseExecutionControls,
            canStop: executionActive,
            canCreatePr: task.stage === "pr_ready"
          }
        }
      : null
  };
}

function publicDeliveryPlan(plan: DeliveryPlan) {
  return {
    goal: plan.goal,
    files: plan.files,
    steps: plan.steps,
    verifyCommands: plan.verifyCommands.map((command) => (typeof command === "string" ? command : command.command)),
    risks: plan.risks
  };
}

function openCodeShellTarget(input: {
  taskId: string;
  appUrl?: string;
  serverUrl: string;
  velaApiUrl?: string;
  velaHomeUrl?: string;
  debugChrome?: boolean;
  binding: TaskRuntimeBinding;
}) {
  const sessionId = input.binding.runtime.primarySessionRef.rawId;
  const sessionBound = !isPendingOpenCodeSessionRef(input.binding.runtime.primarySessionRef);
  const routePath = `/${openCodeRouteSlug(input.binding.worktree.path)}/session${sessionBound ? `/${encodeURIComponent(sessionId)}` : ""}`;
  const appUrl = normalizeOptionalUrl(input.appUrl);
  const baseHref = appUrl ? `${appUrl}${routePath}` : routePath;

  return {
    mode: "opencode_app" as const,
    taskId: input.taskId,
    appUrl,
    serverUrl: input.serverUrl,
    routePath,
    href: withOpenCodeLaunchParams(baseHref, {
      serverUrl: input.serverUrl,
      taskId: input.taskId,
      velaApiUrl: input.velaApiUrl,
      velaHomeUrl: input.velaHomeUrl,
      debugChrome: input.debugChrome
    }),
    sessionBound,
    runtimeStatus: input.binding.runtime.status,
    ownership: input.binding.runtime.ownership
  };
}

function buildTaskShellTarget(taskId: string, binding: TaskRuntimeBinding): TaskShellTarget {
  return {
    schemaVersion: "vela.task_shell_target.v1",
    taskId,
    mode: "opencode_app",
    href: `/api/tasks/${encodeURIComponent(taskId)}/shell-open`,
    runtimeStatus: binding.runtime.status,
    sessionBound: !isPendingOpenCodeSessionRef(binding.runtime.primarySessionRef)
  };
}

function normalizeOptionalUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.replace(/\/+$/, "");
}

function withOpenCodeLaunchParams(
  href: string,
  input: { serverUrl: string; taskId: string; velaApiUrl?: string; velaHomeUrl?: string; debugChrome?: boolean }
): string {
  const isAbsolute = /^https?:\/\//.test(href);
  const url = new URL(href, "http://vela.local");
  url.searchParams.set("server_url", input.serverUrl);
  url.searchParams.set("vela_task_id", input.taskId);
  if (input.velaApiUrl) {
    url.searchParams.set("vela_api_url", input.velaApiUrl);
  }
  if (input.velaHomeUrl) {
    url.searchParams.set("vela_home_url", input.velaHomeUrl);
  }
  if (input.debugChrome) {
    url.searchParams.set("vela_debug_chrome", "1");
  }
  return isAbsolute ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}

function requestOrigin(request: { protocol: string; headers: { host?: string | string[] } }): string | undefined {
  const host = Array.isArray(request.headers.host) ? request.headers.host[0] : request.headers.host;
  return host ? `${request.protocol}://${host}` : undefined;
}

function requestQueryParam(request: { query?: unknown }, key: string): string | undefined {
  if (!request.query || typeof request.query !== "object") {
    return undefined;
  }
  const value = (request.query as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function openCodeRouteSlug(directory: string): string {
  return Buffer.from(directory, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function publicTaskEvidence(context?: ContextManifest, plan?: DeliveryPlan, change?: ChangeArtifact) {
  return {
    contextFiles:
      context?.files.map((file) => ({
        path: file.path,
        role: file.role,
        reason: file.reason,
        confidence: file.confidence
      })) ?? [],
    plannedFiles: plan?.files ?? [],
    changedFiles: change?.filesChanged.map((file) => file.path) ?? []
  };
}

function reconcileInterruptedOpenCodeExecutions(storage: SqliteStorage): void {
  for (const task of storage.listTasks({ limit: 1000, view: "active" })) {
    if (!isExecutionStage(task.stage)) {
      continue;
    }
    const binding = storage.getRuntimeBinding(task.id);
    if (binding?.runtime.status !== "executing") {
      continue;
    }
    if (!latestArtifactPayload<ExecutionContract>(storage, task.id, "opencode_execution")) {
      continue;
    }

    const failedTask = storage.updateTaskStage(task.id, "failed", new Date().toISOString());
    appendEvent(storage, task.id, "error", failedTask.stage, {
      code: "execution_reconciled_after_restart",
      message:
        "Active OpenCode execution was interrupted by an API restart and cannot be safely reattached; retry the task to start a new execution."
    });
    appendEvent(storage, task.id, "stage_transitioned", failedTask.stage, { reason: "execution_reconciled_after_restart" });
    updateRuntimeStatus(storage, task.id, "failed");
  }
}

type TaskTranscriptEntry = {
  id: string;
  role: "user" | "assistant" | "system";
  text: unknown;
  question?: {
    answerMode: "clarification";
    questionId: string;
    questions: ClarificationQuestion[];
  };
};

type BlockingInteraction =
  | {
      kind: "question";
      source: "vela_clarification" | "opencode_runtime";
      question: Omit<NonNullable<TaskTranscriptEntry["question"]>, "answerMode"> & { answerMode: "clarification" | "runtime_question" };
    }
  | {
      kind: "permission";
      source: "opencode_runtime";
      permission: ReturnType<typeof pendingPermissionsForTask>[number];
    };

function transcriptForSnapshot(events: TaskEvent[], task: Task, requirement?: RequirementArtifact): TaskTranscriptEntry[] {
  const transcript = events
    .filter(isTranscriptEvent)
    .map((event): TaskTranscriptEntry => ({
      id: event.id,
      role: transcriptRoleForTaskEvent(event),
      text:
        event.type === "runtime_event"
          ? logLineForEvent(event)
          : transcriptTextForTaskEvent(event)
    }));

  if (task.stage === "clarifying" && requirement && requirement.clarificationQuestions.length > 0) {
    const questions = normalizeClarificationQuestions(requirement.clarificationQuestions);
    transcript.push({
      id: `${requirement.schemaVersion}:clarification-questions`,
      role: "system",
      text: `请确认：${questions.map((question) => question.question).join("；")}`,
      question: {
        answerMode: "clarification",
        questionId: `${requirement.schemaVersion}:clarification-questions`,
        questions
      }
    });
  }

  return transcript;
}

function transcriptRoleForTaskEvent(event: TaskEvent): TaskTranscriptEntry["role"] {
  if (event.type === "message_received" && event.payload.subtype === "agent_progress") {
    return "assistant";
  }
  if (event.type === "message_received") {
    return "user";
  }
  return "system";
}

function transcriptTextForTaskEvent(event: TaskEvent): string {
  if (event.type === "artifact_recorded" && Array.isArray(event.payload.selectedFiles)) {
    return `Context evidence: ${event.payload.selectedFiles.join(", ")}`;
  }
  if (event.type === "artifact_recorded" && Array.isArray(event.payload.plannedFiles)) {
    return `Plan files: ${event.payload.plannedFiles.join(", ")}`;
  }
  const message = event.payload.message ?? event.payload.requirement;
  return typeof message === "string" ? message : `${event.stage} ${event.type}`;
}

function blockingInteractionForSnapshot(
  events: TaskEvent[],
  task: Task,
  requirement: RequirementArtifact | undefined,
  permissions: ReturnType<typeof pendingPermissionsForTask>,
  questions: ReturnType<typeof pendingQuestionsForTask>
): BlockingInteraction | undefined {
  if (task.stage === "clarifying" && requirement && requirement.clarificationQuestions.length > 0) {
    return {
      kind: "question",
      source: "vela_clarification",
      question: {
        answerMode: "clarification",
        questionId: `${requirement.schemaVersion}:clarification-questions`,
        questions: normalizeClarificationQuestions(requirement.clarificationQuestions)
      }
    };
  }

  const pendingQuestion = questions[0];
  if (pendingQuestion) {
    return {
      kind: "question",
      source: "opencode_runtime",
      question: {
        answerMode: "runtime_question",
        questionId: pendingQuestion.id,
        questions: pendingQuestion.questions
      }
    };
  }

  const pendingPermission = permissions[0];
  if (pendingPermission) {
    return {
      kind: "permission",
      source: "opencode_runtime",
      permission: pendingPermission
    };
  }

  return undefined;
}

function normalizeClarificationQuestions(questions: RequirementArtifact["clarificationQuestions"]): ClarificationQuestion[] {
  return questions.map((question, index) => {
    if (typeof question === "string") {
      return {
        slot: `clarification-${index + 1}`,
        header: "",
        question,
        options: [],
        custom: true
      };
    }
    return {
      slot: question.slot,
      header: question.header ?? "",
      question: question.question,
      options: question.options ?? [],
      ...(question.multiple === undefined ? {} : { multiple: question.multiple }),
      custom: question.custom ?? true
    };
  });
}

function isInternalDiagnosticEvent(event: TaskEvent): boolean {
  return event.type === "message_received" && typeof event.payload.message === "string" && event.payload.message.startsWith("DSL fallback:");
}

function isTranscriptEvent(event: TaskEvent): boolean {
  if (isInternalDiagnosticEvent(event)) {
    return false;
  }
  if (event.type === "message_received") {
    return typeof event.payload.runtimeEvent !== "string";
  }
  if (event.type !== "runtime_event") {
    return true;
  }

  return typeof event.payload.subtype === "string" && event.payload.subtype.startsWith("runtime.tool.");
}

function pendingPermissionsForTask(storage: SqliteStorage, taskId: string, resolvedIds?: Set<string>) {
  const permissionEventPayloads = permissionEventPayloadsByPublicId(storage, taskId);
  const records = storage.listPermissionRequests(taskId);
  if (records.length > 0) {
    return records
      .filter((record) => record.status === "pending")
      .map((record) => {
        const eventPayload = permissionEventPayloads.get(record.id);
        return {
          id: record.id,
          title: eventPayload?.title ?? record.tool,
          command: eventPayload?.command ?? record.inputSummary,
          risk: eventPayload?.risk ?? record.riskLevel,
          patterns: stringArrayPayload(eventPayload?.patterns),
          always: stringArrayPayload(eventPayload?.always)
        };
      });
  }

  const resolved =
    resolvedIds ??
    new Set(
      storage
        .listEvents(taskId)
        .filter((event) => event.type === "permission_resolved" && typeof event.payload.permissionId === "string")
        .map((event) => event.payload.permissionId as string)
    );

  return storage
    .listEvents(taskId)
    .filter((event) => event.type === "permission_requested" && typeof event.payload.publicPermissionId === "string")
    .filter((event) => !resolved.has(event.payload.publicPermissionId as string))
    .map((event) => ({
      id: event.payload.publicPermissionId,
      title: event.payload.title,
      command: event.payload.command,
      risk: event.payload.risk,
      patterns: stringArrayPayload(event.payload.patterns),
      always: stringArrayPayload(event.payload.always)
    }));
}

function pendingQuestionsForTask(storage: SqliteStorage, taskId: string, resolvedIds?: Set<string>) {
  const records = storage.listQuestionRequests(taskId);
  if (records.length > 0) {
    return records
      .filter((record) => record.status === "pending")
      .map((record) => ({
        id: record.id,
        questions: normalizeClarificationQuestions(
          Array.isArray(record.payload.questions) ? (record.payload.questions as RequirementArtifact["clarificationQuestions"]) : []
        )
      }));
  }

  const resolved =
    resolvedIds ??
    new Set(
      storage
        .listEvents(taskId)
        .filter(
          (event) =>
            event.type === "message_received" &&
            (event.payload.subtype === "question_answered" || event.payload.subtype === "question_rejected") &&
            typeof event.payload.questionId === "string"
        )
        .map((event) => event.payload.questionId as string)
    );

  return storage
    .listEvents(taskId)
    .filter(
      (event) =>
        event.type === "message_received" &&
        event.payload.subtype === "question_requested" &&
        typeof event.payload.questionId === "string" &&
        !resolved.has(event.payload.questionId)
    )
    .map((event) => ({
      id: event.payload.questionId as string,
      questions: normalizeClarificationQuestions(
        Array.isArray(event.payload.questions) ? (event.payload.questions as RequirementArtifact["clarificationQuestions"]) : []
      )
    }));
}

function permissionEventPayloadsByPublicId(storage: SqliteStorage, taskId: string): Map<string, Record<string, unknown>> {
  return new Map(
    storage
      .listEvents(taskId)
      .filter((event) => event.type === "permission_requested" && typeof event.payload.publicPermissionId === "string")
      .map((event) => [event.payload.publicPermissionId as string, event.payload])
  );
}

async function reconcileRuntimeBlockingInteractions(storage: SqliteStorage, options: BuildApiAppOptions, task: Task): Promise<void> {
  if (!isExecutionStage(task.stage)) {
    return;
  }
  const runtimeBinding = storage.getRuntimeBinding(task.id);
  if (!runtimeBinding || !options.runtimeAdapter) {
    return;
  }

  if (options.runtimeAdapter.listPermissions) {
    try {
      const permissions = await options.runtimeAdapter.listPermissions(runtimeBinding);
      for (const permission of permissions.filter((entry) => entry.sessionID === runtimeBinding.runtime.primarySessionRef.rawId)) {
        if (!hasBackendPermissionRequest(storage, task.id, permission.id)) {
          appendRuntimePermissionRequest(storage, storage.getTask(task.id) ?? task, {
            permissionId: permission.id,
            sessionId: permission.sessionID,
            permission: permission.permission,
            patterns: permission.patterns,
            always: permission.always,
            metadata: permission.metadata
          });
        }
      }
    } catch {
      // Older OpenCode servers may not expose list endpoints; keep reconnect best-effort.
    }
  }

  if (options.runtimeAdapter.listQuestions) {
    try {
      const questions = await options.runtimeAdapter.listQuestions(runtimeBinding);
      for (const question of questions.filter((entry) => entry.sessionID === runtimeBinding.runtime.primarySessionRef.rawId)) {
        if (!hasBackendQuestionRequest(storage, task.id, question.id)) {
          appendRuntimeQuestionRequest(storage, storage.getTask(task.id) ?? task, {
            questionId: question.id,
            questions: question.questions
          });
        }
      }
    } catch {
      // Older OpenCode servers may not expose list endpoints; keep reconnect best-effort.
    }
  }
}

function hasBackendPermissionRequest(storage: SqliteStorage, taskId: string, backendPermissionId: string): boolean {
  return storage.listPermissionRequests(taskId).some((record) => record.backendPermissionId === backendPermissionId);
}

function hasBackendQuestionRequest(storage: SqliteStorage, taskId: string, backendQuestionId: string): boolean {
  if (storage.listQuestionRequests(taskId).some((record) => record.backendQuestionId === backendQuestionId)) {
    return true;
  }
  return storage
    .listEvents(taskId)
    .some(
      (event) =>
        event.type === "message_received" &&
        event.payload.subtype === "question_requested" &&
        event.payload.backendQuestionId === backendQuestionId
    );
}

function appendRuntimeQuestionRequest(
  storage: SqliteStorage,
  task: Task,
  request: { questionId: string; questions: OpenCodeQuestionRequest["questions"] }
): void {
  const publicQuestionId = randomUUID();
  storage.createQuestionRequest({
    id: publicQuestionId,
    taskId: task.id,
    executionRunId: storage.getRuntimeBinding(task.id)?.runtime.currentExecutionRunId ?? null,
    backendQuestionId: request.questionId,
    payload: { questions: request.questions },
    status: "pending",
    createdAt: new Date().toISOString()
  });
  appendEvent(storage, task.id, "message_received", task.stage, {
    subtype: "question_requested",
    questionId: publicQuestionId,
    backendQuestionId: request.questionId,
    questions: request.questions
  });
}

function appendRuntimePermissionRequest(
  storage: SqliteStorage,
  task: Task,
  request: {
    permissionId: string;
    sessionId: string;
    permission: string;
    patterns: string[];
    always: string[];
    metadata: Record<string, unknown>;
  }
): { permissionId: unknown } {
  const updatedTask =
    task.stage === "waiting_permission" ? task : storage.updateTaskStage(task.id, "waiting_permission", new Date().toISOString());
  if (task.stage !== "waiting_permission") {
    appendEvent(storage, task.id, "stage_transitioned", "waiting_permission", { reason: "permission_requested" });
  }
  const publicPermissionId = randomUUID();
  const command = typeof request.metadata.command === "string" ? request.metadata.command : request.patterns.join(", ") || request.permission;
  const risk = request.patterns.join(", ") || "requested";
  storage.createPermissionRequest({
    id: publicPermissionId,
    taskId: task.id,
    executionRunId: storage.getRuntimeBinding(task.id)?.runtime.currentExecutionRunId ?? null,
    backendPermissionId: request.permissionId,
    tool: request.permission,
    inputSummary: command,
    riskLevel: risk,
    status: "pending",
    createdAt: new Date().toISOString()
  });
  const permissionEvent = appendEvent(storage, task.id, "permission_requested", updatedTask.stage, {
    publicPermissionId,
    backendPermissionId: request.permissionId,
    backendSessionId: request.sessionId,
    title: request.permission,
    command,
    risk,
    patterns: request.patterns,
    always: request.always
  });

  return { permissionId: permissionEvent.payload.publicPermissionId };
}

function bindRuntimeForTask(
  storage: SqliteStorage,
  options: BuildApiAppOptions,
  task: Task,
  rawRequirement: string
): TaskRuntimeBinding | undefined {
  const runtimeBinding = options.bindRuntime?.({
    task,
    requirement: rawRequirement,
    now: new Date().toISOString()
  });
  if (runtimeBinding) {
    return storage.createRuntimeBinding(runtimeBinding);
  }

  return undefined;
}

function appendEvent(
  storage: SqliteStorage,
  taskId: string,
  type: TaskEvent["type"],
  stage: TaskEvent["stage"],
  payload: Record<string, unknown>
): TaskEvent {
  return storage.appendEvent({
    id: randomUUID(),
    taskId,
    type,
    stage,
    createdAt: new Date().toISOString(),
    payload
  });
}

type PromptDispatchReservation = {
  release(): void;
};

type PromptDispatchGate = {
  reserve(input: { taskId: string; sessionId: string; operation: string }): PromptDispatchReservation | undefined;
};

function createPromptDispatchGate(): PromptDispatchGate {
  const active = new Map<string, symbol>();
  return {
    reserve(input) {
      const key = `${input.taskId}:${input.sessionId}`;
      if (active.has(key)) {
        return undefined;
      }
      const token = Symbol(input.operation);
      active.set(key, token);
      return {
        release() {
          if (active.get(key) === token) {
            active.delete(key);
          }
        }
      };
    }
  };
}

async function appendAndMaybeForwardRuntimeMessage(
  storage: SqliteStorage,
  options: BuildApiAppOptions,
  promptDispatchGate: PromptDispatchGate,
  task: Task,
  message: string
): Promise<{ status: "ok"; forwardedToExecution: boolean } | { status: "conflict"; forwardedToExecution: false }> {
  const runtimeBinding = storage.getRuntimeBinding(task.id);
  if (runtimeBinding && isExecutionStage(task.stage)) {
    const reservation = promptDispatchGate.reserve({
      taskId: task.id,
      sessionId: runtimeBinding.runtime.primarySessionRef.rawId,
      operation: "steer"
    });
    if (!reservation) {
      return { status: "conflict", forwardedToExecution: false };
    }
    try {
      appendEvent(storage, task.id, "message_received", task.stage, { message });
      await options.runtimeAdapter?.steer(runtimeBinding, message, "deferred");
      return { status: "ok", forwardedToExecution: true };
    } finally {
      reservation.release();
    }
  }

  appendEvent(storage, task.id, "message_received", task.stage, { message });
  return { status: "ok", forwardedToExecution: false };
}

function publicEvent(event: TaskEvent): TaskEvent {
  return {
    ...event,
    payload: publicEventPayload(event)
  };
}

function logLineForEvent(event: TaskEvent): string {
  if (event.type === "runtime_event") {
    return [
      event.createdAt,
      event.stage,
      event.payload.opencodeEventType ?? event.payload.subtype,
      event.payload.tool,
      publicRuntimeEventLogDetail(event.payload)
    ]
      .filter(Boolean)
      .join(" ");
  }

  if (event.type === "message_received") {
    return [event.createdAt, event.stage, event.type, event.payload.message ?? event.payload.requirement ?? event.payload.runtimeEvent]
      .filter(Boolean)
      .join(" ");
  }

  if (event.type === "error") {
    return [event.createdAt, event.stage, event.type, event.payload.code, event.payload.message].filter(Boolean).join(" ");
  }

  return `${event.createdAt} ${event.stage} ${event.type}`;
}

function publicEventPayload(event: TaskEvent): Record<string, unknown> {
  if (event.type === "message_received") {
    return pickPayload(event.payload, ["message", "requirement", "runtimeEvent", "backend", "subtype", "questionId", "questions", "answers"]);
  }

  if (event.type === "stage_transitioned") {
    return pickPayload(event.payload, ["stage", "reason"]);
  }

  if (event.type === "artifact_recorded") {
    return pickPayload(event.payload, ["artifactId", "kind", "status", "selectedFiles", "plannedFiles", "reason"]);
  }

  if (event.type === "permission_requested") {
    return pickPayload(event.payload, ["publicPermissionId", "title", "command", "risk", "patterns", "always"]);
  }

  if (event.type === "permission_resolved") {
    return pickPayload(event.payload, ["permissionId", "decision"]);
  }

  if (event.type === "runtime_event") {
    const message = typeof event.payload.message === "string" && !isInternalRuntimeMessage(event.payload.message) ? event.payload.message : undefined;
    return sanitizePublicRuntimePayload({
      ...pickPayload(event.payload, [
        "subtype",
        "opencodeEventType",
        "toolCallId",
        "tool",
	        "title",
	        "command",
	        "filePath",
	        "provider",
	        "status",
	        "error",
        "operation",
        "attempt",
        "currentAttemptId",
        "questionId",
        "issues"
      ]),
      ...(message ? { message } : {})
    });
  }

  if (event.type === "verification_completed") {
    return pickPayload(event.payload, ["status", "artifactId"]);
  }

  if (event.type === "pr_created") {
    return pickPayload(event.payload, ["url", "branch"]);
  }

  if (event.type === "error") {
    return pickPayload(event.payload, ["message", "code"]);
  }

  return {};
}

function pickPayload(payload: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => payload[key] !== undefined).map((key) => [key, payload[key]]));
}

function publicRuntimeEventLogDetail(payload: Record<string, unknown>): string | undefined {
  const command = publicRuntimeCommand(typeof payload.command === "string" ? payload.command : undefined);
  const filePath = publicRuntimeFilePath(typeof payload.filePath === "string" ? payload.filePath : undefined);
  const title =
    publicRuntimeFilePath(typeof payload.title === "string" ? payload.title : undefined) ??
    publicRuntimeCommand(typeof payload.title === "string" ? payload.title : undefined) ??
    (typeof payload.title === "string" ? payload.title : undefined);
  const message = typeof payload.message === "string" && !isInternalRuntimeMessage(payload.message) ? payload.message : undefined;
  return command ?? filePath ?? title ?? (typeof payload.status === "string" ? payload.status : undefined) ?? message;
}

function sanitizePublicRuntimePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const sanitized = { ...payload };
  if (typeof sanitized.command === "string") {
    sanitized.command = publicRuntimeCommand(sanitized.command);
  }
  if (typeof sanitized.filePath === "string") {
    const filePath = publicRuntimeFilePath(sanitized.filePath);
    if (filePath) {
      sanitized.filePath = filePath;
    } else {
      delete sanitized.filePath;
    }
  }
  if (typeof sanitized.title === "string") {
    sanitized.title = publicRuntimeFilePath(sanitized.title) ?? publicRuntimeCommand(sanitized.title) ?? sanitized.title;
  }
  return sanitized;
}

function publicRuntimeCommand(command: string | undefined): string | undefined {
  if (!command) {
    return undefined;
  }
  return command.replace(/^cd\s+(\S*\/)?\.vela\/worktrees(?:-[^/\s]+)?\/[^\s]+\s+&&\s+/i, "").replace(/^cd\s+\/[^\s]+\s+&&\s+/i, "");
}

function publicRuntimeFilePath(filePath: string | undefined): string | undefined {
  if (!filePath) {
    return undefined;
  }
  if (/(?:^|\/)\.vela\/worktrees(?:-[^/]+)?\/[^/]+\/?$/.test(filePath)) {
    return ".";
  }
  const relativeWorktreePath = filePath.match(/(?:^|\/)\.vela\/worktrees(?:-[^/]+)?\/[^/]+\/(.+)$/)?.[1];
  if (relativeWorktreePath) {
    return relativeWorktreePath;
  }
  return filePath.startsWith("/") ? undefined : filePath;
}

function stringArrayPayload(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function withoutUndefined<T extends Record<string, unknown>>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter((entry) => entry[1] !== undefined)) as T;
}

function streamFrameForEvent(event: TaskEvent): string {
  if (event.type === "stage_transitioned") {
    return sseFrame("task_stage_changed", { id: event.id, newStage: event.stage, updatedAt: event.createdAt });
  }

  if (event.type === "permission_requested") {
    return sseFrame("permission_requested", {
      id: event.payload.publicPermissionId,
      title: event.payload.title,
      command: event.payload.command,
      risk: event.payload.risk,
      patterns: event.payload.patterns,
      always: event.payload.always
    });
  }

  if (event.type === "permission_resolved") {
    return sseFrame("permission_resolved", {
      id: event.payload.permissionId,
      decision: event.payload.decision
    });
  }

  if (event.type === "runtime_event") {
    return sseFrame("runtime_event", {
      id: event.id,
      ...publicEventPayload(event)
    });
  }

  if (event.type === "message_received") {
    if (event.payload.subtype === "question_requested") {
      return sseFrame("question_requested", {
        id: event.id,
        ...publicEventPayload(event)
      });
    }

    if (event.payload.subtype === "question_answered") {
      return sseFrame("question_answered", {
        id: event.id,
        ...publicEventPayload(event)
      });
    }

    if (event.payload.subtype === "question_rejected") {
      return sseFrame("question_rejected", {
        id: event.id,
        ...publicEventPayload(event)
      });
    }

    return sseFrame("new_transcript_entry", {
      id: event.id,
      role: event.payload.subtype === "agent_progress" ? "assistant" : "user",
      text: event.payload.message ?? event.payload.requirement ?? event.type
    });
  }

  if (event.type === "artifact_recorded") {
    return sseFrame("artifact_recorded", {
      id: event.payload.artifactId,
      kind: event.payload.kind,
      status: event.payload.status,
      selectedFiles: event.payload.selectedFiles,
      plannedFiles: event.payload.plannedFiles
    });
  }

  if (event.type === "verification_completed") {
    return sseFrame("verification_completed", {
      id: event.id,
      status: event.payload.status,
      artifactId: event.payload.artifactId
    });
  }

  if (event.type === "pr_created") {
    return sseFrame("pr_created", {
      id: event.id,
      url: event.payload.url
    });
  }

  if (event.type === "error") {
    return sseFrame("error", {
      id: event.id,
      message: event.payload.message,
      code: event.payload.code
    });
  }

  return "";
}

function sseFrame(event: string, data: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function findPendingPermission(
  storage: SqliteStorage,
  taskId: string,
  publicPermissionId: string | undefined
): { publicPermissionId: string; backendPermissionId: string } | undefined {
  const record = storage
    .listPermissionRequests(taskId)
    .find((candidate) => candidate.id === publicPermissionId && candidate.status === "pending");
  if (record) {
    return {
      publicPermissionId: record.id,
      backendPermissionId: record.backendPermissionId ?? "unknown"
    };
  }

  const resolvedIds = new Set(
    storage
      .listEvents(taskId)
      .filter((event) => event.type === "permission_resolved" && typeof event.payload.permissionId === "string")
      .map((event) => event.payload.permissionId as string)
  );
  const event = storage
    .listEvents(taskId)
    .find(
      (candidate) =>
        candidate.type === "permission_requested" &&
        typeof candidate.payload.publicPermissionId === "string" &&
        candidate.payload.publicPermissionId === publicPermissionId &&
        !resolvedIds.has(candidate.payload.publicPermissionId)
    );

  if (!event) {
    return undefined;
  }

  return {
    publicPermissionId: event.payload.publicPermissionId as string,
    backendPermissionId: typeof event.payload.backendPermissionId === "string" ? event.payload.backendPermissionId : "unknown"
  };
}

function findPendingQuestion(
  storage: SqliteStorage,
  taskId: string,
  publicQuestionId: string | undefined
): { publicQuestionId: string; backendQuestionId: string } | undefined {
  const record = storage
    .listQuestionRequests(taskId)
    .find((candidate) => candidate.id === publicQuestionId && candidate.status === "pending");
  if (record) {
    return {
      publicQuestionId: record.id,
      backendQuestionId: record.backendQuestionId ?? "unknown"
    };
  }

  const closedQuestionIds = closedQuestionIdsForTask(storage, taskId);
  const event = storage
    .listEvents(taskId)
    .find(
      (candidate) =>
        candidate.type === "message_received" &&
        candidate.payload.subtype === "question_requested" &&
        typeof candidate.payload.questionId === "string" &&
        candidate.payload.questionId === publicQuestionId &&
        !closedQuestionIds.has(candidate.payload.questionId) &&
        typeof candidate.payload.backendQuestionId === "string"
    );

  if (!event) {
    return undefined;
  }

  return {
    publicQuestionId: event.payload.questionId as string,
    backendQuestionId: event.payload.backendQuestionId as string
  };
}

function isClosedQuestion(storage: SqliteStorage, taskId: string, publicQuestionId: string | undefined): boolean {
  if (typeof publicQuestionId !== "string") {
    return false;
  }
  const record = storage.listQuestionRequests(taskId).find((candidate) => candidate.id === publicQuestionId);
  if (record) {
    return record.status === "answered" || record.status === "rejected";
  }
  return closedQuestionIdsForTask(storage, taskId).has(publicQuestionId);
}

function closedQuestionIdsForTask(storage: SqliteStorage, taskId: string): Set<string> {
  return new Set(
    storage
      .listEvents(taskId)
      .filter(
        (event) =>
          event.type === "message_received" &&
          (event.payload.subtype === "question_answered" || event.payload.subtype === "question_rejected") &&
          typeof event.payload.questionId === "string"
      )
      .map((event) => event.payload.questionId as string)
  );
}

function appendTranslatedOpenCodeEvent(
  storage: SqliteStorage,
  task: Task,
  translated: VelaOpenCodeEvent
): { permissionId?: unknown } {
  const currentAttemptId = storage.getRuntimeBinding(task.id)?.runtime.currentExecutionRunId;
  if (translated.type === "question_requested") {
    appendRuntimeQuestionRequest(storage, task, {
      questionId: translated.questionId,
      questions: translated.questions
    });
    return {};
  }

  if (translated.type === "runtime_event") {
    if (translated.eventType === "transcript.assistant" && typeof translated.payload.message === "string") {
      if (isInternalRuntimeMessage(translated.payload.message)) {
        return {};
      }
    }
    appendEvent(storage, task.id, "runtime_event", task.stage, {
      subtype: translated.eventType,
      currentAttemptId,
      ...translated.payload
    });
    return {};
  }

  if (translated.type !== "permission_requested") {
    appendEvent(storage, task.id, "message_received", task.stage, {
      runtimeEvent: translated.eventType,
      currentAttemptId,
      backend: "opencode"
    });
    return {};
  }

  return appendRuntimePermissionRequest(storage, task, {
    permissionId: translated.permissionId,
    sessionId: translated.sessionId,
    permission: translated.permission,
    patterns: translated.patterns,
    always: translated.always,
    metadata: translated.metadata
  });
}

function validateRuntimeEventBinding(binding: TaskRuntimeBinding, event: OpenCodeGlobalEvent): string | undefined {
  if (resolvePath(event.directory) !== resolvePath(binding.worktree.path)) {
    return "runtime event directory does not match task worktree";
  }

  const sessionId = runtimeEventSessionId(event);
  if (sessionId && sessionId !== binding.runtime.primarySessionRef.rawId) {
    return "runtime event session does not match task primary session";
  }

  const executionRunId = runtimeEventExecutionRunId(event);
  if (executionRunId && executionRunId !== binding.runtime.currentExecutionRunId) {
    return "runtime event execution run does not match current attempt";
  }

  return undefined;
}

function runtimeEventExecutionRunId(event: OpenCodeGlobalEvent): string | undefined {
  const properties = event.payload.properties;
  if (!properties) {
    return undefined;
  }

  const executionRunId = properties.executionRunId ?? properties.currentAttemptId;
  return typeof executionRunId === "string" && executionRunId.length > 0 ? executionRunId : undefined;
}

function runtimeEventSessionId(event: OpenCodeGlobalEvent): string | undefined {
  const properties = event.payload.properties;
  if (!properties) {
    return undefined;
  }

  const sessionId = properties.sessionID ?? properties.sessionId;
  return typeof sessionId === "string" && sessionId.length > 0 ? sessionId : undefined;
}

function mapPermissionReply(input: { decision?: "allow" | "deny"; reply?: RuntimePermissionReply["reply"]; message?: string }): RuntimePermissionReply | undefined {
  if (input.reply === "once" || input.reply === "always" || input.reply === "reject") {
    return withoutUndefined({ reply: input.reply, message: input.message?.trim() || undefined }) as RuntimePermissionReply;
  }
  if (input.decision === "allow") {
    return { reply: "once" };
  }
  if (input.decision === "deny") {
    return withoutUndefined({ reply: "reject", message: input.message?.trim() || undefined }) as RuntimePermissionReply;
  }
  return undefined;
}

function isWorkspacePlanReady(markdown: string): boolean {
  if (markdown.includes(planReadyMarker)) {
    return true;
  }
  return isWorkspacePlanStructurallyComplete(markdown);
}

function isWorkspacePlanStructurallyComplete(markdown: string): boolean {
  const targetFiles = extractWorkspacePathsFromMarkdown(markdown);
  const implementationSteps = extractMarkdownBulletsFromSection(markdown, ["实施步骤", "执行步骤", "步骤", "Plan", "Implementation"]);
  const verification = markdownSection(markdown, ["验证方式", "验证", "Verification", "Testing"]);
  const risks = markdownSection(markdown, ["风险", "风险边界", "Risks"]);
  return targetFiles.length > 0 && implementationSteps.length > 0 && hasVerificationContent(verification) && risks.trim().length > 0;
}

function hasVerificationContent(markdown: string): boolean {
  const text = markdown.trim();
  return text.length > 0 && /(?:test|测试|验证|验收|build|lint|手动|场景|playwright|vitest|jest|pytest)/i.test(text);
}

function latestArtifactPayload<T>(storage: SqliteStorage, taskId: string, kind: ArtifactKind): T | undefined {
  const record = storage
    .listArtifactRecords(taskId)
    .filter((artifact) => artifact.kind === kind && artifact.status === "current")
    .sort((left, right) => right.version - left.version)[0];

  if (!record) {
    return undefined;
  }

  return storage.getArtifact(record.id)?.payload as T | undefined;
}

function saveRequirementBoundaryClaimsArtifact(storage: SqliteStorage, taskId: string, requirement: RequirementArtifact) {
  return storage.saveArtifact({
    taskId,
    kind: "requirement_boundary_claims",
    payload: buildRequirementBoundaryClaims(requirement)
  });
}

function requirementBoundaryClaimsForTask(storage: SqliteStorage, taskId: string): RequirementBoundaryClaim[] {
  const existing = latestArtifactPayload<RequirementBoundaryClaim[]>(storage, taskId, "requirement_boundary_claims");
  if (existing) {
    return existing;
  }
  const requirement = latestArtifactPayload<RequirementArtifact>(storage, taskId, "requirement");
  return requirement ? buildRequirementBoundaryClaims(requirement) : [];
}

function isExecutionStage(stage: Task["stage"]): boolean {
  return stage === "executing" || stage === "waiting_permission";
}

function buildRequirementArtifact(rawRequirement: string, dsl?: RequirementDsl): RequirementArtifact {
  return {
    schemaVersion: "vela.requirement.v1",
    rawRequirement,
    clarificationQuestions: dsl
      ? clarificationQuestionsForDsl(dsl)
      : [
          {
            slot: "placement",
            header: "展示位置",
            question: "统计信息展示在正文上方还是下方？",
            options: [
              { label: "正文下方", description: "推荐默认值" },
              { label: "正文上方", description: "" }
            ],
            custom: true
          },
          {
            slot: "emptyBodyBehavior",
            header: "空正文",
            question: "正文为空时展示什么兜底文案？",
            options: [{ label: "显示 0 字，预计 0 分钟", description: "推荐默认值" }],
            custom: true
          }
        ],
    clarificationAnswers: [],
    summary: rawRequirement,
    inScope: [rawRequirement],
    outOfScope: ["backend persistence", "database schema changes"],
    acceptanceCriteria: ["Vela records a bounded frontend change request"]
  };
}

function clarificationQuestionsForDsl(dsl: RequirementDsl): RequirementArtifact["clarificationQuestions"] {
  return buildVelaClarificationQuestions(dsl);
}

function buildClarifiedRequirementArtifact(
  requirement: RequirementArtifact,
  answers: RequirementArtifact["clarificationAnswers"]
): RequirementArtifact {
  const clarificationAnswers = mergeClarificationAnswers(requirement.clarificationAnswers, answers);
  return {
    ...requirement,
    clarificationAnswers,
    summary:
      clarificationAnswers.length > 0
        ? `${requirement.rawRequirement}\n已澄清：${clarificationAnswers.map((answer) => `${answer.slot}=${String(answer.value)}`).join("；")}`
        : requirement.rawRequirement
  };
}

function inferClarificationAnswersFromRequirement(
  rawRequirement: string,
  questions: ClarificationQuestion[]
): RequirementArtifact["clarificationAnswers"] {
  const answers: RequirementArtifact["clarificationAnswers"] = [];
  for (const question of questions) {
    const optionAnswer = question.options.find((option) => includesLoosely(rawRequirement, option.label))?.label;
    if (optionAnswer) {
      answers.push({ slot: question.slot, value: optionAnswer });
      continue;
    }

    if (question.slot === "placement") {
      if (includesAny(rawRequirement, ["正文下方", "下方", "底部"])) {
        answers.push({ slot: question.slot, value: "正文下方" });
      } else if (includesAny(rawRequirement, ["正文上方", "上方", "顶部"])) {
        answers.push({ slot: question.slot, value: "正文上方" });
      }
      continue;
    }

    if (question.slot === "emptyBodyBehavior" && includesAny(rawRequirement, ["正文为空", "空正文", "0 字", "0字", "预计 0 分钟", "预计0分钟"])) {
      answers.push({ slot: question.slot, value: question.options[0]?.label ?? "显示 0 字，预计 0 分钟" });
    }
  }
  return answers;
}

function mergeClarificationAnswers(
  existing: RequirementArtifact["clarificationAnswers"],
  incoming: RequirementArtifact["clarificationAnswers"]
): RequirementArtifact["clarificationAnswers"] {
  const bySlot = new Map<string, unknown>();
  for (const answer of [...existing, ...incoming]) {
    if (isAnsweredValue(answer.value)) {
      bySlot.set(answer.slot, answer.value);
    }
  }
  return [...bySlot.entries()].map(([slot, value]) => ({ slot, value }));
}

function hasClarificationAnswer(answers: RequirementArtifact["clarificationAnswers"], slot: string): boolean {
  return answers.some((answer) => answer.slot === slot && isAnsweredValue(answer.value));
}

function includesAny(text: string, needles: string[]): boolean {
  return needles.some((needle) => includesLoosely(text, needle));
}

function includesLoosely(text: string, needle: string): boolean {
  const normalizedText = text.replace(/\s+/g, "").toLowerCase();
  const normalizedNeedle = needle.replace(/\s+/g, "").toLowerCase();
  return normalizedNeedle.length > 0 && normalizedText.includes(normalizedNeedle);
}

function isAnsweredValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

function buildRequirementDsl(rawRequirement: string): RequirementDsl {
  const frontendVerifyCommands = [
    { command: "npm run test", required: false },
    { command: "npm run build -w frontend", required: true }
  ];
  const fullStackVerifyCommands = [
    { command: "npm run test", required: false },
    { command: "npm run build -w frontend", required: true }
  ];

  if (/(updatedAt|updated\s*at|最后编辑|最近编辑|编辑时间|last\s*edited|last\s*updated)/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_existing_api_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
      fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["文章详情页展示最后编辑时间"],
      verify: { commands: frontendVerifyCommands }
    };
  }

  if (/字数|阅读时间|word count|reading time/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_derived_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
      fields: [{ name: "wordCount", source: "derived:Article.body" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["正文下方展示字数"],
      verify: { commands: frontendVerifyCommands }
    };
  }

  if (/评论|comment/i.test(rawRequirement) && /点赞|like|likes|reaction|互动/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "backend.add_comment_reaction",
      entity: "Comment",
      layers: ["backend", "db", "frontend"],
      surfaces: [
        { kind: "comment_api", route: "/api/articles/:slug/comments", componentHint: "comments controller" },
        { kind: "comment_list", componentHint: "CommentList" }
      ],
      fields: [
        { name: "liked", source: "persisted:CommentReaction.userId" },
        { name: "likesCount", source: "persisted:CommentReaction.count" }
      ],
      constraints: { backendChange: true, persistence: true, fakeDataAllowed: false },
      acceptanceCriteria: ["评论支持登录用户点赞", "评论响应包含点赞状态和数量", "评论列表展示点赞状态"],
      verify: { commands: fullStackVerifyCommands }
    };
  }

  if (/(cover\s*image|coverImage|封面图|封面图片|图片\s*URL|image\s*URL)/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "article.add_persisted_field",
      entity: "Article",
      layers: ["backend", "db", "frontend"],
      surfaces: [
        { kind: "article_api", route: "/api/articles", componentHint: "articles controller" },
        { kind: "article_editor", componentHint: "ArticleEditorForm" },
        { kind: "article_preview", componentHint: "ArticlesPreview" },
        { kind: "article_detail", route: "/article/:slug", componentHint: "Article" }
      ],
      fields: [{ name: "coverImage", source: "persisted:Article.coverImage" }],
      constraints: { backendChange: true, persistence: true, fakeDataAllowed: false },
      acceptanceCriteria: ["文章接口持久化 coverImage", "新建和编辑文章表单支持封面图 URL", "列表卡片和详情页展示封面图"],
      verify: { commands: fullStackVerifyCommands }
    };
  }

  if (/Popular Tags|标签|Tags/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.highlight_list_items",
      entity: "Tag",
      layers: ["frontend"],
      surfaces: [{ kind: "popular_tags", componentHint: "PopularTags" }],
      fields: [{ name: "highlightedTopFive", source: "derived:tags.slice(0,5)" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["前 5 个标签有视觉标识"],
      verify: { commands: frontendVerifyCommands }
    };
  }

  if (/About Me|Tab|个人主页/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.add_tab",
      entity: "User",
      layers: ["frontend"],
      surfaces: [{ kind: "profile_page", route: "/profile/:username", componentHint: "Profile" }],
      fields: [{ name: "aboutMe", source: "User.bio" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["Profile 页面出现 About Me Tab"],
      verify: { commands: frontendVerifyCommands }
    };
  }

  if (/preview|预览|列表卡片|feed/i.test(rawRequirement)) {
    return {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_derived_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_preview", componentHint: "ArticlesPreview" }],
      fields: [{ name: "previewMetadata", source: "derived:Article" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["文章预览卡片展示派生信息"],
      verify: { commands: frontendVerifyCommands }
    };
  }

  return {
    schemaVersion: "vela.dsl.v1",
    intent: "frontend.display_derived_field",
    entity: "Article",
    layers: ["frontend"],
    surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
    fields: [{ name: "wordCount", source: "derived:Article.body" }],
    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
    acceptanceCriteria: ["正文下方展示字数"],
    verify: { commands: frontendVerifyCommands }
  };
}

type DslResolution = {
  dsl: RequirementDsl;
  source: "model" | "fallback";
  reason?: string;
};

async function resolveRequirementDsl(
  rawRequirement: string,
  options: BuildApiAppOptions,
  telemetry?: { storage: SqliteStorage; taskId: string }
): Promise<DslResolution> {
  const model = options.dslModel ?? createDefaultDslModel(options.githubEnv, options.fetch);
  if (!model) {
    return { dsl: buildRequirementDsl(rawRequirement), source: "fallback", reason: "model adapter is not configured" };
  }

  const messages = [
    {
      role: "system" as const,
      content: [
        "You are Vela's DSL drafting adapter.",
        "Return only JSON for schemaVersion vela.dsl.v1.",
        "Do not include markdown fences or explanations.",
        "Use frontend-only constraints unless the user explicitly asks for backend/database changes."
      ].join("\n")
    },
    { role: "user" as const, content: rawRequirement }
  ];
  const modelCallId = telemetry ? randomUUID() : undefined;
  const startedAt = new Date();
  const metadata = model.metadata?.();
  if (telemetry && modelCallId) {
    telemetry.storage.createModelCall({
      id: modelCallId,
      taskId: telemetry.taskId,
      provider: metadata?.provider ?? "unknown",
      model: metadata?.model ?? "unknown",
      purpose: "dsl_resolution",
      request: { messageCount: messages.length, rawRequirement },
      status: "started",
      createdAt: startedAt.toISOString()
    });
  }

  try {
    const result = await model.complete({
      temperature: 0,
      messages
    });
    if (telemetry && modelCallId) {
      telemetry.storage.updateModelCall(modelCallId, {
        status: "succeeded",
        response: {
          id: result.id,
          model: result.model,
          finishReason: result.finishReason,
          hasReasoningContent: Boolean(result.reasoningContent)
        },
        latencyMs: Date.now() - startedAt.getTime(),
        promptTokens: result.usage?.promptTokens,
        completionTokens: result.usage?.completionTokens,
        totalTokens: result.usage?.totalTokens,
        completedAt: new Date().toISOString()
      });
    }
    const parsed = parseJsonObject(result.content);
    const validated = validateRequirementDsl(parsed);
    if (validated.valid) {
      return { dsl: validated.value, source: "model" };
    }
    return { dsl: buildRequirementDsl(rawRequirement), source: "fallback", reason: `model DSL failed validation: ${validated.errors.join("; ")}` };
  } catch (error) {
    if (telemetry && modelCallId) {
      telemetry.storage.updateModelCall(modelCallId, {
        status: "failed",
        latencyMs: Date.now() - startedAt.getTime(),
        error: error instanceof Error ? error.message : "unknown error",
        completedAt: new Date().toISOString()
      });
    }
    return {
      dsl: buildRequirementDsl(rawRequirement),
      source: "fallback",
      reason: `model DSL failed: ${error instanceof Error ? error.message : "unknown error"}`
    };
  }
}

async function finalizeRequirementDsl(rawRequirement: string, options: BuildApiAppOptions): Promise<RequirementDsl> {
  return (await resolveRequirementDsl(rawRequirement, options)).dsl;
}

function createDefaultDslModel(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch
): (Pick<ArkChatClient, "complete"> & Partial<Pick<ArkChatClient, "metadata">>) | undefined {
  const apiKey = env.VELA_DSL_MODEL_API_KEY ?? env.ARK_API_KEY;
  const model = env.VELA_DSL_MODEL ?? env.ARK_MODEL;
  const baseUrl = env.VELA_DSL_MODEL_BASE_URL ?? env.ARK_BASE_URL;
  if (!apiKey || !model || !baseUrl) {
    return undefined;
  }
  const primary = createArkChatClient({
    apiKey,
    model,
    baseUrl,
    fetch: fetchImpl
  });
  const fallbackApiKey = env.VELA_DSL_MODEL_FALLBACK_API_KEY;
  const fallbackModel = env.VELA_DSL_MODEL_FALLBACK;
  const fallbackBaseUrl = env.VELA_DSL_MODEL_FALLBACK_BASE_URL;
  if (!fallbackApiKey || !fallbackModel || !fallbackBaseUrl) {
    return primary;
  }
  const fallback = createArkChatClient({
    apiKey: fallbackApiKey,
    model: fallbackModel,
    baseUrl: fallbackBaseUrl,
    fetch: fetchImpl
  });

  return {
    async complete(input) {
      try {
        return await primary.complete(input);
      } catch (primaryError) {
        try {
          return await fallback.complete(input);
        } catch (fallbackError) {
          throw new Error(
            `primary DSL model failed: ${primaryError instanceof Error ? primaryError.message : "unknown error"}; fallback DSL model failed: ${
              fallbackError instanceof Error ? fallbackError.message : "unknown error"
            }`
          );
        }
      }
    },
    metadata() {
      return primary.metadata();
    }
  };
}

function parseJsonObject(content: string): unknown {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return JSON.parse(fenced?.[1] ?? trimmed);
}

function buildExecutionContract(storage: SqliteStorage, task: Task, binding: TaskRuntimeBinding): ExecutionContract {
  const requirement = currentArtifactRecord(storage, task.id, "requirement");
  const dsl = currentArtifactRecord(storage, task.id, "dsl");
  const contextManifest = currentArtifactRecord(storage, task.id, "context_manifest");
  const plan = currentArtifactRecord(storage, task.id, "delivery_plan");
  if (!requirement || !dsl || !contextManifest || !plan) {
    throw new Error("task is missing required execution artifacts");
  }
  const deliveryPlan = latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan");
  if (!deliveryPlan) {
    throw new Error("task is missing delivery plan payload");
  }

  return buildVelaExecutionContract({
    taskId: task.id,
    binding,
    artifacts: { requirement, dsl, contextManifest, plan },
    dsl: latestArtifactPayload<RequirementDsl>(storage, task.id, "dsl"),
    deliveryPlan
  });
}

function createExecutionAttempt(storage: SqliteStorage, task: Task, binding: TaskRuntimeBinding) {
  return storage.createExecutionRun({
    id: randomUUID(),
    taskId: task.id,
    worktreeId: binding.worktree.id,
    opencodeSessionId: binding.runtime.primarySessionRef.rawId,
    status: "running",
    startedAt: new Date().toISOString()
  });
}

async function runExecutionInBackground(input: {
  storage: SqliteStorage;
  task: Task;
  binding: TaskRuntimeBinding;
  executionRunId: string;
  executionContract: ExecutionContract;
  dsl: RequirementDsl;
  runTask: NonNullable<BuildApiAppOptions["runTask"]>;
}): Promise<void> {
  try {
    const result = await input.runTask({
      task: input.task,
      binding: input.binding,
      executionContract: input.executionContract,
      dsl: input.dsl
    });
    const currentTask = input.storage.getTask(input.task.id);
    if (!currentTask || currentTask.stage === "cancelled") {
      input.storage.updateExecutionRun(input.executionRunId, {
        status: "cancelled",
        completedAt: new Date().toISOString()
      });
      return;
    }
    finalizeRunTaskResult(input.storage, currentTask, result);
    input.storage.updateExecutionRun(input.executionRunId, {
      status: "completed",
      completedAt: new Date().toISOString(),
      result: {
        filesChanged: result.changeArtifact.filesChanged.length,
        verifyStatus: result.verifyReport.status
      }
    });
    updateRuntimeStatus(input.storage, input.task.id, "completed");
  } catch (error) {
    const partialChangeRecord = savePartialChangeArtifactAfterExecutionError(input.storage, input.task, input.binding, input.executionContract);
    const failedTask = input.storage.updateTaskStage(input.task.id, "failed", new Date().toISOString());
    if (partialChangeRecord) {
      appendEvent(input.storage, input.task.id, "artifact_recorded", failedTask.stage, {
        artifactId: partialChangeRecord.record.id,
        kind: "change_artifact",
        status: partialChangeRecord.record.status,
        reason: "execution_failed_partial_diff"
      });
    }
    input.storage.updateExecutionRun(input.executionRunId, {
      status: "failed",
      completedAt: new Date().toISOString(),
      result: { error: error instanceof Error ? error.message : "execution failed" }
    });
    appendEvent(input.storage, input.task.id, "error", failedTask.stage, {
      code: "execution_failed",
      message: error instanceof Error ? error.message : "execution failed"
    });
    appendEvent(input.storage, input.task.id, "stage_transitioned", failedTask.stage, { reason: "execution_failed" });
    updateRuntimeStatus(input.storage, input.task.id, "failed");
  }
}

function savePartialChangeArtifactAfterExecutionError(
  storage: SqliteStorage,
  task: Task,
  binding: TaskRuntimeBinding,
  executionContract: ExecutionContract
) {
  try {
    const { diffStat, fullDiff } = gitDiffIncludingUntracked(binding.worktree.path);
    if (!diffStat.trim() && !fullDiff.trim()) {
      return undefined;
    }
    const changeArtifact = buildAuditedChangeArtifactFromDiff({
      baseSha: binding.worktree.baseSha,
      headSha: hashText(fullDiff || diffStat || binding.worktree.baseSha),
      diffStat,
      fullDiff,
      skillPolicy: executionContract.executionPolicy
    });
    return storage.saveArtifact({ taskId: task.id, kind: "change_artifact", payload: changeArtifact });
  } catch {
    return undefined;
  }
}

function finalizeRunTaskResult(storage: SqliteStorage, task: Task, result: RunTaskResult): Task {
  appendEvent(storage, task.id, "stage_transitioned", "executing", { logs: result.logs ?? [] });
  const changeRecord = storage.saveArtifact({ taskId: task.id, kind: "change_artifact", payload: result.changeArtifact });
  let updatedTask = storage.updateTaskStage(task.id, "diff_ready", new Date().toISOString());
  appendEvent(storage, task.id, "stage_transitioned", "diff_ready", { artifactId: changeRecord.record.id });
  updatedTask = storage.updateTaskStage(
    task.id,
    result.changeArtifact.auditStatus === "passed" ? "audit_passed" : "failed",
    new Date().toISOString()
  );
  appendEvent(storage, task.id, "stage_transitioned", updatedTask.stage, {
    auditStatus: result.changeArtifact.auditStatus
  });

  const verifyRecord = storage.saveArtifact({ taskId: task.id, kind: "verify_report", payload: result.verifyReport });
  appendEvent(storage, task.id, "verification_completed", "verifying", {
    status: result.verifyReport.status,
    artifactId: verifyRecord.record.id
  });
  updatedTask = storage.updateTaskStage(
    task.id,
    result.verifyReport.status === "passed" && result.changeArtifact.auditStatus === "passed" ? "verified" : "failed",
    new Date().toISOString()
  );
  appendEvent(storage, task.id, "stage_transitioned", updatedTask.stage, { status: result.verifyReport.status });
  if (updatedTask.stage === "verified") {
    const executionContract = latestArtifactPayload<ExecutionContract>(storage, task.id, "opencode_execution");
    const deliveryEvidence = validateDeliveryEvidence({
      plan: latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan"),
      executionPolicy: executionContract?.executionPolicy,
      requirementClaims: requirementBoundaryClaimsForTask(storage, task.id),
      change: result.changeArtifact,
      verify: result.verifyReport
    });
    if (deliveryEvidence.status !== "passed") {
      updatedTask = storage.updateTaskStage(task.id, deliveryEvidence.status, new Date().toISOString());
      appendEvent(storage, task.id, "runtime_event", updatedTask.stage, {
        subtype: "delivery_evidence_failed",
        issues: deliveryEvidence.issues
      });
      appendEvent(storage, task.id, "stage_transitioned", updatedTask.stage, { reason: "delivery_evidence_failed" });
      return updatedTask;
    }
    updatedTask = storage.updateTaskStage(task.id, "pr_ready", new Date().toISOString());
    appendEvent(storage, task.id, "stage_transitioned", "pr_ready", { reason: "verification_passed" });
  }

  return updatedTask;
}

function updateRuntimeStatus(storage: SqliteStorage, taskId: string, status: TaskRuntimeBinding["runtime"]["status"]): void {
  const binding = storage.getRuntimeBinding(taskId);
  if (!binding) {
    return;
  }
  storage.updateRuntimeBinding(taskId, {
    runtime: {
      ...binding.runtime,
      status
    },
    updatedAt: new Date().toISOString()
  });
}

function startOpenCodeEventBridge(input: {
  storage: SqliteStorage;
  task: Task;
  binding: TaskRuntimeBinding;
  serverUrl: string;
  fetch?: typeof fetch;
  onTranslatedEvent?: (event: VelaOpenCodeEvent) => void;
}) {
  const abortController = new AbortController();
  const done = (async () => {
    try {
      for await (const event of subscribeOpenCodeEvents({
        baseUrl: input.serverUrl,
        worktreePath: input.binding.worktree.path,
        fetch: input.fetch,
        signal: abortController.signal
      })) {
        const guardError = validateRuntimeEventBinding(input.binding, event);
        if (guardError) {
          appendEvent(input.storage, input.task.id, "error", input.task.stage, {
            code: "runtime_event_rejected",
            message: guardError
          });
          continue;
        }

        const translated = translateOpenCodeEvent(event);
        appendTranslatedOpenCodeEvent(input.storage, input.task, translated);
        input.onTranslatedEvent?.(translated);
      }
    } catch (error) {
      if (abortController.signal.aborted || isAbortError(error)) {
        return;
      }
      appendEvent(input.storage, input.task.id, "error", input.task.stage, {
        code: "opencode_event_stream_failed",
        message: error instanceof Error ? error.message : "OpenCode event stream failed"
      });
    }
  })();

  return {
    stop: async () => {
      abortController.abort();
      await done;
    },
    done
  };
}

type ExecutionWorkflowStop = {
  code: "vela_verifier_command_reached";
  message: string;
  command: string;
  evidence?: string;
};

function createExecutionWorkflowStopPolicy(commands: RequirementDsl["verify"]["commands"]) {
  const verifierCommands = new Set(commands.map((command) => normalizeVerifierCommandText(commandText(command))));
  let stop: ExecutionWorkflowStop | undefined;

  return {
    observe(event: VelaOpenCodeEvent): ExecutionWorkflowStop | undefined {
      if (stop || event.type !== "runtime_event" || event.eventType !== "runtime.tool.completed") {
        return undefined;
      }
      const command = typeof event.payload.command === "string" ? normalizeVerifierCommandText(event.payload.command) : undefined;
      if (!command || !verifierCommands.has(command)) {
        return undefined;
      }

      stop = {
        code: "vela_verifier_command_reached",
        command,
        message: "OpenCode reached a Vela-owned verifier command; Vela is stopping the agent session and running the verifier itself.",
        ...runtimeToolEvidence(event.payload)
      };
      return stop;
    },
    current(): ExecutionWorkflowStop | undefined {
      return stop;
    }
  };
}

function commandText(command: RequirementDsl["verify"]["commands"][number]): string {
  return typeof command === "string" ? command : command.command;
}

function normalizeVerifierCommandText(command: string): string {
  return command
    .replace(/^cd\s+(\S*\/)?\.vela\/worktrees(?:-[^/\s]+)?\/[^\s]+\s+&&\s+/i, "")
    .replace(/^cd\s+\/[^\s]+\s+&&\s+/i, "")
    .trim()
    .replace(/\s+/g, " ");
}

function runtimeToolEvidence(payload: Record<string, unknown>): { evidence?: string } {
  const content = Array.isArray(payload.content) ? payload.content : [];
  const evidence = content
    .map((entry) => (isRecord(entry) && typeof entry.text === "string" ? entry.text : undefined))
    .filter((entry): entry is string => Boolean(entry))
    .join("\n")
    .trim();
  return evidence ? { evidence: evidence.slice(0, 500) } : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function withOpenCodePromptModel(input: PromptAsyncInput, model: OpenCodePromptModelRef | undefined): PromptAsyncInput {
  return model ? { ...input, model } : input;
}

async function latestOpenCodeAssistantErrorForModel(
  client: OpenCodeHttpClient,
  sessionId: string,
  model: OpenCodePromptModelRef | undefined
): Promise<string | undefined> {
  const messages = await client.getSessionMessages(sessionId).catch(() => undefined);
  if (!Array.isArray(messages)) {
    return undefined;
  }
  return assistantErrorForModel(messages, model);
}

function assistantErrorForModel(messages: OpenCodeSessionMessage[], model: OpenCodePromptModelRef | undefined): string | undefined {
  const assistant = [...messages].reverse().find((message) => message.info?.role === "assistant");
  const info = assistant?.info;
  if (!info || !isRecord(info.error)) {
    return undefined;
  }
  const providerID = typeof info.providerID === "string" ? info.providerID : undefined;
  const modelID = typeof info.modelID === "string" ? info.modelID : undefined;
  if (model && providerID && modelID && (providerID !== model.providerID || modelID !== model.modelID)) {
    return undefined;
  }
  const data = isRecord(info.error.data) ? info.error.data : undefined;
  return typeof data?.message === "string" ? data.message : formatUnknownError(info.error);
}

function distinctOpenCodeFallbackModel(
  primary: OpenCodePromptModelRef | undefined,
  fallback: OpenCodePromptModelRef | undefined
): OpenCodePromptModelRef | undefined {
  if (!fallback) {
    return undefined;
  }
  if (!primary) {
    return fallback;
  }
  return primary.providerID === fallback.providerID && primary.modelID === fallback.modelID ? undefined : fallback;
}

async function createOpenCodeSessionWithModelFallback(
  client: OpenCodeHttpClient,
  input: Parameters<OpenCodeHttpClient["createSession"]>[0],
  primaryModel: OpenCodePromptModelRef | undefined,
  fallbackModel: OpenCodePromptModelRef | undefined,
  onFallback?: (model: OpenCodePromptModelRef, error: unknown) => void
) {
  try {
    return await client.createSession({ ...input, model: toOpenCodeSessionModelRef(primaryModel) });
  } catch (error) {
    if (!fallbackModel) {
      throw error;
    }
    onFallback?.(fallbackModel, error);
    return client.createSession({ ...input, model: toOpenCodeSessionModelRef(fallbackModel) });
  }
}

async function promptAsyncWithOpenCodeModelFallback(
  client: OpenCodeHttpClient,
  sessionId: string,
  input: PromptAsyncInput,
  primaryModel: OpenCodePromptModelRef | undefined,
  fallbackModel: OpenCodePromptModelRef | undefined,
  onFallback?: (model: OpenCodePromptModelRef, error: unknown) => void
) {
  try {
    await client.promptAsync(sessionId, withOpenCodePromptModel(input, primaryModel));
  } catch (error) {
    if (!fallbackModel) {
      throw error;
    }
    onFallback?.(fallbackModel, error);
    await client.promptAsync(sessionId, withOpenCodePromptModel(input, fallbackModel));
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function currentArtifactRecord(storage: SqliteStorage, taskId: string, kind: ArtifactKind) {
  return storage
    .listArtifactRecords(taskId, kind)
    .filter((artifact) => artifact.status === "current")
    .sort((left, right) => right.version - left.version)[0];
}

async function abortPlanningTurnBeforeExecution(
  storage: SqliteStorage,
  options: BuildApiAppOptions,
  task: Task,
  runtimeBinding: TaskRuntimeBinding | undefined
) {
  if (!runtimeBinding || !options.runtimeAdapter) {
    return;
  }

  const timeoutMs = parseBoundedAbortTimeoutMs((options.githubEnv ?? process.env).VELA_OPENCODE_PLAN_ACCEPT_ABORT_TIMEOUT_MS);
  const abortResult = options.runtimeAdapter.abort(runtimeBinding).then(
    () => ({ status: "completed" as const }),
    (error) => ({ status: "failed" as const, error })
  );
  const timeoutResult = sleep(timeoutMs).then(() => ({ status: "timeout" as const }));
  const result = await Promise.race([abortResult, timeoutResult]);

  if (result.status === "failed") {
    appendEvent(storage, task.id, "runtime_event", task.stage, {
      subtype: "runtime.planning_abort_failed",
      message: formatUnknownError(result.error)
    });
  }
  if (result.status === "timeout") {
    appendEvent(storage, task.id, "runtime_event", task.stage, {
      subtype: "runtime.planning_abort_timeout",
      message: `OpenCode planning abort did not finish within ${timeoutMs}ms; continuing with execution.`
    });
  }
}

async function startPlanningWithTimeout(input: {
  start: Promise<{ primarySessionRef?: OpenCodeSessionRef } | void> | undefined;
  timeoutMs: number | undefined;
}): Promise<
  | { status: "completed"; value: { primarySessionRef?: OpenCodeSessionRef } | void }
  | { status: "timeout"; timeoutMs: number }
> {
  if (!input.start) {
    return { status: "completed", value: undefined };
  }
  if (input.timeoutMs === undefined) {
    return { status: "completed", value: await input.start };
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ status: "timeout"; timeoutMs: number }>((resolve) => {
    timeoutId = setTimeout(() => resolve({ status: "timeout", timeoutMs: input.timeoutMs ?? 0 }), input.timeoutMs);
  });
  try {
    return await Promise.race([input.start.then((value) => ({ status: "completed" as const, value })), timeout]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

function parsePlanningStartTimeoutMs(rawValue: string | undefined): number | undefined {
  if (rawValue === "0") {
    return undefined;
  }
  if (rawValue === undefined || rawValue.trim() === "") {
    return 240_000;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 240_000;
  }
  return Math.min(parsed, 600_000);
}

function parseBoundedAbortTimeoutMs(rawValue: string | undefined): number {
  if (rawValue === undefined || rawValue.trim() === "") {
    return 1500;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 1500;
  }
  return Math.min(parsed, 10_000);
}

function createDefaultOpenCodeRunTask(
  options: BuildApiAppOptions,
  storage: SqliteStorage,
  promptDispatchGate: PromptDispatchGate
): BuildApiAppOptions["runTask"] | undefined {
  const env = options.githubEnv ?? process.env;
  const serverUrl = env.VELA_OPENCODE_SERVER_URL?.trim();
  if (!serverUrl) {
    return undefined;
  }

  const timeoutMs = Number(env.VELA_OPENCODE_RUN_TIMEOUT_MS ?? env.VELA_OPENCODE_RUN_WAIT_MS ?? "300000");
  const pollMs = Number(env.VELA_OPENCODE_RUN_POLL_MS ?? "1000");
  const retryPolicy = parseOpenCodeRetryPolicy(env);
  const configuredModel = parseOpenCodeModelRef(env.VELA_OPENCODE_MODEL) ?? parseOpenCodeModelRef(env.VELA_OPENCODE_FALLBACK_MODEL);
  const configuredFallbackModel = distinctOpenCodeFallbackModel(configuredModel, parseOpenCodeModelRef(env.VELA_OPENCODE_FALLBACK_MODEL));

  return async ({ task, binding, executionContract, dsl }) => {
    const client = createOpenCodeHttpClient({
      baseUrl: serverUrl,
      worktreePath: binding.worktree.path,
      fetch: options.fetch
    });
    const dirtyWorktree = gitStatusExcludingVelaArtifacts(binding.worktree.path);
    if (dirtyWorktree.trim()) {
      throw new Error("runtime worktree has uncommitted changes before OpenCode execution");
    }
    const runWithRetry = <T>(operation: string, action: () => Promise<T>) =>
      withOpenCodeRetry(operation, action, {
        ...retryPolicy,
        onRetry: ({ attempt, error }) => {
          appendEvent(storage, task.id, "runtime_event", task.stage, {
            subtype: "runtime.retry",
            message: `OpenCode ${operation} attempt ${attempt} failed: ${formatUnknownError(error)}`,
            operation,
            attempt
          });
        }
      });
    let executionModel = configuredModel;
    const sessionResolution = await resolveOpenCodeExecutionSession({
      primarySessionRef: binding.runtime.primarySessionRef,
      serverUrl,
      createSession: () =>
        runWithRetry("create_session", () =>
          createOpenCodeSessionWithModelFallback(
            client,
            {
              title: `Vela execution ${task.id}`,
              agent: "build",
              permission: buildStagePermissionRules("execution")
            },
            configuredModel,
            configuredFallbackModel,
            (model, error) => {
              executionModel = model;
              appendEvent(storage, task.id, "runtime_event", task.stage, {
                subtype: "runtime.model_fallback",
                message: `OpenCode create_session fell back to ${model.providerID}/${model.modelID}: ${formatUnknownError(error)}`
              });
            }
          )
        )
    });
    const session = sessionResolution.session;
    if (sessionResolution.source === "bound_primary") {
      await runWithRetry("session_update_permission", () =>
        client.updateSessionPermission(session.id, buildStagePermissionRules("execution"))
      );
      appendEvent(storage, task.id, "runtime_event", task.stage, {
        subtype: "runtime.session_reused",
        message: "Reusing bound OpenCode primary session for execution."
      });
      appendEvent(storage, task.id, "runtime_event", task.stage, {
        subtype: "runtime.permission_profile_updated",
        message: "OpenCode primary session permissions upgraded for execution."
      });
    }
    if (sessionResolution.source === "created_from_pending") {
      appendEvent(storage, task.id, "runtime_event", task.stage, {
        subtype: "runtime.session_bound",
        message: "Created OpenCode primary session for pending task binding."
      });
    }
    if (binding.runtime.currentExecutionRunId) {
      storage.updateExecutionRun(binding.runtime.currentExecutionRunId, { opencodeSessionId: session.id });
    }
    const activeBinding = storage.updateRuntimeBinding(task.id, {
      runtime: {
        ...binding.runtime,
        status: "executing",
        primarySessionRef: sessionResolution.primarySessionRef
      },
      updatedAt: new Date().toISOString()
    });
    const sessionId = activeBinding.runtime.primarySessionRef.rawId;
    const logs = [`opencode session: ${sessionId}`, `opencode session source: ${sessionResolution.source}`, `opencode server: ${serverUrl}`];
    const contextManifest = latestArtifactPayload<ContextManifest>(storage, task.id, "context_manifest");
    const deliveryPlan = latestArtifactPayload<DeliveryPlan>(storage, task.id, "delivery_plan");
    const executionPrompt = buildVelaExecutionPrompt({
      taskId: task.id,
      executionContract,
      contextManifest,
      deliveryPlan,
      dsl
    });
    const workflowStopPolicy = createExecutionWorkflowStopPolicy(dsl.verify.commands);
    const eventBridge = startOpenCodeEventBridge({
      storage,
      task,
      binding: activeBinding,
      serverUrl,
      fetch: options.fetch,
      onTranslatedEvent: (event) => {
        const stop = workflowStopPolicy.observe(event);
        if (!stop) {
          return;
        }
        appendEvent(storage, task.id, "runtime_event", task.stage, {
          subtype: "runtime.workflow_policy_stop",
          code: stop.code,
          message: stop.message,
          command: stop.command,
          evidence: stop.evidence
        });
      }
    });

    let pollResult: { status: OpenCodeSessionStatus; polls: number; earlyStop?: ExecutionWorkflowStop };
    try {
      await runWithRetry("prompt_async", async () => {
        const reservation = promptDispatchGate.reserve({ taskId: task.id, sessionId, operation: "prompt_async" });
        if (!reservation) {
          throw new Error("prompt dispatch already in progress");
        }
        try {
          await promptAsyncWithOpenCodeModelFallback(
            client,
            sessionId,
            executionPrompt,
            executionModel,
            configuredFallbackModel,
            (model, error) => {
              executionModel = model;
              appendEvent(storage, task.id, "runtime_event", task.stage, {
                subtype: "runtime.model_fallback",
                message: `OpenCode prompt_async fell back to ${model.providerID}/${model.modelID}: ${formatUnknownError(error)}`
              });
            }
          );
        } finally {
          reservation.release();
        }
      });

      pollResult = await waitForOpenCodeSessionIdle(
        {
          getSessionStatus: () => runWithRetry("session_status", () => client.getSessionStatus())
        },
        sessionId,
        { timeoutMs, pollMs, earlyStop: workflowStopPolicy.current }
      );
      logs.push(`opencode status: ${pollResult.status.type}`, `opencode polls: ${pollResult.polls}`);
      if (pollResult.earlyStop) {
        logs.push(`opencode early stop: ${pollResult.earlyStop.code}`, `opencode early stop command: ${pollResult.earlyStop.command}`);
        await runWithRetry("abort", () => client.abort(sessionId));
      }

      const asyncModelError = pollResult.earlyStop ? undefined : await latestOpenCodeAssistantErrorForModel(client, sessionId, executionModel);
      if (asyncModelError && configuredFallbackModel && executionModel !== configuredFallbackModel) {
        executionModel = configuredFallbackModel;
        appendEvent(storage, task.id, "runtime_event", task.stage, {
          subtype: "runtime.model_fallback",
          message: `OpenCode execution fell back to ${configuredFallbackModel.providerID}/${configuredFallbackModel.modelID}: ${asyncModelError}`
        });
        await runWithRetry("prompt_async", async () => {
          const reservation = promptDispatchGate.reserve({ taskId: task.id, sessionId, operation: "prompt_async" });
          if (!reservation) {
            throw new Error("prompt dispatch already in progress");
          }
          try {
            await client.promptAsync(sessionId, withOpenCodePromptModel(executionPrompt, configuredFallbackModel));
          } finally {
            reservation.release();
          }
        });
        pollResult = await waitForOpenCodeSessionIdle(
          {
            getSessionStatus: () => runWithRetry("session_status", () => client.getSessionStatus())
          },
          sessionId,
          { timeoutMs, pollMs, earlyStop: workflowStopPolicy.current }
        );
        logs.push(`opencode fallback status: ${pollResult.status.type}`, `opencode fallback polls: ${pollResult.polls}`);
      }
    } finally {
      await eventBridge.stop();
    }

    await runWithRetry("diff", () => client.getDiff(sessionId));
    const { diffStat, fullDiff } = gitDiffIncludingUntracked(activeBinding.worktree.path);
    if (!diffStat.trim() && !fullDiff.trim()) {
      throw new Error("execution_no_diff: OpenCode completed without worktree changes; the assistant must edit files with tools, not only answer with code in chat");
    }
    const changeArtifact = buildAuditedChangeArtifactFromDiff({
      baseSha: activeBinding.worktree.baseSha,
      headSha: hashText(fullDiff || diffStat || activeBinding.worktree.baseSha),
      diffStat,
      fullDiff,
      skillPolicy: executionContract.executionPolicy
    });
    const verifyReport = runVerifier({ cwd: activeBinding.worktree.path, commands: dsl.verify.commands, run: options.verifyRun });

    logs.push(`git diff files: ${changeArtifact.filesChanged.length}`, `verify: ${verifyReport.status}`);
    return { logs, changeArtifact, verifyReport };
  };
}

function parseOpenCodeRetryPolicy(env: Record<string, string | undefined>): { attempts: number; baseMs: number } {
  const attempts = Number(env.VELA_OPENCODE_RETRY_ATTEMPTS ?? "3");
  const baseMs = Number(env.VELA_OPENCODE_RETRY_BASE_MS ?? "250");
  return {
    attempts: Number.isFinite(attempts) && attempts > 0 ? Math.floor(attempts) : 3,
    baseMs: Number.isFinite(baseMs) && baseMs >= 0 ? Math.floor(baseMs) : 250
  };
}

async function withOpenCodeRetry<T>(
  operation: string,
  action: () => Promise<T>,
  options: {
    attempts: number;
    baseMs: number;
    onRetry?: (input: { attempt: number; error: unknown }) => void;
  }
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      if (attempt >= options.attempts) {
        break;
      }
      options.onRetry?.({ attempt, error });
      if (options.baseMs > 0) {
        await sleep(options.baseMs * attempt);
      }
    }
  }

  throw new Error(`OpenCode ${operation} failed after ${options.attempts} attempts: ${formatUnknownError(lastError)}`);
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function waitForOpenCodeSessionIdle(
  client: Pick<OpenCodeHttpClient, "getSessionStatus">,
  sessionId: string,
  options: { timeoutMs: number; pollMs: number; earlyStop?: () => ExecutionWorkflowStop | undefined }
): Promise<{ status: OpenCodeSessionStatus; polls: number; earlyStop?: ExecutionWorkflowStop }> {
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0 ? options.timeoutMs : 300000;
  const pollMs = Number.isFinite(options.pollMs) && options.pollMs > 0 ? options.pollMs : 1000;
  const deadline = Date.now() + timeoutMs;
  let polls = 0;
  let observedSession = false;

  while (true) {
    polls += 1;
    const statusMap = await client.getSessionStatus();
    const status = statusMap[sessionId];
    if (status) {
      observedSession = true;
    }
    const earlyStop = options.earlyStop?.();
    if (earlyStop) {
      return { status: status ?? { type: "idle" }, polls, earlyStop };
    }
    if (!status && observedSession) {
      return { status: { type: "idle" }, polls };
    }
    if (!status && !observedSession && Date.now() < deadline) {
      await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
      continue;
    }
    if (!status) {
      throw new Error(`OpenCode session ${sessionId} did not appear in status before timeout`);
    }
    if (status.type === "idle") {
      return { status, polls };
    }

    if (Date.now() >= deadline) {
      throw new Error(`OpenCode session ${sessionId} did not become idle before timeout; last status: ${status.type}`);
    }

    await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
  }
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const velaSessionArtifactPathspec = ":(exclude).vela/tasks/**";

function gitStatusExcludingVelaArtifacts(cwd: string): string {
  return git(cwd, "status", "--porcelain", "--", ".", velaSessionArtifactPathspec);
}

function dirtyProductFilesForPlanAcceptance(storage: SqliteStorage, task: Task): string[] {
  const binding = storage.getRuntimeBinding(task.id);
  if (!binding || binding.runtime.status !== "ready") {
    return [];
  }
  return gitStatusExcludingVelaArtifacts(binding.worktree.path)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .flatMap(gitStatusLinePaths)
    .filter((path) => path.length > 0);
}

function gitStatusLinePaths(line: string): string[] {
  const pathText = line.replace(/^[ MADRCUT?!]{1,2}\s+/, "").trim();
  if (!pathText) {
    return [];
  }
  return pathText
    .split(" -> ")
    .map((path) => path.trim())
    .filter((path) => path.length > 0);
}

function gitDiffIncludingUntracked(cwd: string): { diffStat: string; fullDiff: string } {
  const trackedStat = git(cwd, "diff", "--stat", "--", ".", velaSessionArtifactPathspec);
  const trackedDiff = git(cwd, "diff", "--", ".", velaSessionArtifactPathspec);
  const untrackedPaths = git(cwd, "ls-files", "--others", "--exclude-standard", "--", ".", velaSessionArtifactPathspec)
    .split("\n")
    .filter((path) => path.length > 0)
    .sort();
  const untrackedSnapshots = untrackedPaths
    .map((path) => untrackedFileDiffSnapshot(cwd, path))
    .filter((snapshot): snapshot is { diff: string; statLine?: string } => Boolean(snapshot));
  const untrackedDiff = untrackedSnapshots.map((snapshot) => snapshot.diff).join("\n");
  const untrackedStat = untrackedSnapshots.map((snapshot) => snapshot.statLine).filter(Boolean).join("\n");

  return {
    diffStat: [trackedStat.trim(), untrackedStat.trim()].filter(Boolean).join("\n"),
    fullDiff: [trackedDiff.trim(), untrackedDiff.trim()].filter(Boolean).join("\n")
  };
}

function untrackedFileDiffSnapshot(cwd: string, relativePath: string): { diff: string; statLine?: string } | undefined {
  try {
    const contents = readFileSync(resolvePath(cwd, relativePath));
    if (contents.includes(0)) {
      return {
        diff: [
          `diff --git a/${relativePath} b/${relativePath}`,
          "new file mode 100644",
          `Binary files /dev/null and b/${relativePath} differ`
        ].join("\n"),
        statLine: `${relativePath} | Bin 0 -> ${contents.byteLength} bytes`
      };
    }
    const text = contents.toString("utf8");
    const lines = text.length === 0 ? [] : text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
    const diff = syntheticNewFileTextDiff(relativePath, lines);
    return {
      diff,
      ...(lines.length > 0 ? { statLine: `${relativePath} | ${lines.length} +` } : {})
    };
  } catch {
    return undefined;
  }
}

function syntheticNewFileTextDiff(relativePath: string, lines: string[]): string {
  const header = [
    `diff --git a/${relativePath} b/${relativePath}`,
    "new file mode 100644",
    `--- /dev/null`,
    `+++ b/${relativePath}`
  ];
  if (lines.length === 0) {
    return header.join("\n");
  }
  return [...header, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join("\n");
}

function buildChangeArtifactFromDiff(input: {
  baseSha: string;
  headSha: string;
  diffStat: string;
  fullDiff: string;
}): ChangeArtifact {
  const filesChanged = extractChangedFiles(input.fullDiff || input.diffStat);
  const forbiddenFilesTouched = filesChanged
    .map((file) => file.path)
    .filter((path) => path.startsWith("backend/") || path.includes("package-lock.json") || path.includes("pnpm-lock.yaml"));

  return {
    schemaVersion: "vela.change.v1",
    baseSha: input.baseSha,
    headSha: input.headSha,
    filesChanged,
    diffSummary: input.diffStat.trim() || "No git diff stat was produced",
    patch: input.fullDiff.trim(),
    forbiddenFilesTouched,
    riskFlags: forbiddenFilesTouched.length > 0 ? ["forbidden_files_touched"] : [],
    auditStatus: forbiddenFilesTouched.length > 0 || filesChanged.length === 0 ? "needs_human" : "passed"
  };
}

function extractChangedFiles(diffText: string): ChangeArtifact["filesChanged"] {
  const fromDiffHeaders = [...diffText.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((match) => ({
    path: match[2] ?? match[1] ?? "",
    changeType: "modify" as const
  }));

  if (fromDiffHeaders.length > 0) {
    return fromDiffHeaders.filter((file) => file.path.length > 0);
  }

  return diffText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("|"))
    .map((line) => line.split("|")[0]?.trim() ?? "")
    .filter((path) => path.length > 0 && path !== "file")
    .map((path) => ({ path, changeType: "modify" as const }));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

function titleFromRequirement(requirement: string): string {
  return requirement.length > 48 ? `${requirement.slice(0, 48)}...` : requirement;
}
