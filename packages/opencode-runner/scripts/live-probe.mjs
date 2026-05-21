import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  buildStagePermissionRules,
  createOpenCodeHttpClient,
  createTaskScopedOpenCodeServer
} from "../dist/index.js";

const tempRoot = mkdtempSync(join(tmpdir(), "vela-opencode-probe-"));
const repo = join(tempRoot, "repo");
mkdirSync(repo);

try {
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "vela@example.test");
  git(repo, "config", "user.name", "Vela Probe");
  writeFileSync(join(repo, "README.md"), "hello\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-m", "initial");

  const hostname = process.env.VELA_OPENCODE_HOST ?? "127.0.0.1";
  const port = Number(process.env.VELA_OPENCODE_PORT ?? process.env.VELA_OPENCODE_PORT_START ?? "4096");
  const opencodeBin = process.env.VELA_OPENCODE_BIN ?? "opencode";
  const server = createTaskScopedOpenCodeServer({ opencodeBin, hostname, port, worktreePath: repo });
  const client = createOpenCodeHttpClient({ baseUrl: server.url, worktreePath: repo });

  try {
    await waitForHealth(server.url);
    const parent = await client.createSession({ title: "Vela live probe root" });
    const probeStage = process.env.VELA_OPENCODE_PROBE_STAGE ?? "context";
    const child = await client.createSession({
      title: "Vela live probe child",
      parentID: parent.id,
      agent: process.env.VELA_OPENCODE_PROBE_AGENT,
      permission: buildStagePermissionRules(probeStage)
    });

    if (process.env.VELA_OPENCODE_PROBE_PROMPT) {
      await client.promptAsync(child.id, {
        agent: process.env.VELA_OPENCODE_PROBE_AGENT ?? "build",
        parts: [{ type: "text", text: process.env.VELA_OPENCODE_PROBE_PROMPT }]
      });
      await sleep(Number(process.env.VELA_OPENCODE_PROBE_WAIT_MS ?? "10000"));
    }

    const diff = await client.getDiff(child.id);
    await client.abort(child.id);
    await client.dispose();

    console.log(
      JSON.stringify(
        {
          ok: true,
          serverUrl: server.url,
          repo,
          parentSessionId: parent.id,
          childSessionId: child.id,
          diffShape: Array.isArray(diff) ? "array" : typeof diff,
          diffCount: Array.isArray(diff) ? diff.length : undefined,
          deniedProbeFileExists: existsSync(join(repo, "denied.txt")),
          promptSent: !!process.env.VELA_OPENCODE_PROBE_PROMPT
        },
        null,
        2
      )
    );
  } finally {
    await server.close();
  }
} finally {
  if (process.env.VELA_KEEP_OPENCODE_PROBE !== "1" && existsSync(tempRoot)) {
    rmSync(tempRoot, { recursive: true, force: true });
  }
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

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
