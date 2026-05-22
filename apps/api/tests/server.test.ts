import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apiOptionsFromEnv, databasePathFromEnv, runtimeBinderFromEnv, startApiServer } from "../src/server.js";

describe("API server environment", () => {
  it("builds product API options without requiring an OpenCode worktree configuration", () => {
    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_CLARIFICATION_GATE: "0"
    });

    expect(options.databasePath).toBe(":memory:");
    expect(options.clarificationGate).toBe(false);
    expect(options.bindRuntime).toBeUndefined();
  });

  it("accepts either VELA_DATABASE_PATH or file-style VELA_DATABASE_URL", () => {
    expect(databasePathFromEnv({ VELA_DATABASE_PATH: ".vela/direct.db", VELA_DATABASE_URL: "file:./ignored.db" })).toBe(
      ".vela/direct.db"
    );
    expect(databasePathFromEnv({ VELA_DATABASE_URL: "file:./.vela/from-url.db" })).toBe("./.vela/from-url.db");
  });

  it("creates a ready runtime binding from repo/worktree/OpenCode env without exposing fake acceptance adapters", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-server-"));
    const repo = join(root, "repo");
    const worktrees = join(root, "worktrees");
    mkdirSync(repo);
    git(repo, "init");
    git(repo, "config", "user.email", "vela@example.test");
    git(repo, "config", "user.name", "Vela Test");
    writeFileSync(join(repo, "README.md"), "# fixture\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-m", "fixture");

    const bindRuntime = runtimeBinderFromEnv({
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_WORKTREE_ROOT: worktrees,
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097"
    });

    const binding = bindRuntime?.({
      task: {
        id: "task-1",
        title: "Task 1",
        stage: "created",
        createdAt: "2026-05-22T00:00:00.000Z",
        updatedAt: "2026-05-22T00:00:00.000Z"
      },
      requirement: "change article page",
      now: "2026-05-22T00:00:01.000Z"
    });

    expect(binding?.runtime.status).toBe("ready");
    expect(binding?.runtime.primarySessionRef.rawId).toBe("pending-task-1");
    expect(binding?.runtime.primarySessionRef.serverUrl).toBe("http://127.0.0.1:4097");
    expect(binding?.worktree.branch).toBe("vela/task-1");
    expect(binding?.worktree.path).toContain(worktrees);
  });

  it("starts a real HTTP server for browser clients", async () => {
    const { app } = await startApiServer({
      env: {
        VELA_DATABASE_PATH: ":memory:",
        VELA_API_HOST: "127.0.0.1",
        VELA_API_PORT: "0",
        VELA_CLARIFICATION_GATE: "0"
      }
    });

    try {
      const address = app.server.address();
      if (!address || typeof address === "string") {
        throw new Error("Fastify did not expose a TCP address");
      }

      const response = await fetch(`http://127.0.0.1:${address.port}/api/tasks`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requirement: "文章详情页新增字数统计" })
      });

      expect(response.status).toBe(201);
      expect((await response.json()).task.stage).toBe("skill_matched");
    } finally {
      await app.close();
    }
  });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
