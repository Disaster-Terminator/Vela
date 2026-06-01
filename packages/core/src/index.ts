import { z } from "zod";

export const workspacePackageName = "@vela/core";

export const TaskStageSchema = z.enum([
  "created",
  "clarifying",
  "requirement_ready",
  "dsl_ready",
  "skill_matched",
  "context_ready",
  "plan_ready",
  "waiting_user",
  "executing",
  "waiting_permission",
  "diff_ready",
  "auditing",
  "audit_passed",
  "verifying",
  "verified",
  "needs_repair",
  "needs_plan_revision",
  "pr_ready",
  "pr_created",
  "failed",
  "cancelled"
]);

export type TaskStage = z.infer<typeof TaskStageSchema>;

export const ArtifactKindSchema = z.enum([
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
  requirement: ArtifactRecordSchema.optional(),
  requirement_boundary_claims: ArtifactRecordSchema.optional(),
  dsl: ArtifactRecordSchema.optional(),
  skill_match: ArtifactRecordSchema.optional(),
  context_manifest: ArtifactRecordSchema.optional(),
  delivery_plan: ArtifactRecordSchema.optional(),
  opencode_execution: ArtifactRecordSchema.optional(),
  change_artifact: ArtifactRecordSchema.optional(),
  verify_report: ArtifactRecordSchema.optional(),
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
  return command.replace(/^cd\s+(\S*\/)?\.vela\/worktrees(?:-[^/\s]+)?\/[^\s]+\s+&&\s+/i, "").replace(/^cd\s+\/[^\s]+\s+&&\s+/i, "");
}

function sanitizeRuntimeFilePath(filePath: string | undefined): string | undefined {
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

export const RequirementDslSchema = z.object({
  schemaVersion: z.literal("vela.dsl.v1"),
  intent: z.string().min(1),
  entity: z.string().min(1),
  layers: z.array(z.enum(["frontend", "backend", "db", "test"])).min(1),
  surfaces: z
    .array(
      z.object({
        kind: z.string().min(1),
        route: z.string().optional(),
        componentHint: z.string().optional()
      })
    )
    .min(1),
  fields: z.array(z.object({ name: z.string().min(1), source: z.string().min(1) })),
  constraints: z.object({
    backendChange: z.boolean(),
    persistence: z.boolean(),
    fakeDataAllowed: z.boolean()
  }),
  acceptanceCriteria: z.array(z.string()).min(1),
  verify: z.object({
    commands: z.array(VerifyCommandSpecSchema).min(1)
  })
});

export type RequirementDsl = z.infer<typeof RequirementDslSchema>;

export const SkillMatchArtifactSchema = z.object({
  schemaVersion: z.literal("vela.skill_match.v1"),
  skillId: z.string().min(1),
  skillName: z.string().min(1),
  confidence: z.number().min(0).max(1),
  matchedIntents: z.array(z.string()),
  matchedEntities: z.array(z.string())
});

export type SkillMatchArtifact = z.infer<typeof SkillMatchArtifactSchema>;

export const ContextManifestSchema = z.object({
  schemaVersion: z.literal("vela.context.v1"),
  repo: z.string().min(1),
  baseSha: z.string().min(1),
  files: z
    .array(
      z.object({
        path: z.string().min(1),
        role: z.string().min(1),
        reason: z.string().min(1),
        sha: z.string().min(1),
        selectedBy: z.string().min(1),
        confidence: z.number().min(0).max(1)
      })
    )
    .min(1),
  rejectedCandidates: z.array(z.object({ path: z.string().min(1), reason: z.string().min(1) })),
  missingEvidence: z.array(z.string()),
  unknowns: z.array(z.string())
});

export type ContextManifest = z.infer<typeof ContextManifestSchema>;

export const DeliveryPlanSchema = z.object({
  schemaVersion: z.literal("vela.plan.v1"),
  goal: z.string().min(1),
  files: z.array(z.string()).min(1),
  steps: z.array(z.string()).min(1),
  outOfScope: z.array(z.string()),
  verifyCommands: z.array(VerifyCommandSpecSchema).min(1),
  risks: z.array(z.string())
});

export type DeliveryPlan = z.infer<typeof DeliveryPlanSchema>;

export const ExecutionPolicySchema = z.object({
  plannedFiles: z.array(
    z.object({
      path: z.string().min(1),
      operation: z.enum(["inspect", "modify", "create", "delete", "test", "migration", "verify-only"]),
      reason: z.string().min(1),
      proves: z.array(z.string()).optional()
    })
  ),
  safetyDenyGlobs: z.array(z.string()),
  requiresPlanRevisionWhen: z.array(
    z.enum([
      "touch_outside_planned_files",
      "add_dependency_or_lockfile",
      "modify_auth_or_security",
      "add_or_change_migration",
      "change_public_api_contract"
    ])
  ),
  maxUnplannedTestFiles: z.number().int().nonnegative().optional(),
  source: z.enum(["accepted_plan"])
});

export type ExecutionPolicy = z.infer<typeof ExecutionPolicySchema>;

const ExecutionSourceArtifactVersionSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().positive()
});

export const ExecutionContractSchema = z.object({
  schemaVersion: z.literal("vela.execution.v1"),
  taskId: z.string().min(1),
  worktreePath: z.string().min(1),
    runtime: z.object({
      kind: z.literal("opencode"),
      bindingId: z.string().min(1),
      worktreeId: z.string().min(1),
      executionRunId: z.string().min(1),
      primarySessionRef: BackendRawRefSchema
    }),
  runtimePolicy: z.object({
    permissionMode: z.enum(["accept_edits_with_escalation"]),
    subagentPolicy: z.enum(["disabled", "read_only"]),
    eventScope: z.enum(["primary_session"])
  }),
  sourceArtifactVersions: z.object({
    requirement: ExecutionSourceArtifactVersionSchema,
    dsl: ExecutionSourceArtifactVersionSchema,
    contextManifest: ExecutionSourceArtifactVersionSchema,
    plan: ExecutionSourceArtifactVersionSchema
  }),
  skillContract: z.object({
    id: z.string().min(1),
    hash: z.string().min(1)
  }),
  requirementArtifactId: z.string().min(1),
  dslArtifactId: z.string().min(1),
  contextManifestArtifactId: z.string().min(1),
  planArtifactId: z.string().min(1),
  executionPolicy: ExecutionPolicySchema,
  skillPolicy: ExecutionPolicySchema.optional(),
  instructions: z.string().min(1)
});

export type ExecutionContract = z.infer<typeof ExecutionContractSchema>;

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
