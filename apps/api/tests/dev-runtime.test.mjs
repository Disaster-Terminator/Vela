import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRuntimeDevEnv, buildWebDevEnv, loadLocalDevEnv, parseDevRuntimeArgs } from "../../../scripts/dev-runtime.mjs";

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
        "--prepare",
        "npm install --ignore-scripts"
      ])
    ).toMatchObject({
      repo: "../conduit",
      opencode: "http://127.0.0.1:4096",
      port: "8788",
      web: true,
      webPort: "5174",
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
      VELA_DATABASE_PATH: join(root, ".vela/dev.db"),
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_WORKTREE_ROOT: ".vela/worktrees",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
      VELA_API_PORT: "8788"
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
});
