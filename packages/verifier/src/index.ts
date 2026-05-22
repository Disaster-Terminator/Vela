import type { VerifyCommandResult, VerifyReport } from "@vela/core";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

export const verifierPackageName = "@vela/verifier";

export type PackageScripts = {
  root: string[];
  workspaces: Record<string, string[]>;
};

export type CommandRunResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type CommandRunner = (command: string, cwd: string) => CommandRunResult;

export type VerifyCommandSpec = string | { command: string; required?: boolean };

export type RunVerifierInput = {
  cwd: string;
  commands: VerifyCommandSpec[];
  run?: CommandRunner;
};

export function discoverPackageScripts(cwd: string): PackageScripts {
  const rootScripts = readScripts(join(cwd, "package.json"));
  const workspaces: Record<string, string[]> = {};

  for (const workspaceName of ["frontend", "backend"]) {
    const packageJsonPath = join(cwd, workspaceName, "package.json");
    if (existsSync(packageJsonPath)) {
      workspaces[workspaceName] = readScripts(packageJsonPath);
    }
  }

  return {
    root: rootScripts,
    workspaces
  };
}

export function runVerifier(input: RunVerifierInput): VerifyReport {
  const started = Date.now();
  const scripts = discoverPackageScripts(input.cwd);
  const run = input.run ?? runShellCommand;
  const commands: VerifyCommandResult[] = input.commands.map((commandSpec) => {
    const { command, required } = normalizeCommandSpec(commandSpec);
    const missingReason = missingScriptReason(command, scripts);
    if (missingReason) {
      return {
        command,
        cwd: input.cwd,
        required,
        exitCode: null,
        durationMs: 0,
        status: "not_configured",
        failedReason: missingReason
      };
    }

    const commandStarted = Date.now();
    const result = run(command, input.cwd);
    const durationMs = Date.now() - commandStarted;
    const missingDependency = missingDependencyReason(result.stderr || result.stdout);
    if (result.exitCode !== 0 && missingDependency) {
      return {
        command,
        cwd: input.cwd,
        required,
        exitCode: null,
        durationMs,
        status: "not_configured",
        failedReason: missingDependency
      };
    }

    const failedReason = result.exitCode === 0 ? undefined : result.stderr || result.stdout || `Exit code ${result.exitCode}`;
    return {
      command,
      cwd: input.cwd,
      required,
      exitCode: result.exitCode,
      durationMs,
      status: result.exitCode === 0 ? "passed" : "failed",
      ...(failedReason ? { failedReason } : {})
    };
  });

  return {
    schemaVersion: "vela.verify.v1",
    commands: commands.map((command) =>
      command.status === "not_configured" ? { ...command, durationMs: 0 } : { ...command, durationMs: command.durationMs || Date.now() - started }
    ),
    status: commands.some((command) => command.required && (command.status === "failed" || command.status === "not_configured"))
      ? "failed"
      : "passed"
  };
}

function normalizeCommandSpec(commandSpec: VerifyCommandSpec): { command: string; required: boolean } {
  if (typeof commandSpec === "string") {
    return { command: commandSpec, required: true };
  }

  return { command: commandSpec.command, required: commandSpec.required ?? true };
}

function missingScriptReason(command: string, scripts: PackageScripts): string | undefined {
  const parsed = parseNpmRunCommand(command);
  if (!parsed) {
    return undefined;
  }

  const availableScripts = parsed.workspace ? scripts.workspaces[parsed.workspace] ?? [] : scripts.root;
  if (availableScripts.includes(parsed.script)) {
    return undefined;
  }

  return parsed.workspace
    ? `No ${parsed.script} script in ${parsed.workspace}/package.json`
    : `No ${parsed.script} script in package.json`;
}

function missingDependencyReason(output: string): string | undefined {
  const dependencyMatch =
    output.match(/Cannot find dependency ['"]([^'"]+)['"]/) ?? output.match(/Cannot find package ['"]([^'"]+)['"]/);
  if (!dependencyMatch?.[1]) {
    return undefined;
  }

  return `Missing dependency: ${dependencyMatch[1]}`;
}

function parseNpmRunCommand(command: string): { script: string; workspace?: string } | undefined {
  const tokens = command.trim().split(/\s+/);
  if (tokens[0] !== "npm" || tokens[1] !== "run" || !tokens[2]) {
    return undefined;
  }

  const workspaceFlagIndex = tokens.findIndex((token) => token === "-w" || token === "--workspace");
  return {
    script: tokens[2],
    ...(workspaceFlagIndex >= 0 && tokens[workspaceFlagIndex + 1]
      ? { workspace: tokens[workspaceFlagIndex + 1] }
      : {})
  };
}

function readScripts(packageJsonPath: string): string[] {
  if (!existsSync(packageJsonPath)) {
    return [];
  }

  const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { scripts?: Record<string, string> };
  return Object.keys(parsed.scripts ?? {}).sort();
}

function runShellCommand(command: string, cwd: string): CommandRunResult {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    encoding: "utf8"
  });

  return {
    exitCode: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? ""
  };
}
