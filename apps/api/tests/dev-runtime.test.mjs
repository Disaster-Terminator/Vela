import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRuntimeDevEnv, buildWebDevEnv, parseDevRuntimeArgs } from "../../../scripts/dev-runtime.mjs";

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

  it("builds a web dev env that points the Vite proxy at the runtime API", () => {
    const webEnv = buildWebDevEnv({ port: "8788", webPort: "5174" }, {});

    expect(webEnv).toMatchObject({
      VELA_API_PROXY_TARGET: "http://127.0.0.1:8788",
      VELA_WEB_PORT: "5174"
    });
  });
});
