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
  "pr_ready",
  "pr_created",
  "failed",
  "cancelled"
]);

export type TaskStage = z.infer<typeof TaskStageSchema>;

export const ArtifactKindSchema = z.enum([
  "requirement",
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
  skillPolicy: z.object({
    allowedFileGlobs: z.array(z.string()),
    forbiddenFileGlobs: z.array(z.string()),
    maxFilesChanged: z.number().int().positive(),
    requireHumanApprovalWhen: z.array(z.string()).optional()
  }),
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
