import { z } from "zod";

export const workspacePackageName = "@vela/core";

export const DEFAULT_VELA_RUNTIME_ROOT = ".vela/runtime";
export const DEFAULT_VELA_TASK_WORKTREE_ROOT = ".vela-worktrees";
export const DEFAULT_VELA_TASK_ARTIFACT_ROOT = ".vela";
export const DEFAULT_VELA_OPENCODE_PROFILE_ROOT = ".opencode/vela";
export const DEFAULT_VELA_LIVE_RUN_ROOT = ".vela-live-runs";

export type VelaPathSemantics = {
  velaRuntimeRoot: string;
  taskWorktreeRoot: string;
  taskArtifactRoot: string;
  opencodeProfileRoot: string;
  liveRunRoot: string;
};

export function defaultVelaPathSemantics(): VelaPathSemantics {
  return {
    velaRuntimeRoot: DEFAULT_VELA_RUNTIME_ROOT,
    taskWorktreeRoot: DEFAULT_VELA_TASK_WORKTREE_ROOT,
    taskArtifactRoot: DEFAULT_VELA_TASK_ARTIFACT_ROOT,
    opencodeProfileRoot: DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
    liveRunRoot: DEFAULT_VELA_LIVE_RUN_ROOT
  };
}

export type VelaArtifactWorkspace = {
  root: string;
  files: {
    plan: string;
    pr: string;
    skillProposal: string;
  };
};

export function buildVelaArtifactWorkspace(_taskId: string, artifactRoot = DEFAULT_VELA_TASK_ARTIFACT_ROOT): VelaArtifactWorkspace {
  const root = trimTrailingSlash(artifactRoot) || DEFAULT_VELA_TASK_ARTIFACT_ROOT;
  return {
    root,
    files: {
      plan: `${root}/plan.md`,
      pr: `${root}/pr.md`,
      skillProposal: `${root}/skill-proposal.md`
    }
  };
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/g, "");
}

export const TaskStageSchema = z.enum([
  "created",
  "planning",
  "waiting_question",
  "plan_ready",
  "executing",
  "waiting_permission",
  "verifying",
  "verified",
  "needs_repair",
  "pr_ready",
  "pr_created",
  "failed",
  "cancelled"
]);

export type TaskStage = z.infer<typeof TaskStageSchema>;

export const ArtifactKindSchema = z.enum([
  "plan",
  "execution_run",
  "change_summary",
  "verify_report",
  "pr_handoff",
  "pr_artifact"
]);

export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

export const ArtifactStatusSchema = z.enum(["current", "stale"]);
export type ArtifactStatus = z.infer<typeof ArtifactStatusSchema>;

export const ArtifactRecordSchema = z.object({
  id: z.string().min(1),
  kind: ArtifactKindSchema,
  version: z.number().int().positive(),
  status: ArtifactStatusSchema
});

export type ArtifactRecord = z.infer<typeof ArtifactRecordSchema>;

export const ArtifactRecordMapSchema = z.object({
  plan: ArtifactRecordSchema.optional(),
  execution_run: ArtifactRecordSchema.optional(),
  change_summary: ArtifactRecordSchema.optional(),
  verify_report: ArtifactRecordSchema.optional(),
  pr_handoff: ArtifactRecordSchema.optional(),
  pr_artifact: ArtifactRecordSchema.optional()
});

export type ArtifactRecordMap = z.infer<typeof ArtifactRecordMapSchema>;

export const TaskStateSchema = z.object({
  taskId: z.string().min(1),
  stage: TaskStageSchema,
  artifacts: ArtifactRecordMapSchema
});

export type TaskState = z.infer<typeof TaskStateSchema>;

export const TaskShellTargetSchema = z.object({
  schemaVersion: z.literal("vela.task_shell_target.v1"),
  taskId: z.string().min(1),
  mode: z.enum(["vela_shell", "opencode_app"]),
  href: z.string().min(1),
  runtimeStatus: z.string().min(1),
  sessionBound: z.boolean()
});

export type TaskShellTarget = z.infer<typeof TaskShellTargetSchema>;

export const TaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  stage: TaskStageSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  archivedAt: z.string().datetime().nullable().optional()
});

export type Task = z.infer<typeof TaskSchema>;

export const TaskEventSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  type: z.enum([
    "message_received",
    "stage_transitioned",
    "artifact_recorded",
    "permission_requested",
    "permission_resolved",
    "runtime_event",
    "verification_completed",
    "pr_created",
    "skill_proposal_promoted",
    "error"
  ]),
  stage: TaskStageSchema,
  createdAt: z.string().datetime(),
  payload: z.record(z.unknown())
});

export type TaskEvent = z.infer<typeof TaskEventSchema>;

export const RuntimeTimelineItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["assistant_message", "thinking", "tool", "permission", "question", "verification", "error", "pr", "event"]),
  title: z.string().min(1),
  stage: TaskStageSchema,
  createdAt: z.string().datetime(),
  body: z.string().min(1).optional(),
  status: z.string().min(1).optional(),
  operationKey: z.string().min(1).optional(),
  tool: z.string().min(1).optional(),
  command: z.string().min(1).optional(),
  filePath: z.string().min(1).optional(),
  input: z.record(z.unknown()).optional(),
  structured: z.record(z.unknown()).optional(),
  content: z.array(z.record(z.unknown())).optional()
});

export type RuntimeTimelineItem = z.infer<typeof RuntimeTimelineItemSchema>;

export function runtimeTimelineFromEvents(events: TaskEvent[]): RuntimeTimelineItem[] {
  return events.map(runtimeTimelineItemFromEvent).filter((item): item is RuntimeTimelineItem => Boolean(item));
}

function runtimeTimelineItemFromEvent(event: TaskEvent): RuntimeTimelineItem | null {
  if (event.type === "runtime_event") {
    return runtimeTimelineItemFromRuntimeEvent(event);
  }

  if (event.type === "permission_requested") {
    return {
      id: event.id,
      kind: "permission",
      title: firstPayloadString(event.payload, "title") ?? firstPayloadString(event.payload, "command") ?? "Permission requested",
      body: firstPayloadString(event.payload, "risk"),
      command: sanitizeRuntimeCommand(firstPayloadString(event.payload, "command")),
      status: "pending",
      stage: event.stage,
      createdAt: event.createdAt
    };
  }

  if (event.type === "message_received" && event.payload.subtype === "question_requested") {
    return {
      id: event.id,
      kind: "question",
      title: firstQuestionText(event.payload.questions) ?? "Question requested",
      status: "pending",
      stage: event.stage,
      createdAt: event.createdAt
    };
  }

  if (event.type === "verification_completed") {
    const status = firstPayloadString(event.payload, "status") ?? "completed";
    return {
      id: event.id,
      kind: "verification",
      title: `Verification ${status}`,
      status,
      stage: event.stage,
      createdAt: event.createdAt
    };
  }

  if (event.type === "pr_created") {
    return {
      id: event.id,
      kind: "pr",
      title: "Pull request created",
      body: firstPayloadString(event.payload, "url"),
      status: "created",
      stage: event.stage,
      createdAt: event.createdAt
    };
  }

  if (event.type === "error") {
    const code = firstPayloadString(event.payload, "code");
    const message = firstPayloadString(event.payload, "message");
    return {
      id: event.id,
      kind: "error",
      title: code ?? message ?? "Error",
      body: code && message ? message : undefined,
      status: "error",
      stage: event.stage,
      createdAt: event.createdAt
    };
  }

  return null;
}

function runtimeTimelineItemFromRuntimeEvent(event: TaskEvent): RuntimeTimelineItem | null {
  const subtype = firstPayloadString(event.payload, "subtype");
  if (subtype === "transcript.assistant") {
    const message = firstPayloadString(event.payload, "message");
    return message && !isInternalRuntimeMessage(message)
      ? {
          id: event.id,
          kind: "assistant_message",
          title: "Agent",
          body: message,
          stage: event.stage,
          createdAt: event.createdAt
        }
      : null;
  }

  if (subtype === "transcript.thinking") {
    const message = firstPayloadString(event.payload, "message");
    return message
      ? {
          id: event.id,
          kind: "thinking",
          title: "Thinking",
          body: message,
          stage: event.stage,
          createdAt: event.createdAt
        }
      : null;
  }

  if (subtype?.startsWith("runtime.tool.")) {
    const command = sanitizeRuntimeCommand(firstPayloadString(event.payload, "command"));
    const filePath = sanitizeRuntimeFilePath(firstPayloadString(event.payload, "filePath"));
    const title = firstPayloadString(event.payload, "title") ?? command ?? filePath ?? firstPayloadString(event.payload, "tool") ?? "Tool";
    const displayTitle = sanitizeRuntimeFilePath(title) ?? sanitizeRuntimeCommand(title) ?? title;
    return {
      id: event.id,
      kind: "tool",
      title: displayTitle,
      operationKey: runtimeOperationKey(firstPayloadString(event.payload, "toolCallId")),
      tool: firstPayloadString(event.payload, "tool"),
      command,
      filePath,
      body: firstPayloadString(event.payload, "error"),
      status: firstPayloadString(event.payload, "status"),
      input: firstPayloadRecord(event.payload, "input"),
      structured: firstPayloadRecord(event.payload, "structured"),
      content: firstPayloadRecordArray(event.payload, "content"),
      stage: event.stage,
      createdAt: event.createdAt
    };
  }

  return null;
}

function firstPayloadString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function runtimeOperationKey(toolCallId: string | undefined): string | undefined {
  if (!toolCallId) {
    return undefined;
  }
  let hash = 2166136261;
  for (let index = 0; index < toolCallId.length; index += 1) {
    hash ^= toolCallId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `tool-${(hash >>> 0).toString(36)}`;
}

function firstPayloadRecord(payload: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = payload[key];
  return isRecord(value) ? sanitizeRuntimeRecord(value) : undefined;
}

function firstPayloadRecordArray(payload: Record<string, unknown>, key: string): Array<Record<string, unknown>> | undefined {
  const value = payload[key];
  if (!Array.isArray(value)) {
    return undefined;
  }
  const records = value.filter(isRecord).map(sanitizeRuntimeRecord);
  return records.length > 0 ? records : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeRuntimeRecord(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record)
      .map(([key, value]) => {
        if (typeof value === "string") {
          if (/path$/i.test(key) || key === "file" || key === "filePath") {
            return [key, sanitizeRuntimeFilePath(value)];
          }
          if (key === "command") {
            return [key, sanitizeRuntimeCommand(value)];
          }
        }
        if (Array.isArray(value)) {
          return [key, value.map((item) => (isRecord(item) ? sanitizeRuntimeRecord(item) : item))];
        }
        if (isRecord(value)) {
          return [key, sanitizeRuntimeRecord(value)];
        }
        return [key, value];
      })
      .filter((entry): entry is [string, unknown] => entry[1] !== undefined)
  );
}

function firstQuestionText(value: unknown): string | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  for (const item of value) {
    if (item && typeof item === "object" && "question" in item && typeof item.question === "string" && item.question.trim().length > 0) {
      return item.question.trim();
    }
  }
  return undefined;
}

function sanitizeRuntimeCommand(command: string | undefined): string | undefined {
  if (!command) {
    return undefined;
  }
  return command
    .replace(/^cd\s+(\S*\/)?\.vela-worktrees\/[^\s]+\s+&&\s+/i, "")
    .replace(/^cd\s+(\S*\/)?\.vela\/worktrees(?:-[^/\s]+)?\/[^\s]+\s+&&\s+/i, "")
    .replace(/^cd\s+\/[^\s]+\s+&&\s+/i, "");
}

function sanitizeRuntimeFilePath(filePath: string | undefined): string | undefined {
  if (!filePath) {
    return undefined;
  }
  if (/(?:^|\/)\.vela-worktrees\/[^/]+\/?$/.test(filePath)) {
    return ".";
  }
  const relativeFlatWorktreePath = filePath.match(/(?:^|\/)\.vela-worktrees\/[^/]+\/(.+)$/)?.[1];
  if (relativeFlatWorktreePath) {
    return relativeFlatWorktreePath;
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

export function isInternalRuntimeMessage(message: string): boolean {
  return (
    /\bYou are executing a Vela PM-to-PR task\b/i.test(message) ||
    /\bExecution contract:\b/i.test(message) ||
    /\bContext manifest:\b/i.test(message) ||
    /\bDelivery plan:\b/i.test(message) ||
    /\bDSL:\b/i.test(message)
  );
}

// Internal runtime reference type. Do not expose this shape in public API
// responses; raw ids are provider-specific implementation details.
export const BackendRawRefSchema = z.object({
  provider: z.string().min(1),
  rawId: z.string().min(1),
  serverUrl: z.string().url().optional()
});

export type BackendRawRef = z.infer<typeof BackendRawRefSchema>;

export const TaskRuntimeBindingSchema = z
  .object({
    schemaVersion: z.literal("vela.runtime_binding.v1"),
    id: z.string().min(1),
    taskId: z.string().min(1),
    worktree: z.object({
      id: z.string().min(1),
      path: z.string().min(1),
      branch: z.string().min(1),
      baseSha: z.string().min(1)
    }),
    runtime: z.object({
      kind: z.literal("opencode"),
      status: z.enum(["starting", "ready", "executing", "aborting", "cancelled", "completed", "failed"]),
      ownership: z.enum(["attached", "managed"]).default("attached"),
      serverProcessRef: BackendRawRefSchema.optional(),
      primarySessionRef: BackendRawRefSchema,
      activeMessageRef: BackendRawRefSchema.optional(),
      lastEventRef: BackendRawRefSchema.optional(),
      currentExecutionRunId: z.string().min(1).optional()
    }),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime()
  })
  .refine((binding) => binding.id !== binding.runtime.primarySessionRef.rawId, {
    message: "Task runtime binding id must be a Vela product id, not an OpenCode raw session id",
    path: ["id"]
  })
  .refine((binding) => binding.runtime.ownership !== "managed" || !!binding.runtime.serverProcessRef, {
    message: "Managed OpenCode runtime bindings must include an owned server process reference",
    path: ["runtime", "serverProcessRef"]
  });

export type TaskRuntimeBinding = z.infer<typeof TaskRuntimeBindingSchema>;

export const ClarificationQuestionOptionSchema = z.object({
  label: z.string().min(1),
  description: z.string().optional().default(""),
  recommended: z.boolean().optional()
});

export const ClarificationQuestionSchema = z.object({
  slot: z.string().min(1),
  header: z.string().optional().default(""),
  question: z.string().min(1),
  options: z.array(ClarificationQuestionOptionSchema).default([]),
  multiple: z.boolean().optional(),
  custom: z.boolean().optional().default(true)
});

export type ClarificationQuestion = z.infer<typeof ClarificationQuestionSchema>;

export const RequirementArtifactSchema = z.object({
  schemaVersion: z.literal("vela.requirement.v1"),
  rawRequirement: z.string().min(1),
  clarificationQuestions: z.array(z.union([z.string(), ClarificationQuestionSchema])),
  clarificationAnswers: z.array(
    z.object({
      slot: z.string().min(1),
      value: z.unknown()
    })
  ),
  summary: z.string().min(1),
  inScope: z.array(z.string()).min(1),
  outOfScope: z.array(z.string()),
  acceptanceCriteria: z.array(z.string()).min(1)
});

export type RequirementArtifact = z.infer<typeof RequirementArtifactSchema>;

export const RequirementBoundaryClaimSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["frontend_display", "backend_api", "persistence", "data_freshness", "authz", "test_required", "no_fake_data"]),
  text: z.string().min(1),
  source: z.enum(["user", "clarification", "inferred"]),
  strength: z.enum(["must", "should", "maybe"]),
  evidenceSpan: z.string().optional()
});

export type RequirementBoundaryClaim = z.infer<typeof RequirementBoundaryClaimSchema>;

export const RequirementBoundaryClaimsSchema = z.array(RequirementBoundaryClaimSchema);

export type RequirementBoundaryClaims = z.infer<typeof RequirementBoundaryClaimsSchema>;

export const VerifyCommandSpecSchema = z.union([
  z.string().min(1),
  z.object({
    command: z.string().min(1),
    required: z.boolean().optional()
  })
]);

export type VerifyCommandSpec = z.infer<typeof VerifyCommandSpecSchema>;

export const VelaPlanSummarySchema = z.object({
  taskId: z.string().min(1),
  path: z.string().min(1),
  ready: z.boolean(),
  goal: z.string().min(1).optional(),
  blockers: z.array(z.string().min(1)).default([]),
  verifyCommands: z.array(z.string().min(1)).default([])
});

export type VelaPlanSummary = z.infer<typeof VelaPlanSummarySchema>;

export const ChangeArtifactSchema = z.object({
  schemaVersion: z.literal("vela.change.v1"),
  baseSha: z.string().min(1),
  headSha: z.string().min(1),
  filesChanged: z.array(
    z.object({
      path: z.string().min(1),
      changeType: z.enum(["add", "modify", "delete", "rename"])
    })
  ),
  diffSummary: z.string().min(1),
  patch: z.string(),
  forbiddenFilesTouched: z.array(z.string()),
  riskFlags: z.array(z.string()),
  auditStatus: z.enum(["passed", "failed", "needs_human"])
});

export type ChangeArtifact = z.infer<typeof ChangeArtifactSchema>;

export const VerifyCommandResultSchema = z.object({
  command: z.string().min(1),
  cwd: z.string().min(1),
  required: z.boolean().default(true),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().nonnegative(),
  status: z.enum(["passed", "failed", "not_configured"]),
  failedReason: z.string().optional()
});

export type VerifyCommandResult = z.infer<typeof VerifyCommandResultSchema>;

export const VerifyReportSchema = z.object({
  schemaVersion: z.literal("vela.verify.v1"),
  commands: z.array(VerifyCommandResultSchema).min(1),
  status: z.enum(["passed", "failed"])
});

export type VerifyReport = z.infer<typeof VerifyReportSchema>;

export const PrArtifactSchema = z.object({
  schemaVersion: z.literal("vela.pr.v1"),
  provider: z.literal("github"),
  owner: z.string().min(1),
  repo: z.string().min(1),
  branch: z.string().min(1),
  commitSha: z.string().min(1),
  url: z.string().url(),
  status: z.enum(["created", "failed"])
});

export type PrArtifact = z.infer<typeof PrArtifactSchema>;

export const LegacyPrHandoffArtifactSchema = z.object({
  schemaVersion: z.literal("vela.pr_handoff.v1"),
  taskId: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  baseBranch: z.string().min(1).optional(),
  headBranch: z.string().min(1).optional(),
  commitSha: z.string().min(1),
  verificationSummary: z.string().min(1)
});

export const PublicPrHandoffArtifactSchema = z.object({
  schemaVersion: z.literal("vela.pr_handoff.v2"),
  taskId: z.string().min(1),
  prTitle: z.string().min(1),
  prBody: z.string().min(1),
  handoffMarkdown: z.string().min(1),
  baseBranch: z.string().min(1).optional(),
  headBranch: z.string().min(1).optional(),
  commitSha: z.string().min(1),
  verificationSummary: z.string().min(1)
});

export const PrHandoffArtifactSchema = z.union([LegacyPrHandoffArtifactSchema, PublicPrHandoffArtifactSchema]);

export type PrHandoffArtifact = z.infer<typeof PrHandoffArtifactSchema>;

export function prHandoffPublicTitle(handoff: PrHandoffArtifact): string {
  return "prTitle" in handoff ? handoff.prTitle : handoff.title;
}

export function prHandoffPublicBody(handoff: PrHandoffArtifact): string {
  return "prBody" in handoff ? handoff.prBody : handoff.body;
}

export function prHandoffSourceMarkdown(handoff: PrHandoffArtifact): string {
  return "handoffMarkdown" in handoff ? handoff.handoffMarkdown : handoff.body;
}
