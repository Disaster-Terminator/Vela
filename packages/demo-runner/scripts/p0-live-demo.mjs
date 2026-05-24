import { execFileSync } from "node:child_process";
import { createOpenCodeHttpClient, createTaskScopedOpenCodeServer } from "@vela/opencode-runner";
import { commitAndPushBranch, createPullRequestArtifact } from "@vela/pr";
import { createRepoRunner } from "@vela/repo-runner";
import { createSqliteStorage } from "@vela/storage";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createOpenCodeDemoExecutor, runP0ArticleDemo } from "../dist/index.js";

const baseRepoPath = process.env.VELA_SANDBOX_REPO_PATH;
const invocationRoot = resolve(process.env.INIT_CWD ?? process.cwd());
const worktreeRoot = resolve(invocationRoot, process.env.VELA_WORKTREE_ROOT ?? ".vela/worktrees");
const databaseUrl = process.env.VELA_DATABASE_URL ?? "file:.vela/vela.db";

if (!baseRepoPath) {
  console.error("Missing required env: VELA_SANDBOX_REPO_PATH");
  process.exit(2);
}

const databasePath = databaseUrl.startsWith("file:")
  ? resolve(invocationRoot, databaseUrl.slice("file:".length))
  : resolve(invocationRoot, databaseUrl);
mkdirSync(dirname(resolve(databasePath)), { recursive: true });

const storage = createSqliteStorage({ databasePath });
storage.migrate();

const repoRunner = createRepoRunner({
  baseRepoPath,
  worktreeRoot
});

const taskId = process.env.VELA_DEMO_TASK_ID ?? `article-word-count-${Date.now()}`;
const requirement = process.env.VELA_DEMO_REQUIREMENT ?? "文章详情页展示字数统计和预计阅读时间";
const hostname = process.env.VELA_OPENCODE_HOST ?? "127.0.0.1";
const port = Number(process.env.VELA_OPENCODE_PORT ?? process.env.VELA_OPENCODE_PORT_START ?? "4096");
const opencodeBin = process.env.VELA_OPENCODE_BIN ?? "opencode";
const waitMs = Number(process.env.VELA_OPENCODE_DEMO_WAIT_MS ?? "120000");
const expectedWorktree = resolve(worktreeRoot, taskId);
mkdirSync(worktreeRoot, { recursive: true });

let server;
try {
  server = createTaskScopedOpenCodeServer({
    opencodeBin,
    hostname,
    port,
    worktreePath: existsSync(expectedWorktree) ? expectedWorktree : baseRepoPath
  });
  await waitForHealth(server.url);
  const client = createOpenCodeHttpClient({ baseUrl: server.url, worktreePath: expectedWorktree });
  const result = await runP0ArticleDemo({
    taskId,
    requirement,
    storage,
    repoRunner,
    prepareWorktree: process.env.VELA_DEMO_SKIP_INSTALL === "1" ? undefined : installDependencies,
    executeChange: createOpenCodeDemoExecutor({ client, waitMs }),
    createPr: maybeCreateGithubPr()
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        taskId,
        stage: result.task.stage,
        worktreePath: result.worktree.path,
        filesChanged: result.changeArtifact.filesChanged,
        auditStatus: result.changeArtifact.auditStatus,
        verifyStatus: result.verifyReport.status,
        prUrl: result.prArtifact?.url,
        prSkipped: !result.prArtifact
      },
      null,
      2
    )
  );
} finally {
  storage.close();
  await server?.close();
}

async function waitForHealth(baseUrl) {
  const url = new URL("/global/health", `${baseUrl}/`);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        return;
      }
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`OpenCode server did not become healthy: ${baseUrl}`);
}

async function installDependencies({ worktree }) {
  execFileSync("npm", ["install"], {
    cwd: worktree.path,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function maybeCreateGithubPr() {
  const token = process.env.VELA_GITHUB_TOKEN;
  const owner = process.env.VELA_GITHUB_OWNER;
  const repo = process.env.VELA_GITHUB_REPO;
  const baseBranch = process.env.VELA_GITHUB_BASE_BRANCH ?? "main";

  if (!token || !owner || !repo) {
    return undefined;
  }

  return async ({ task, worktree }) => {
    const commit = commitAndPushBranch({
      cwd: worktree.path,
      branch: worktree.branch,
      message: `Vela: ${task.title}`
    });

    return createPullRequestArtifact({
      octokit: {
        async request(route, options) {
          const response = await fetch(`https://api.github.com/repos/${options.owner}/${options.repo}/pulls`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              accept: "application/vnd.github+json",
              "content-type": "application/json"
            },
            body: JSON.stringify({
              title: options.title,
              head: options.head,
              base: options.base,
              body: options.body
            })
          });

          if (!response.ok) {
            const error = new Error(`GitHub PR request failed: ${response.status}`);
            error.status = response.status;
            throw error;
          }

          return { data: await response.json() };
        }
      },
      owner,
      repo,
      headBranch: commit.branch,
      baseBranch,
      title: task.title,
      body: "Created by Vela P0 demo runner.",
      commitSha: commit.commitSha
    });
  };
}
