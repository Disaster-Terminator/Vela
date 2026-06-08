#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = resolve(new URL("..", import.meta.url).pathname);
const velaRoot = join(root, ".vela");
const runtimeRoot = join(velaRoot, "runtime");
const execute = process.argv.includes("--execute");
const pruneExtraDbs = process.argv.includes("--prune-extra-dbs");
const dryRun = !execute;
const backupRoot = join(velaRoot, "backups", `clear-tasks-${new Date().toISOString().replace(/[:.]/g, "-")}`);
const prunedDbBackupRoot = join(backupRoot, "pruned-dbs");

function loadDatabase() {
  return require(require.resolve("better-sqlite3", { paths: [join(root, "packages/storage"), root] }));
}

function listDbFilesIn(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(directory, entry.name))
    .filter((file) => /\.(db|sqlite)(?:-(?:wal|shm))?$/.test(file));
}

function listVelaDbFiles() {
  return [...listDbFilesIn(runtimeRoot), ...listDbFilesIn(velaRoot)];
}

function listTopLevelTaskWorkspaceDirs() {
  if (!existsSync(velaRoot)) return [];
  return readdirSync(velaRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name === "tasks" || name.includes("worktrees"))
    .map((name) => join(velaRoot, name));
}

function readDevRuntimeState() {
  const runtimePath = existsSync(join(runtimeRoot, "dev-runtime.json"))
    ? join(runtimeRoot, "dev-runtime.json")
    : join(velaRoot, "dev-runtime.json");
  if (!existsSync(runtimePath)) return undefined;
  try {
    return JSON.parse(readFileSync(runtimePath, "utf8"));
  } catch {
    return undefined;
  }
}

function activeDevDatabasePath() {
  const runtime = readDevRuntimeState();
  const raw = runtime?.activeDatabasePath ?? runtime?.databasePath;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function fallbackDevDatabaseName() {
  return `dev-${process.env.VELA_API_PORT?.trim() || "8787"}.db`;
}

function activeDevDatabaseNames() {
  const names = new Set(["vela.db"]);
  const activePath = activeDevDatabasePath();
  if (activePath) {
    names.add(primaryDbNameFor(activePath));
  } else {
    names.add(fallbackDevDatabaseName());
  }
  return names;
}

function databaseRole(file) {
  const name = primaryDbNameFor(file);
  const activePath = activeDevDatabasePath();
  if (activePath && name === primaryDbNameFor(activePath)) return "active";
  if (name === "vela.db") return "standalone";
  if (!activePath && name === fallbackDevDatabaseName()) return "candidate";
  return "legacy";
}

function primaryDbNameFor(file) {
  return basename(file).replace(/-(?:wal|shm)$/g, "");
}

function listPrunableDbFiles(allDbFiles) {
  if (!pruneExtraDbs) return [];
  const keepNames = activeDevDatabaseNames();
  return allDbFiles.filter((file) => !keepNames.has(primaryDbNameFor(file)));
}

function tableExists(db, table) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
}

function countRows(db, table) {
  if (!tableExists(db, table)) return undefined;
  return db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
}

const dbFiles = listVelaDbFiles();
const primaryDbFiles = dbFiles.filter((file) => /\.(db|sqlite)$/.test(file));
const sidecarDbFiles = dbFiles.filter((file) => /\.(db|sqlite)-(?:wal|shm)$/.test(file));
const workspaceDirs = listTopLevelTaskWorkspaceDirs();
const prunableDbFiles = listPrunableDbFiles(dbFiles);
const activeDbPath = activeDevDatabasePath();
const Database = loadDatabase();
const dbReports = primaryDbFiles.map((file) => {
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      return { file, taskCount: countRows(db, "tasks") };
    } finally {
      db.close();
    }
  } catch (error) {
    return { file, error: error instanceof Error ? error.message : String(error) };
  }
});

console.log(`${dryRun ? "DRY RUN" : "EXECUTE"} clear Vela tasks`);
console.log(`project: ${root}`);
console.log(`backup: ${backupRoot}`);
console.log(`active database: ${activeDbPath ?? `(none recorded; ${fallbackDevDatabaseName()} is a fallback candidate; standalone vela.db is kept)`}`);
console.log(`databases: ${primaryDbFiles.length}`);
for (const report of dbReports) {
  const suffix = "taskCount" in report ? ` tasks=${report.taskCount ?? "n/a"}` : ` error=${report.error}`;
  console.log(`  db ${report.file}${suffix} role=${databaseRole(report.file)}`);
}
if (sidecarDbFiles.length > 0) {
  console.log(`database sidecars: ${sidecarDbFiles.length}`);
  for (const file of sidecarDbFiles) console.log(`  sidecar ${file}`);
}
console.log(`workspace roots: ${workspaceDirs.length}`);
for (const dir of workspaceDirs) console.log(`  dir ${dir}`);
if (pruneExtraDbs) {
  console.log(`prunable database files: ${prunableDbFiles.length}`);
  for (const file of prunableDbFiles) console.log(`  prune ${file}`);
}

if (dryRun) {
  console.log("No changes made. Re-run with --execute to back up and clear.");
  process.exit(0);
}

mkdirSync(backupRoot, { recursive: true });
for (const file of dbFiles) {
  copyFileSync(file, join(backupRoot, basename(file)));
}

for (const file of primaryDbFiles) {
  const db = new Database(file);
  try {
    db.pragma("foreign_keys = ON");
    const before = countRows(db, "tasks");
    if (before === undefined) {
      console.log(`skip ${file}: no tasks table`);
      continue;
    }
    db.transaction(() => {
      db.prepare("DELETE FROM tasks").run();
      if (tableExists(db, "model_calls")) {
        db.prepare("UPDATE model_calls SET task_id = NULL WHERE task_id IS NOT NULL").run();
      }
    })();
    const after = countRows(db, "tasks");
    console.log(`cleared ${file}: tasks ${before} -> ${after}`);
  } finally {
    db.close();
  }
}

for (const dir of workspaceDirs) {
  rmSync(dir, { recursive: true, force: true });
  console.log(`removed ${dir}`);
}

if (prunableDbFiles.length > 0) {
  mkdirSync(prunedDbBackupRoot, { recursive: true });
  for (const file of prunableDbFiles) {
    if (!existsSync(file)) {
      console.log(`skip missing ${file}`);
      continue;
    }
    renameSync(file, join(prunedDbBackupRoot, basename(file)));
    console.log(`pruned ${file}`);
  }
}

console.log("Vela task cleanup complete.");
