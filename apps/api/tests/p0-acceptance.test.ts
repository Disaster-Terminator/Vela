import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatP0ApiAcceptanceSummary, runP0ApiAcceptance } from "../src/acceptance.js";

describe("P0 API acceptance command core", () => {
  it("drives the product API chain and returns a concise artifact summary", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    const summary = await runP0ApiAcceptance({
      env: {
        VELA_SANDBOX_REPO_PATH: baseRepo,
        VELA_WORKTREE_ROOT: join(root, "worktrees"),
        VELA_ACCEPTANCE_FAKE_EXECUTION: "1",
        VELA_ACCEPTANCE_FAKE_PR: "1"
      }
    });

    expect(summary.ok).toBe(true);
    expect(summary.taskId.length).toBeGreaterThan(0);
    expect(summary.stage).toBe("pr_created");
    expect(summary.artifacts).toEqual([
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
    expect(summary.diff.files).toEqual(["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"]);
    expect(summary.verify.status).toBe("passed");
    expect(summary.pr).toEqual({
      status: "created",
      url: expect.stringContaining("/pull/")
    });
    expect(summary.logs.lineCount).toBeGreaterThan(0);
    expect(JSON.stringify(summary)).not.toContain("GITHUB_TOKEN");
    expect(JSON.stringify(summary)).not.toContain("ses_primary_secret");

    expect(formatP0ApiAcceptanceSummary(summary)).toContain(`taskId: ${summary.taskId}`);
    expect(formatP0ApiAcceptanceSummary(summary)).toContain("verify: passed");
    expect(formatP0ApiAcceptanceSummary(summary)).toContain("pr: created");
  });

  it("fails clearly when no execution adapter produces verification artifacts", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-missing-opencode-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    await expect(
      runP0ApiAcceptance({
        env: {
          VELA_SANDBOX_REPO_PATH: baseRepo,
          VELA_WORKTREE_ROOT: join(root, "worktrees")
        }
      })
    ).rejects.toThrow(/OpenCode execution adapter is not configured/);
  });

  it("fails clearly when verification fails", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-verify-failed-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    await expect(
      runP0ApiAcceptance({
        env: {
          VELA_SANDBOX_REPO_PATH: baseRepo,
          VELA_WORKTREE_ROOT: join(root, "worktrees"),
          VELA_ACCEPTANCE_FAKE_EXECUTION: "1",
          VELA_ACCEPTANCE_FAKE_VERIFY_STATUS: "failed"
        }
      })
    ).rejects.toThrow(/Verifier failed/);
  });

  it("fails clearly when execution does not produce PR-ready audited changes", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-audit-failed-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    await expect(
      runP0ApiAcceptance({
        env: {
          VELA_SANDBOX_REPO_PATH: baseRepo,
          VELA_WORKTREE_ROOT: join(root, "worktrees"),
          VELA_ACCEPTANCE_FAKE_EXECUTION: "1",
          VELA_ACCEPTANCE_FAKE_AUDIT_STATUS: "failed",
          VELA_ACCEPTANCE_FAKE_PR: "1"
        }
      })
    ).rejects.toThrow(/Execution did not reach pr_ready.*auditStatus=failed/s);
  });

  it("fails clearly when the produced diff misses required reading time behavior", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-reading-time-missing-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    await expect(
      runP0ApiAcceptance({
        env: {
          VELA_SANDBOX_REPO_PATH: baseRepo,
          VELA_WORKTREE_ROOT: join(root, "worktrees"),
          VELA_ACCEPTANCE_FAKE_EXECUTION: "1",
          VELA_ACCEPTANCE_FAKE_PR: "1",
          VELA_ACCEPTANCE_FAKE_OMIT_READING_TIME: "1"
        }
      })
    ).rejects.toThrow(/Diff does not show estimated reading time/);
  });

  it("runs an optional prepare command in the created acceptance worktree", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-prepare-"));
    const baseRepo = join(root, "conduit");
    const worktreeRoot = join(root, "worktrees");
    createConduitLikeRepo(baseRepo);

    const summary = await runP0ApiAcceptance({
      env: {
        VELA_SANDBOX_REPO_PATH: baseRepo,
        VELA_WORKTREE_ROOT: worktreeRoot,
        VELA_ACCEPTANCE_PREPARE_COMMAND: "node -e \"require('fs').writeFileSync('prepared.txt','ok')\"",
        VELA_ACCEPTANCE_FAKE_EXECUTION: "1",
        VELA_ACCEPTANCE_FAKE_PR: "1"
      }
    });

    const [worktreeName] = readdirSync(worktreeRoot);
    expect(worktreeName).toBeDefined();
    expect(summary.ok).toBe(true);
    expect(existsSync(join(worktreeRoot, worktreeName!, "prepared.txt"))).toBe(true);
  });

  it("fails clearly when PR creation is not configured", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-pr-failed-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    await expect(
      runP0ApiAcceptance({
        env: {
          VELA_SANDBOX_REPO_PATH: baseRepo,
          VELA_WORKTREE_ROOT: join(root, "worktrees"),
          VELA_ACCEPTANCE_FAKE_EXECUTION: "1"
        }
      })
    ).rejects.toThrow(/POST .*\/pr failed 501/);
  });

  it("fails clearly when required sandbox environment is missing", async () => {
    await expect(runP0ApiAcceptance({ env: {} })).rejects.toThrow(/VELA_SANDBOX_REPO_PATH is required/);
  });

  it("rejects fake execution and PR flags in strict P0 mode", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-acceptance-strict-fake-"));
    const baseRepo = join(root, "conduit");
    createConduitLikeRepo(baseRepo);

    await expect(
      runP0ApiAcceptance({
        disallowFakeRuntime: true,
        env: {
          VELA_SANDBOX_REPO_PATH: baseRepo,
          VELA_WORKTREE_ROOT: join(root, "worktrees"),
          VELA_ACCEPTANCE_FAKE_EXECUTION: "1",
          VELA_ACCEPTANCE_FAKE_PR: "1"
        }
      })
    ).rejects.toThrow(/P0 acceptance requires real execution and real PR handoff/);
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
