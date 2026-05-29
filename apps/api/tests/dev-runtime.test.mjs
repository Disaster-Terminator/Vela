import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildOpenCodeAppDevProcess,
  buildOpenCodeAppDevEnv,
  buildRuntimeDevEnv,
  buildWebDevEnv,
  ensureOpenCodeServer,
  loadLocalDevEnv,
  openCodeServerCommandCandidates,
  parseDevRuntimeArgs,
  shouldExposeOpenCodeApp,
  shouldStartOpenCodeApp
} from "../../../scripts/dev-runtime.mjs";

describe("runtime dev launcher", () => {
  it("parses explicit runtime dev arguments", () => {
    expect(
      parseDevRuntimeArgs([
        "--repo",
        "../conduit",
        "--opencode",
        "http://127.0.0.1:4096",
        "--port",
        "8788",
        "--web",
        "--web-port",
        "5174",
        "--opencode-app",
        "../opencode",
        "--opencode-app-port",
        "5175",
        "--prepare",
        "npm install --ignore-scripts"
      ])
    ).toMatchObject({
      repo: "../conduit",
      opencode: "http://127.0.0.1:4096",
      port: "8788",
      web: true,
      webPort: "5174",
      opencodeApp: "../opencode",
      opencodeAppPort: "5175",
      prepare: "npm install --ignore-scripts"
    });
  });

  it("builds runtime-required API env without hardcoding a machine path", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        opencode: "http://127.0.0.1:4096",
        port: "8788"
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_PROJECT_ROOT: root,
      VELA_REQUIRE_RUNTIME: "1",
      VELA_DATABASE_PATH: join(root, ".vela/dev-8788.db"),
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_WORKTREE_ROOT: ".vela/worktrees",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
      VELA_API_PORT: "8788"
    });
  });

  it("exposes the OpenCode app as the task-detail shell when the Vela web entry is requested", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        web: true
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_EXPOSE_OPENCODE_SHELL: "1",
      VELA_OPENCODE_APP_URL: "http://127.0.0.1:5174"
    });
  });

  it("uses the configured OpenCode app port for task-detail shell redirects", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-port-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        web: true,
        opencodeAppPort: "5188"
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_EXPOSE_OPENCODE_SHELL: "1",
      VELA_OPENCODE_APP_URL: "http://127.0.0.1:5188"
    });
  });

  it("requires an explicit or environment-provided sandbox repo", () => {
    expect(() => buildRuntimeDevEnv({}, {}, tmpdir())).toThrow(/Missing sandbox repo/);
  });

  it("loads local ignored .env values for the low-friction runtime dev entry", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-env-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);
    writeFileSync(
      join(root, ".env"),
      [
        "VELA_SANDBOX_REPO_PATH=./conduit",
        "VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096",
        "VELA_API_PORT=8799",
        "VELA_SECRET_SHOULD_NOT_PRINT=hidden"
      ].join("\n")
    );

    const env = buildRuntimeDevEnv({}, loadLocalDevEnv(root, {}), root);

    expect(env).toMatchObject({
      VELA_REQUIRE_RUNTIME: "1",
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
      VELA_API_PORT: "8799"
    });
  });

  it("builds a web dev env that points the Vite proxy at the runtime API", () => {
    const webEnv = buildWebDevEnv({ port: "8788", webPort: "5174" }, { VELA_API_PROXY_TARGET: "http://127.0.0.1:9999" });

    expect(webEnv).toMatchObject({
      VELA_API_PROXY_TARGET: "http://127.0.0.1:8788",
      VELA_WEB_PORT: "5174"
    });
  });

  it("builds an OpenCode app dev env that points the app at the managed OpenCode server", () => {
    const appEnv = buildOpenCodeAppDevEnv(
      { opencode: "http://127.0.0.1:4097", opencodeAppPort: "5175" },
      { PATH: "/usr/bin", VELA_GITHUB_TOKEN: "gh-secret" }
    );

    expect(appEnv).toMatchObject({
      PATH: "/usr/bin",
      VITE_OPENCODE_SERVER_HOST: "127.0.0.1",
      VITE_OPENCODE_SERVER_PORT: "4097",
      VELA_OPENCODE_APP_URL: "http://127.0.0.1:5175"
    });
    expect(appEnv).not.toHaveProperty("VELA_GITHUB_TOKEN");
  });

  it("starts the vendored OpenCode shell app unless an external app checkout is requested", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-process-"));

    expect(buildOpenCodeAppDevProcess({ web: true, opencodeAppPort: "5188" }, {}, root)).toMatchObject({
      kind: "vendored",
      command: "pnpm",
      args: ["--filter", "@vela/opencode-shell", "exec", "vite", "--force", "--host", "127.0.0.1", "--port", "5188"],
      cwd: root,
      port: "5188"
    });

    expect(buildOpenCodeAppDevProcess({ opencodeApp: "../opencode", opencodeAppPort: "5199" }, {}, root)).toMatchObject({
      kind: "external",
      command: "bun",
      cwd: join(root, "../opencode"),
      port: "5199"
    });
  });

  it("does not start a vendored shell when an external OpenCode app URL is already managed", () => {
    expect(shouldExposeOpenCodeApp({}, { VELA_OPENCODE_APP_URL: "http://127.0.0.1:5174" })).toBe(true);
    expect(shouldStartOpenCodeApp({}, { VELA_OPENCODE_APP_URL: "http://127.0.0.1:5174" })).toBe(false);
  });

  it("does not pass local secrets into the Vite dev process env", () => {
    const webEnv = buildWebDevEnv(
      { port: "8788" },
      {
        PATH: "/usr/bin",
        ARK_API_KEY: "ark-secret",
        VELA_GITHUB_TOKEN: "gh-secret",
        VELA_DSL_MODEL_FALLBACK_API_KEY: "fallback-secret",
        VELA_WEB_PORT: "5173"
      }
    );

    expect(webEnv).toMatchObject({
      PATH: "/usr/bin",
      VELA_API_PROXY_TARGET: "http://127.0.0.1:8788",
      VELA_WEB_PORT: "5173"
    });
    expect(webEnv).not.toHaveProperty("ARK_API_KEY");
    expect(webEnv).not.toHaveProperty("VELA_GITHUB_TOKEN");
    expect(webEnv).not.toHaveProperty("VELA_DSL_MODEL_FALLBACK_API_KEY");
  });

  it("starts a local OpenCode server when the configured loopback endpoint is down", async () => {
    const calls = [];
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        fetch: async (url) => {
          calls.push(String(url));
          if (calls.length === 1) {
            throw new TypeError("fetch failed");
          }
          return new Response("{}", { status: 200 });
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        sleep: async () => {}
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4096", managed: true });
    expect(spawned).toEqual([
      expect.objectContaining({
        command: "opencode",
        args: ["serve", "--hostname", "127.0.0.1", "--port", "4096"],
        options: expect.objectContaining({ cwd: "/repo", detached: process.platform !== "win32" })
      })
    ]);
  });

  it("continues probing when an OpenCode readiness request hangs", async () => {
    const calls = [];
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4099",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        fetch: async (url, init) => {
          calls.push({ url: String(url), signal: init?.signal });
          if (calls.length === 1) {
            throw new TypeError("fetch failed");
          }
          if (calls.length === 2) {
            return new Promise((_, reject) => {
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
            });
          }
          return new Response("{}", { status: 200 });
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        sleep: async () => {},
        probeTimeoutMs: 1
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4099", managed: true });
    expect(spawned).toHaveLength(1);
    expect(calls).toHaveLength(3);
    expect(calls[1]?.signal).toBeTruthy();
  });

  it("falls back to the bundled OpenCode server command when local server commands cannot start", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-bundled-opencode-"));
    const bundledBin = join(root, "node_modules/.bin/opencode");
    mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
    writeFileSync(bundledBin, "#!/usr/bin/env sh\n");
    const spawned = [];
    let probeAttempts = 0;

    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_BIN: "missing-opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        root,
        fetch: async () => {
          probeAttempts += 1;
          if (spawned.at(-1)?.command === bundledBin && probeAttempts > 3) {
            return new Response("{}", { status: 200 });
          }
          throw new TypeError("fetch failed");
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          if (command !== bundledBin) {
            queueMicrotask(() => child.emit("error", new Error("ENOENT")));
          }
          return child;
        },
        sleep: async () => {}
      }
    );

    expect(openCodeServerCommandCandidates({ VELA_OPENCODE_BIN: "missing-opencode" }, root)).toEqual(["missing-opencode", "opencode", bundledBin]);
    expect(result).toMatchObject({ url: "http://127.0.0.1:4096", managed: true, command: bundledBin });
    expect(spawned.map((entry) => entry.command)).toEqual(["missing-opencode", "opencode", bundledBin]);
    expect(spawned.every((entry) => entry.args[0] === "serve")).toBe(true);
  });

  it("does not try to manage a non-local OpenCode endpoint", async () => {
    await expect(
      ensureOpenCodeServer(
        { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
        {
          fetch: async () => {
            throw new TypeError("fetch failed");
          },
          spawn: () => {
            throw new Error("spawn must not be called");
          }
        }
      )
    ).rejects.toThrow(/OpenCode server is unreachable/);
  });
});
