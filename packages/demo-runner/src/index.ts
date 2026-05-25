import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ChangeArtifact,
  ExecutionContract,
  PrArtifact,
  RequirementDsl,
  SkillMatchArtifact,
  Task,
  TaskEvent,
  VerifyReport
} from "@vela/core";
import {
  buildArticleWordCountDsl,
  buildChangeArtifactFromDiff,
  buildConduitContextManifest,
  buildDeliveryPlan,
  buildRequirementArtifact
} from "@vela/artifacts";
import type { RepoRunner, TaskWorktree } from "@vela/repo-runner";
import { matchSkill } from "@vela/skills";
import type { SqliteStorage } from "@vela/storage";
import { runVerifier, type CommandRunner } from "@vela/verifier";
import { buildStagePermissionRules, type OpenCodeHttpClient } from "@vela/opencode-runner";

export const demoRunnerPackageName = "@vela/demo-runner";

export type ExecuteChangeInput = {
  task: Task;
  worktreePath: string;
  worktree: TaskWorktree;
  dsl: RequirementDsl;
  executionContract: ExecutionContract;
};

export type ExecuteChangeResult = {
  logs: string[];
};

export type RunP0ArticleDemoInput = {
  taskId: string;
  requirement: string;
  storage: SqliteStorage;
  repoRunner: RepoRunner;
  prepareWorktree?: (input: { task: Task; worktree: TaskWorktree }) => Promise<void>;
  executeChange: (input: ExecuteChangeInput) => Promise<ExecuteChangeResult>;
  verifyRun?: CommandRunner;
  createPr?: (input: { task: Task; worktree: TaskWorktree; verifyReport: VerifyReport; changeArtifact: ChangeArtifact }) => Promise<PrArtifact>;
};

export type RunP0ArticleDemoResult = {
  task: Task;
  worktree: TaskWorktree;
  changeArtifact: ChangeArtifact;
  verifyReport: VerifyReport;
  prArtifact?: PrArtifact;
};

export type CreateOpenCodeDemoExecutorInput = {
  client: OpenCodeHttpClient;
  agent?: string;
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const articleContextPaths = [
  "frontend/src/routes/Article/Article.jsx",
  "frontend/src/components/ArticleMeta/ArticleMeta.jsx",
  "frontend/src/components/ArticleTags/ArticleTags.jsx",
  "frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx"
];

export async function runP0ArticleDemo(input: RunP0ArticleDemoInput): Promise<RunP0ArticleDemoResult> {
  const now = new Date().toISOString();
  let task: Task = {
    id: input.taskId,
    title: "Article word count and reading time",
    stage: "created",
    createdAt: now,
    updatedAt: now
  };
  input.storage.createTask(task);
  appendEvent(input.storage, task.id, "message_received", task.stage, { requirement: input.requirement });

  const requirement = buildRequirementArtifact({ rawRequirement: input.requirement });
  const requirementArtifact = input.storage.saveArtifact({ taskId: task.id, kind: "requirement", payload: requirement });
  task = stage(input.storage, task, "requirement_ready", { artifactId: requirementArtifact.record.id });

  const dsl = buildArticleWordCountDsl();
  const dslArtifact = input.storage.saveArtifact({ taskId: task.id, kind: "dsl", payload: dsl });
  task = stage(input.storage, task, "dsl_ready", { artifactId: dslArtifact.record.id });

  const matched = matchSkill(dsl);
  const skillMatch: SkillMatchArtifact = {
    schemaVersion: "vela.skill_match.v1",
    skillId: matched.skill.id,
    skillName: matched.skill.name,
    confidence: Math.min(1, matched.score / 16),
    matchedIntents: matched.reasons.filter((reason) => reason.startsWith("intent:")),
    matchedEntities: matched.reasons.filter((reason) => reason.startsWith("entity:"))
  };
  const skillArtifact = input.storage.saveArtifact({ taskId: task.id, kind: "skill_match", payload: skillMatch });
  task = stage(input.storage, task, "skill_matched", { artifactId: skillArtifact.record.id });

  const worktree = input.repoRunner.createTaskWorktree({ taskId: task.id });
  await input.prepareWorktree?.({ task, worktree });
  const contextManifest = buildConduitContextManifest({
    baseSha: worktree.baseSha,
    fileShas: hashContextFiles(worktree.path)
  });
  const contextArtifact = input.storage.saveArtifact({ taskId: task.id, kind: "context_manifest", payload: contextManifest });
  task = stage(input.storage, task, "context_ready", { artifactId: contextArtifact.record.id, worktreePath: worktree.path });

  const deliveryPlan = buildDeliveryPlan({ goal: requirement.summary, dsl });
  const planArtifact = input.storage.saveArtifact({ taskId: task.id, kind: "delivery_plan", payload: deliveryPlan });
  task = stage(input.storage, task, "plan_ready", { artifactId: planArtifact.record.id });

  const executionRunId = `demo-execution-${task.id}`;
  const executionContract: ExecutionContract = {
    schemaVersion: "vela.execution.v1",
    taskId: task.id,
    worktreePath: worktree.path,
    runtime: {
      kind: "opencode",
      bindingId: `demo-runtime-${task.id}`,
      worktreeId: `demo-worktree-${task.id}`,
      primarySessionRef: { provider: "opencode", rawId: `pending-${task.id}` },
      executionRunId
    },
    runtimePolicy: {
      permissionMode: "accept_edits_with_escalation",
      subagentPolicy: "disabled",
      eventScope: "primary_session"
    },
    sourceArtifactVersions: {
      requirement: { id: requirementArtifact.record.id, version: requirementArtifact.record.version },
      dsl: { id: dslArtifact.record.id, version: dslArtifact.record.version },
      contextManifest: { id: contextArtifact.record.id, version: contextArtifact.record.version },
      plan: { id: planArtifact.record.id, version: planArtifact.record.version }
    },
    skillContract: { id: matched.skill.id, hash: `sha256:${hashText(stableJson(matched.skill))}` },
    requirementArtifactId: requirementArtifact.record.id,
    dslArtifactId: dslArtifact.record.id,
    contextManifestArtifactId: contextArtifact.record.id,
    planArtifactId: planArtifact.record.id,
    skillPolicy: {
      allowedFileGlobs: matched.skill.changePolicy.allowedFileGlobs,
      forbiddenFileGlobs: matched.skill.changePolicy.forbiddenFileGlobs,
      maxFilesChanged: matched.skill.changePolicy.maxFilesChanged
    },
    instructions: [
      requirement.summary,
      "Only edit the Article detail frontend surface selected in the context manifest.",
      "Render word count and estimated reading time below the article body."
    ].join("\n")
  };
  const executionArtifact = input.storage.saveArtifact({
    taskId: task.id,
    kind: "opencode_execution",
    payload: executionContract
  });
  task = stage(input.storage, task, "executing", { artifactId: executionArtifact.record.id });

  const executionResult = await input.executeChange({ task, worktreePath: worktree.path, worktree, dsl, executionContract });
  appendEvent(input.storage, task.id, "stage_transitioned", "executing", { logs: executionResult.logs });

  const diff = input.repoRunner.collectDiff(worktree.path);
  const changeArtifact = buildChangeArtifactFromDiff({
    baseSha: worktree.baseSha,
    headSha: hashText(diff.full || diff.stat),
    diffStat: diff.stat,
    fullDiff: diff.full,
    skillPolicy: executionContract.skillPolicy
  });
  const changeRecord = input.storage.saveArtifact({ taskId: task.id, kind: "change_artifact", payload: changeArtifact });
  task = stage(input.storage, task, "diff_ready", { artifactId: changeRecord.record.id });
  task = stage(input.storage, task, changeArtifact.auditStatus === "passed" ? "audit_passed" : "failed", {
    auditStatus: changeArtifact.auditStatus
  });

  const verifyReport = runVerifier({ cwd: worktree.path, commands: dsl.verify.commands, run: input.verifyRun });
  const verifyRecord = input.storage.saveArtifact({ taskId: task.id, kind: "verify_report", payload: verifyReport });
  appendEvent(input.storage, task.id, "verification_completed", "verifying", {
    status: verifyReport.status,
    artifactId: verifyRecord.record.id
  });
  task = stage(input.storage, task, verifyReport.status === "passed" ? "verified" : "failed", { status: verifyReport.status });

  let prArtifact: PrArtifact | undefined;
  if (verifyReport.status === "passed" && input.createPr) {
    task = stage(input.storage, task, "pr_ready", {});
    prArtifact = await input.createPr({ task, worktree, verifyReport, changeArtifact });
    const prRecord = input.storage.saveArtifact({ taskId: task.id, kind: "pr_artifact", payload: prArtifact });
    appendEvent(input.storage, task.id, "pr_created", "pr_created", { url: prArtifact.url, artifactId: prRecord.record.id });
    task = stage(input.storage, task, "pr_created", { url: prArtifact.url });
  }

  return { task, worktree, changeArtifact, verifyReport, prArtifact };
}

export function createOpenCodeDemoExecutor(input: CreateOpenCodeDemoExecutorInput): RunP0ArticleDemoInput["executeChange"] {
  const agent = input.agent ?? "build";
  const waitMs = input.waitMs ?? 30_000;
  const sleep = input.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  return async ({ task, worktreePath, dsl, executionContract }) => {
    const session = await input.client.createSession({
      title: `Vela execution ${task.id}`,
      agent,
      permission: buildStagePermissionRules("execution")
    });

    await input.client.promptAsync(session.id, {
      agent,
      parts: [
        {
          type: "text",
          text: [
            "You are executing a Vela PM-to-PR task in the provided git worktree.",
            "Apply only the requested change. Do not create commits or PRs.",
            `Worktree: ${worktreePath}`,
            `DSL: ${JSON.stringify(dsl)}`,
            `Execution contract: ${JSON.stringify(executionContract)}`,
            executionContract.instructions
          ].join("\n\n")
        }
      ]
    });

    await sleep(waitMs);
    const diff = await input.client.getDiff(session.id);
    const diffShape = Array.isArray(diff) ? "array" : typeof diff;

    return {
      logs: [`opencode session: ${session.id}`, `opencode diff shape: ${diffShape}`]
    };
  };
}

function stage(storage: SqliteStorage, task: Task, stageName: Task["stage"], payload: Record<string, unknown>): Task {
  const updated = storage.updateTaskStage(task.id, stageName, new Date().toISOString());
  appendEvent(storage, task.id, "stage_transitioned", stageName, payload);
  return updated;
}

function appendEvent(
  storage: SqliteStorage,
  taskId: string,
  type: TaskEvent["type"],
  eventStage: TaskEvent["stage"],
  payload: Record<string, unknown>
): void {
  storage.appendEvent({
    id: randomUUID(),
    taskId,
    type,
    stage: eventStage,
    createdAt: new Date().toISOString(),
    payload
  });
}

function hashContextFiles(worktreePath: string): Record<string, string> {
  return Object.fromEntries(
    articleContextPaths
      .map((relativePath) => {
        const absolutePath = `${worktreePath}/${relativePath}`;
        return existsSync(absolutePath) ? [relativePath, hashText(readFileSync(absolutePath, "utf8"))] : undefined;
      })
      .filter((entry): entry is [string, string] => !!entry)
  );
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJson(item));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entryValue]) => [key, sortJson(entryValue)])
    );
  }
  return value;
}
