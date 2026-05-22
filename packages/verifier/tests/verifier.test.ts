import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverPackageScripts, runVerifier } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("verifier", () => {
  it("discovers root and workspace npm scripts", () => {
    const cwd = createPackageFixture();

    expect(discoverPackageScripts(cwd)).toEqual({
      root: ["test"],
      workspaces: {
        frontend: ["build"]
      }
    });
  });

  it("fails the report when a required command is not configured", () => {
    const cwd = createPackageFixture();
    const run = vi.fn((command: string) => {
      return command.includes("build")
        ? { exitCode: 0, stdout: "built", stderr: "" }
        : { exitCode: 0, stdout: "tested", stderr: "" };
    });

    const report = runVerifier({
      cwd,
      commands: ["npm run test", "npm run build -w frontend", "npm run lint"],
      run
    });

    expect(run).toHaveBeenCalledTimes(2);
    expect(report.status).toBe("failed");
    expect(report.commands.map((result) => result.status)).toEqual(["passed", "passed", "not_configured"]);
    expect(report.commands[2]?.failedReason).toBe("No lint script in package.json");
  });

  it("keeps optional missing commands as warnings without failing the report", () => {
    const cwd = createPackageFixture();
    const run = vi.fn((command: string) => {
      return command.includes("build")
        ? { exitCode: 0, stdout: "built", stderr: "" }
        : { exitCode: 0, stdout: "tested", stderr: "" };
    });

    const report = runVerifier({
      cwd,
      commands: ["npm run test", "npm run build -w frontend", { command: "npm run lint", required: false }],
      run
    });

    expect(run).toHaveBeenCalledTimes(2);
    expect(report.status).toBe("passed");
    expect(report.commands.map((result) => result.status)).toEqual(["passed", "passed", "not_configured"]);
    expect(report.commands[2]).toMatchObject({
      command: "npm run lint",
      required: false,
      failedReason: "No lint script in package.json"
    });
  });

  it("fails the report when a configured command exits non-zero", () => {
    const cwd = createPackageFixture();

    const report = runVerifier({
      cwd,
      commands: ["npm run test"],
      run: () => ({ exitCode: 1, stdout: "", stderr: "failed" })
    });

    expect(report.status).toBe("failed");
    expect(report.commands[0]).toMatchObject({
      command: "npm run test",
      exitCode: 1,
      status: "failed",
      failedReason: "failed"
    });
  });

  it("keeps optional failed commands as warnings without failing required gates", () => {
    const cwd = createPackageFixture();

    const report = runVerifier({
      cwd,
      commands: [{ command: "npm run test", required: false }, "npm run build -w frontend"],
      run: (command) =>
        command.includes("test")
          ? { exitCode: 1, stdout: "", stderr: "optional test failed" }
          : { exitCode: 0, stdout: "built", stderr: "" }
    });

    expect(report.status).toBe("passed");
    expect(report.commands[0]).toMatchObject({
      command: "npm run test",
      required: false,
      status: "failed",
      failedReason: "optional test failed"
    });
    expect(report.commands[1]?.status).toBe("passed");
  });

  it("marks missing runtime dependencies as not configured instead of code failure", () => {
    const cwd = createPackageFixture();

    const report = runVerifier({
      cwd,
      commands: ["npm run test", "npm run build -w frontend"],
      run: (command) =>
        command.includes("test")
          ? {
              exitCode: 1,
              stdout: "MISSING DEPENDENCY  Cannot find dependency 'jsdom'",
              stderr: "Error: Cannot find package 'jsdom'"
            }
          : { exitCode: 0, stdout: "built", stderr: "" }
    });

    expect(report.status).toBe("failed");
    expect(report.commands[0]).toMatchObject({
      command: "npm run test",
      exitCode: null,
      status: "not_configured",
      required: true,
      failedReason: "Missing dependency: jsdom"
    });
    expect(report.commands[1]?.status).toBe("passed");
  });

  it("does not fail the report when an optional command has missing runtime dependencies", () => {
    const cwd = createPackageFixture();

    const report = runVerifier({
      cwd,
      commands: [{ command: "npm run test", required: false }, "npm run build -w frontend"],
      run: (command) =>
        command.includes("test")
          ? {
              exitCode: 1,
              stdout: "MISSING DEPENDENCY  Cannot find dependency 'jsdom'",
              stderr: "Error: Cannot find package 'jsdom'"
            }
          : { exitCode: 0, stdout: "built", stderr: "" }
    });

    expect(report.status).toBe("passed");
    expect(report.commands[0]).toMatchObject({
      command: "npm run test",
      required: false,
      status: "not_configured",
      failedReason: "Missing dependency: jsdom"
    });
    expect(report.commands[1]?.status).toBe("passed");
  });
});

function createPackageFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "vela-verifier-"));
  tempDirs.push(root);
  mkdirSync(join(root, "frontend"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
  writeFileSync(join(root, "frontend", "package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
  return root;
}
