import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExecutionContract } from "@vela/core";
import { createRepoRunner } from "@vela/repo-runner";
import { createSqliteStorage } from "@vela/storage";
import { runP0ArticleDemo } from "../src/index.js";

describe("P0 Article demo runner", () => {
  it("records the full PM-to-PR artifact chain around a real git worktree diff", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-p0-demo-"));
    const baseRepo = join(root, "conduit");
    const worktreeRoot = join(root, "worktrees");
    createConduitLikeRepo(baseRepo);
    const storage = createSqliteStorage({ databasePath: ":memory:" });
    storage.migrate();
    const repoRunner = createRepoRunner({ baseRepoPath: baseRepo, worktreeRoot });

    const result = await runP0ArticleDemo({
      taskId: "task-demo",
      requirement: "文章详情页展示字数统计和预计阅读时间",
      storage,
      repoRunner,
      prepareWorktree: async ({ worktree }) => {
        writeFileSync(join(worktree.path, "prepared.txt"), "prepared");
      },
      executeChange: async ({ worktreePath }) => {
        expect(readFileSync(join(worktreePath, "prepared.txt"), "utf8")).toBe("prepared");
        const articlePath = join(worktreePath, "frontend/src/routes/Article/Article.jsx");
        const current = readFileSync(articlePath, "utf8");
        writeFileSync(
          articlePath,
          current.replace(
            "{body && <Markdown options={{ forceBlock: true }}>{body}</Markdown>}",
            "{body && <Markdown options={{ forceBlock: true }}>{body}</Markdown>}\n            <p className=\"article-reading-stats\">本文共 {body.length} 字，预计阅读 {Math.max(1, Math.ceil(body.length / 200))} 分钟</p>"
          )
        );

        return { logs: ["executor wrote Article.jsx"] };
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" }),
      createPr: async () => ({
        schemaVersion: "vela.pr.v1",
        provider: "github",
        owner: "Disaster-Terminator",
        repo: "conduit-realworld-example-app",
        branch: "vela/task-demo",
        commitSha: "commit-sha",
        url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/123",
        status: "created"
      })
    });

    expect(result.task.stage).toBe("pr_created");
    expect(result.prArtifact?.url).toContain("/pull/123");
    expect(storage.listArtifactRecords("task-demo").map((artifact) => artifact.kind)).toEqual([
      "change_artifact",
      "context_manifest",
      "delivery_plan",
      "dsl",
      "opencode_execution",
      "pr_artifact",
      "requirement",
      "skill_match",
      "verify_report"
    ]);
    expect(result.changeArtifact.filesChanged).toEqual([
      { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }
    ]);
    expect(storage.listEvents("task-demo").map((event) => event.type)).toContain("pr_created");
    const executionRecord = storage.listArtifactRecords("task-demo", "opencode_execution").at(-1);
    expect(executionRecord).toBeDefined();
    const executionContract = storage.getArtifact<ExecutionContract>(executionRecord?.id ?? "")?.payload;
    expect(executionContract).toMatchObject({
      schemaVersion: "vela.execution.v1",
      taskId: "task-demo",
      runtime: {
        kind: "opencode",
        bindingId: "demo-runtime-task-demo",
        worktreeId: "demo-worktree-task-demo",
        primarySessionRef: { provider: "opencode", rawId: "pending-task-demo" },
        executionRunId: "demo-execution-task-demo"
      },
      runtimePolicy: {
        permissionMode: "accept_edits_with_escalation",
        subagentPolicy: "disabled",
        eventScope: "primary_session"
      },
      sourceArtifactVersions: {
        requirement: { version: 1 },
        dsl: { version: 1 },
        contextManifest: { version: 1 },
        plan: { version: 1 }
      },
      skillContract: { id: "frontend-display-derived-field" }
    });
    expect(executionContract?.skillContract.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(executionContract?.sourceArtifactVersions.requirement.id).toBeTruthy();
    expect(executionContract?.sourceArtifactVersions.dsl.id).toBeTruthy();
    expect(executionContract?.sourceArtifactVersions.contextManifest.id).toBeTruthy();
    expect(executionContract?.sourceArtifactVersions.plan.id).toBeTruthy();
    storage.close();
  });
});

function createConduitLikeRepo(baseRepo: string): void {
  const articleDir = join(baseRepo, "frontend/src/routes/Article");
  mkdirSync(articleDir, { recursive: true });
  writeFileSync(
    join(articleDir, "Article.jsx"),
    `function Article({ body }) {
  return (
    <div>
      {body && <Markdown options={{ forceBlock: true }}>{body}</Markdown>}
    </div>
  );
}

export default Article;
`
  );
  writeFileSync(join(baseRepo, "package.json"), JSON.stringify({ scripts: { test: "vitest" }, workspaces: ["frontend"] }));
  mkdirSync(join(baseRepo, "frontend"), { recursive: true });
  writeFileSync(join(baseRepo, "frontend/package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
  git(baseRepo, "init");
  git(baseRepo, "config", "user.email", "vela@example.test");
  git(baseRepo, "config", "user.name", "Vela Test");
  git(baseRepo, "add", ".");
  git(baseRepo, "commit", "-m", "Initial Conduit fixture");
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
