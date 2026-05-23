import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { buildStagePermissionRules, createOpenCodeHttpClient, createTaskScopedOpenCodeServer } from "../dist/index.js";

const tempRoot = mkdtempSync(join(tmpdir(), "vela-opencode-probe-"));
const repo = join(tempRoot, "repo");
const worktreeA = join(tempRoot, "worktree-a");
const worktreeB = join(tempRoot, "worktree-b");
let server;

try {
  prepareThrowawayRepo();
  server = await resolveServer();
  await waitForHealth(server.url);

  const clientA = createOpenCodeHttpClient({ baseUrl: server.url, worktreePath: worktreeA });
  const clientB = createOpenCodeHttpClient({ baseUrl: server.url, worktreePath: worktreeB });
  const parentA = await clientA.createSession({
    title: "Vela live probe A",
    permission: buildStagePermissionRules("context")
  });
  const parentB = await clientB.createSession({
    title: "Vela live probe B",
    permission: buildStagePermissionRules("context")
  });
  const headerSession = await createHeaderRoutedSession(server.url, worktreeB);
  writeFileSync(join(worktreeA, "README.md"), "hello from worktree A\n");
  writeFileSync(join(worktreeB, "README.md"), "hello from worktree B\n");

  const statusA = await clientA.getSessionStatus();
  const statusB = await clientB.getSessionStatus();
  const diffA = await clientA.getDiff(parentA.id);
  const diffB = await clientB.getDiff(parentB.id);
  const diffBinding = summarizeDiffBinding(diffA, diffB);
  const eventStream = await probeEventStream(server.url, worktreeA);
  const permissionProbe = await maybeProbePermission(server.url, worktreeA);
  const abortA = await clientA.abort(parentA.id);
  const abortB = await clientB.abort(parentB.id);
  const disposeA = await clientA.dispose();
  const disposeB = await clientB.dispose();
  const serverStillHealthy = await probeServerStillHealthy(server.url);

  console.log(
    JSON.stringify(
      {
        ok: true,
        server: { url: server.url, ownership: server.ownership },
        repo,
        worktrees: [worktreeA, worktreeB],
        sessions: {
          queryRoutedA: parentA.id,
          queryRoutedB: parentB.id,
          headerRoutedB: headerSession.id
        },
        directoryRouting: {
          queryParameter: true,
          xOpenCodeDirectoryHeader: true
        },
        sessionIsolation: parentA.id !== parentB.id && parentA.id !== headerSession.id,
        statusShape: {
          worktreeA: statusShape(statusA),
          worktreeB: statusShape(statusB)
        },
        diffShape: {
          worktreeA: diffShape(diffA),
          worktreeB: diffShape(diffB)
        },
        diffBinding,
        eventStream,
        permissionProbe,
        abort: { worktreeA: abortA, worktreeB: abortB },
        dispose: { worktreeA: disposeA, worktreeB: disposeB },
        serverStillHealthy,
        retinueCoexistence: server.ownership === "attached" ? "attached server was not stopped" : "managed fallback was stopped"
      },
      null,
      2
    )
  );
} finally {
  if (server?.ownership === "managed") {
    await server.close();
  }
  if (process.env.VELA_KEEP_OPENCODE_PROBE !== "1" && existsSync(tempRoot)) {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

function prepareThrowawayRepo() {
  mkdirSync(repo);
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "vela@example.test");
  git(repo, "config", "user.name", "Vela Probe");
  writeFileSync(join(repo, "README.md"), "hello\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-m", "initial");
  git(repo, "worktree", "add", "-b", "probe-a", worktreeA);
  git(repo, "worktree", "add", "-b", "probe-b", worktreeB);
}

async function resolveServer() {
  const configuredUrl = process.env.VELA_OPENCODE_SERVER_URL?.trim() || process.env.RETINUE_OPENCODE_BASE_URL?.trim();
  if (configuredUrl) {
    return {
      url: configuredUrl.replace(/\/+$/, ""),
      ownership: "attached"
    };
  }

  const hostname = process.env.VELA_OPENCODE_HOST ?? "127.0.0.1";
  const port = Number(process.env.VELA_OPENCODE_PORT ?? process.env.VELA_OPENCODE_PORT_START ?? "4096");
  const opencodeBin = process.env.VELA_OPENCODE_BIN ?? "opencode";
  const managed = createTaskScopedOpenCodeServer({ opencodeBin, hostname, port, worktreePath: repo });
  return {
    ...managed,
    ownership: "managed"
  };
}

async function createHeaderRoutedSession(baseUrl, directory) {
  const response = await fetch(new URL("/session", `${baseUrl}/`), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-opencode-directory": directory
    },
    body: JSON.stringify({
      title: "Vela live probe header-routed session",
      permission: buildStagePermissionRules("context")
    })
  });
  if (!response.ok) {
    throw new Error(`Header-routed OpenCode session create failed ${response.status}: ${await response.text()}`);
  }
  return response.json();
}

async function maybeProbePermission(baseUrl, directory) {
  const permissions = await listPermissions(baseUrl, directory);
  if (permissions.length === 0) {
    if (process.env.VELA_OPENCODE_PROBE_REQUIRE_PERMISSION === "1") {
      throw new Error("No pending OpenCode permissions found for strict permission probe");
    }
    return { mode: "skipped", reason: "no pending permission request" };
  }

  const request = permissions[0];
  const response = await fetch(new URL(`/permission/${encodeURIComponent(request.id)}/reply?directory=${encodeURIComponent(directory)}`, `${baseUrl}/`), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reply: process.env.VELA_OPENCODE_PROBE_PERMISSION_REPLY ?? "reject" })
  });
  if (!response.ok) {
    throw new Error(`OpenCode permission reply failed ${response.status}: ${await response.text()}`);
  }
  return { mode: "replied", permissionId: request.id, sessionId: request.sessionID };
}

async function probeEventStream(baseUrl, directory) {
  const response = await fetch(new URL(`/event?directory=${encodeURIComponent(directory)}`, `${baseUrl}/`), {
    headers: { accept: "text/event-stream" },
    signal: AbortSignal.timeout(1500)
  });
  if (!response.ok) {
    throw new Error(`OpenCode event stream failed ${response.status}: ${await response.text()}`);
  }
  await response.body?.cancel();
  return {
    connected: true,
    contentType: response.headers.get("content-type") ?? "unknown",
    directoryScoped: true
  };
}

async function probeServerStillHealthy(baseUrl) {
  await waitForHealth(baseUrl);
  return true;
}

async function listPermissions(baseUrl, directory) {
  const response = await fetch(new URL(`/permission?directory=${encodeURIComponent(directory)}`, `${baseUrl}/`));
  if (!response.ok) {
    throw new Error(`OpenCode permission list failed ${response.status}: ${await response.text()}`);
  }
  return response.json();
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
      // Server still starting.
    }
    await sleep(200);
  }
  throw new Error(`OpenCode server did not become healthy: ${baseUrl}`);
}

function statusShape(status) {
  return {
    type: status && typeof status === "object" && !Array.isArray(status) ? "map" : typeof status,
    keys: status && typeof status === "object" && !Array.isArray(status) ? Object.keys(status).length : undefined
  };
}

function diffShape(diff) {
  return {
    type: Array.isArray(diff) ? "array" : typeof diff,
    count: Array.isArray(diff) ? diff.length : undefined
  };
}

function summarizeDiffBinding(diffA, diffB) {
  const serializedA = JSON.stringify(diffA);
  const serializedB = JSON.stringify(diffB);
  const observed =
    serializedA.includes("worktree A") &&
    !serializedA.includes("worktree B") &&
    serializedB.includes("worktree B") &&
    !serializedB.includes("worktree A");
  if (observed) {
    return { mode: "observed", worktreeA: true, worktreeB: true };
  }
  return {
    mode: "not_observed",
    reason: "OpenCode returned no session-owned diff for direct probe writes"
  };
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
