#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const args = parseArgs(process.argv.slice(2));
const start = args.start === true;
const timeoutMs = Number(args["timeout-ms"] ?? process.env.VELA_DEV_RUNTIME_SMOKE_TIMEOUT_MS ?? (start ? "45000" : "10000"));
const apiPort = String(args["api-port"] ?? process.env.VELA_API_PORT ?? "8787");
const webPort = String(args["web-port"] ?? process.env.VELA_WEB_PORT ?? "5173");
const shellPort = String(args["shell-port"] ?? process.env.VELA_OPENCODE_APP_PORT ?? "5174");
const opencodeUrl = String(args.opencode ?? process.env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096");

let child;
const logPath = resolve(projectRoot, ".vela/runtime/dev-runtime-smoke.log");
mkdirSync(dirname(logPath), { recursive: true });

try {
  if (start) {
    appendFileSync(logPath, `\n[${new Date().toISOString()}] starting dev-runtime smoke\n`);
    child = spawn(
      process.execPath,
      [
        "scripts/dev-runtime.mjs",
        "--web",
        "--port",
        apiPort,
        "--web-port",
        webPort,
        "--opencode-app-port",
        shellPort,
        "--opencode",
        opencodeUrl
      ],
      {
        cwd: projectRoot,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"]
      }
    );
    child.stdout.on("data", (chunk) => appendFileSync(logPath, chunk));
    child.stderr.on("data", (chunk) => appendFileSync(logPath, chunk));
  }

  await waitForRuntime(timeoutMs);
  console.log(
    [
      "Vela dev-runtime smoke passed:",
      `api=http://127.0.0.1:${apiPort}`,
      `web=http://127.0.0.1:${webPort}`,
      `shell=http://127.0.0.1:${shellPort}`,
      `opencode=${opencodeUrl}`
    ].join(" ")
  );
} finally {
  if (child) {
    child.kill("SIGTERM");
    await sleep(1000);
    spawnSync(process.execPath, ["scripts/dev-runtime.mjs", "--stop"], {
      cwd: projectRoot,
      env: process.env,
      stdio: "ignore"
    });
  }
}

async function waitForRuntime(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const checks = [
    {
      label: "Vela API runtime status",
      url: `http://127.0.0.1:${apiPort}/api/runtime/status`,
      validate: async (response) => {
        const body = await response.json();
        if (body.mode !== "full_runtime") throw new Error(`runtime mode is ${String(body.mode)}`);
        if (body.opencodeServerReachable === false) throw new Error("OpenCode server is not reachable from API");
        if (body.webReachable === false) throw new Error(`web is not reachable from API: ${body.webProbeError ?? "unknown"}`);
      }
    },
    {
      label: "Vela home health",
      url: `http://127.0.0.1:${webPort}/health`,
      validate: async (response) => {
        const body = await response.json();
        if (body.status !== "ok") throw new Error(`unexpected health payload ${JSON.stringify(body)}`);
      }
    },
    {
      label: "OpenCode shell HTML",
      url: `http://127.0.0.1:${shellPort}/`,
      validate: async (response) => {
        const body = await response.text();
        if (!body.includes("<!doctype html") && !body.includes("<html")) throw new Error("shell did not return HTML");
      }
    },
    {
      label: "OpenCode server health",
      url: `${opencodeUrl.replace(/\/+$/, "")}/global/health`,
      validate: async (response) => {
        const body = await response.json();
        if (body.healthy !== true) throw new Error(`OpenCode health is ${JSON.stringify(body)}`);
      }
    }
  ];

  for (const check of checks) {
    await waitForCheck(check, deadline);
  }
}

async function waitForCheck(check, deadline) {
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetchWithTimeout(check.url, 1500);
      if (!response.ok) throw new Error(`${check.url} returned ${response.status}`);
      await check.validate(response);
      return;
    } catch (error) {
      lastError = error;
      await sleep(500);
    }
  }
  throw new Error(`${check.label} did not become ready: ${formatError(lastError)}`);
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      parsed[key] = true;
      continue;
    }
    parsed[key] = next;
    index += 1;
  }
  return parsed;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}
