import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  buildStagePermissionRules,
  createOpenCodeHttpClient,
  createTaskScopedOpenCodeServer,
  subscribeOpenCodeEvents,
  translateOpenCodeEvent
} from "../dist/index.js";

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
  const promptAsyncProbe = await probePromptAsync(clientA, server.url, worktreeA);
  const questionProbe = await maybeProbeQuestion(clientA, server.url, worktreeA);
  const permissionProbe = await maybeProbePermission(clientA, server.url, worktreeA);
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
        promptAsyncProbe,
        questionProbe,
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

async function maybeProbePermission(client, baseUrl, directory) {
  if (process.env.VELA_OPENCODE_PROBE_PASSIVE_PERMISSION === "1") {
    return maybeReplyFirstPendingPermission(baseUrl, directory);
  }

  const session = await client.createSession({
    title: "Vela live probe permission",
    agent: process.env.VELA_OPENCODE_AGENT?.trim() || "build",
    permission: [
      { permission: "read", pattern: "*", action: "allow" },
      { permission: "glob", pattern: "*", action: "allow" },
      { permission: "grep", pattern: "*", action: "allow" },
      { permission: "list", pattern: "*", action: "allow" },
      { permission: "bash", pattern: "echo VELA_PERMISSION_PROBE*", action: "ask" },
      { permission: "edit", pattern: "*", action: "deny" },
      { permission: "write", pattern: "*", action: "deny" },
      { permission: "external_directory", pattern: "*", action: "deny" },
      { permission: "task", pattern: "*", action: "deny" },
      { permission: "todowrite", pattern: "*", action: "deny" }
    ]
  });
  const events = await collectEventsDuring(baseUrl, directory, async () => {
    await client.promptAsync(session.id, {
      agent: process.env.VELA_OPENCODE_AGENT?.trim() || "build",
      parts: [
        {
          type: "text",
          text: [
            "This is a Vela permission capability probe.",
            "Use the shell tool to run exactly: echo VELA_PERMISSION_PROBE",
            "Do not edit files and do not run any other command."
          ].join("\n")
        }
      ],
      system: "Request permission when required; this probe will answer through the OpenCode permission API."
    });
    await waitForPermissionOrIdle(client, session.id, baseUrl, directory, {
      timeoutMs: Number(process.env.VELA_OPENCODE_PROBE_PERMISSION_TIMEOUT_MS ?? "90000"),
      pollMs: Number(process.env.VELA_OPENCODE_PROBE_POLL_MS ?? "1000")
    });
  });

  const reply = await maybeReplyFirstPendingPermission(baseUrl, directory);
  return {
    ...reply,
    sessionId: session.id,
    eventTypes: events.eventTypes,
    translatedTypes: events.translatedTypes
  };
}

async function maybeReplyFirstPendingPermission(baseUrl, directory) {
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

async function probePromptAsync(client, baseUrl, directory) {
  const session = await client.createSession({
    title: "Vela live probe prompt_async",
    agent: process.env.VELA_OPENCODE_AGENT?.trim() || "build",
    permission: buildStagePermissionRules("execution")
  });
  const events = await collectEventsDuring(baseUrl, directory, async () => {
    await client.promptAsync(session.id, {
      agent: process.env.VELA_OPENCODE_AGENT?.trim() || "build",
      parts: [
        {
          type: "text",
          text: [
            "This is a Vela live capability probe.",
            "Run exactly one harmless repository inspection if a shell tool is available: git status --short.",
            "Do not modify files. Do not commit. Reply briefly when finished."
          ].join("\n")
        }
      ],
      system: "You are running inside a disposable Vela probe worktree."
    });
    await waitForSessionIdle(client, session.id, {
      timeoutMs: Number(process.env.VELA_OPENCODE_PROBE_PROMPT_TIMEOUT_MS ?? "90000"),
      pollMs: Number(process.env.VELA_OPENCODE_PROBE_POLL_MS ?? "1000")
    });
  });
  const diff = await client.getDiff(session.id);
  return {
    sessionId: session.id,
    accepted: true,
    idleObserved: true,
    eventTypes: events.eventTypes,
    translatedTypes: events.translatedTypes,
    toolEvents: events.translatedTypes.filter((type) => type.startsWith("runtime.tool.")).length,
    rawEventCount: events.rawEventCount,
    diffShape: diffShape(diff)
  };
}

async function maybeProbeQuestion(client, baseUrl, directory) {
  if (process.env.VELA_OPENCODE_PROBE_SKIP_QUESTION === "1") {
    return { mode: "skipped", reason: "disabled by VELA_OPENCODE_PROBE_SKIP_QUESTION" };
  }

  const session = await client.createSession({
    title: "Vela live probe question",
    agent: process.env.VELA_OPENCODE_AGENT?.trim() || "build",
    permission: buildStagePermissionRules("execution")
  });
  const events = await collectEventsDuring(baseUrl, directory, async () => {
    await client.promptAsync(session.id, {
      agent: process.env.VELA_OPENCODE_AGENT?.trim() || "build",
      parts: [
        {
          type: "text",
          text: [
            "This is a Vela question capability probe.",
            "If you have a Question or ask-user tool, ask one multiple-choice question with option A: Article and option B: Profile.",
            "If no such tool is available, reply that question tooling is unavailable. Do not edit files."
          ].join("\n")
        }
      ],
      system: "Prefer the native OpenCode Question tool when available."
    });
    await waitForQuestionOrIdle(client, session.id, baseUrl, directory, {
      timeoutMs: Number(process.env.VELA_OPENCODE_PROBE_QUESTION_TIMEOUT_MS ?? "90000"),
      pollMs: Number(process.env.VELA_OPENCODE_PROBE_POLL_MS ?? "1000")
    });
  });
  const questions = await listQuestions(baseUrl, directory);
  if (questions.length === 0) {
    if (process.env.VELA_OPENCODE_PROBE_REQUIRE_QUESTION === "1") {
      throw new Error("No pending OpenCode question found for strict question probe");
    }
    return {
      mode: "skipped",
      reason: "no pending question request",
      sessionId: session.id,
      eventTypes: events.eventTypes,
      translatedTypes: events.translatedTypes
    };
  }

  const request = questions[0];
  const answers = request.questions?.map((question) => [question.options?.[0]?.label ?? "Article"]) ?? [["Article"]];
  const response = await fetch(new URL(`/question/${encodeURIComponent(request.id)}/reply?directory=${encodeURIComponent(directory)}`, `${baseUrl}/`), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ answers })
  });
  if (!response.ok) {
    throw new Error(`OpenCode question reply failed ${response.status}: ${await response.text()}`);
  }
  return {
    mode: "replied",
    sessionId: session.id,
    questionId: request.id,
    questionCount: request.questions?.length ?? 0,
    eventTypes: events.eventTypes,
    translatedTypes: events.translatedTypes
  };
}

async function collectEventsDuring(baseUrl, directory, action) {
  const controller = new AbortController();
  const rawEvents = [];
  const translatedEvents = [];
  const reader = (async () => {
    try {
      for await (const event of subscribeOpenCodeEvents({
        baseUrl,
        worktreePath: directory,
        signal: controller.signal
      })) {
        rawEvents.push(event);
        try {
          translatedEvents.push(translateOpenCodeEvent(event));
        } catch {
          // Keep the raw event shape in the probe even when translation is not ready.
        }
      }
    } catch (error) {
      if (!isAbortError(error)) {
        throw error;
      }
    }
  })();

  try {
    await sleep(Number(process.env.VELA_OPENCODE_PROBE_EVENT_WARMUP_MS ?? "250"));
    await action();
    await sleep(Number(process.env.VELA_OPENCODE_PROBE_EVENT_DRAIN_MS ?? "1000"));
  } finally {
    controller.abort();
    await reader;
  }

  return {
    rawEventCount: rawEvents.length,
    eventTypes: uniqueSorted(rawEvents.map((event) => event.payload.type).filter(Boolean)),
    translatedTypes: uniqueSorted(
      translatedEvents.map((event) => (event.type === "runtime_event" ? event.eventType : event.type))
    )
  };
}

async function waitForQuestionOrIdle(client, sessionId, baseUrl, directory, options) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < options.timeoutMs) {
    const questions = await listQuestions(baseUrl, directory);
    if (questions.length > 0) {
      return { type: "question" };
    }
    const status = await client.getSessionStatus();
    if (!status[sessionId] || status[sessionId]?.type === "idle") {
      return { type: "idle" };
    }
    await sleep(options.pollMs);
  }
  throw new Error(`OpenCode question probe session ${sessionId} did not produce a question or become idle before timeout`);
}

async function waitForPermissionOrIdle(client, sessionId, baseUrl, directory, options) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < options.timeoutMs) {
    const permissions = await listPermissions(baseUrl, directory);
    if (permissions.length > 0) {
      return { type: "permission" };
    }
    const status = await client.getSessionStatus();
    if (!status[sessionId] || status[sessionId]?.type === "idle") {
      return { type: "idle" };
    }
    await sleep(options.pollMs);
  }
  throw new Error(`OpenCode permission probe session ${sessionId} did not request permission or become idle before timeout`);
}

async function waitForSessionIdle(client, sessionId, options) {
  const startedAt = Date.now();
  let observed = false;
  while (Date.now() - startedAt < options.timeoutMs) {
    const status = await client.getSessionStatus();
    const sessionStatus = status[sessionId];
    if (sessionStatus) {
      observed = true;
    }
    if (observed && (!sessionStatus || sessionStatus.type === "idle")) {
      return;
    }
    await sleep(options.pollMs);
  }
  throw new Error(`OpenCode session ${sessionId} did not become idle before timeout`);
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

async function listQuestions(baseUrl, directory) {
  const response = await fetch(new URL(`/question?directory=${encodeURIComponent(directory)}`, `${baseUrl}/`));
  if (!response.ok) {
    throw new Error(`OpenCode question list failed ${response.status}: ${await response.text()}`);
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

function uniqueSorted(values) {
  return [...new Set(values)].sort();
}

function isAbortError(error) {
  return error instanceof Error && (error.name === "AbortError" || /abort/i.test(error.message));
}
