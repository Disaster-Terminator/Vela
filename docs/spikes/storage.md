# Storage Spike

## Decision

Use Drizzle + better-sqlite3 for P0.

This is enough for a local single-user demo: no database daemon, transactional writes, simple migrations, and TypeScript-friendly schema definitions. P1 can revisit Postgres only if collaboration, networked multi-user access, or large cross-project analytics become real requirements.

## Initial Tables

Minimum P0 tables:

```txt
tasks
task_events
artifacts
model_calls
permission_requests
repos
worktrees
execution_runs
verify_runs
pr_artifacts
```

Recommended shape:

```txt
task_events:
  id
  task_id
  type
  payload_json
  raw_ref
  created_at

artifacts:
  id
  task_id
  kind
  version
  status
  path
  source_versions_json
  created_at

execution_runs:
  id
  task_id
  worktree_id
  opencode_session_id
  status
  started_at
  completed_at
  result_json

permission_requests:
  id
  task_id
  execution_run_id
  backend_permission_id
  tool
  input_summary
  risk_level
  status
  response
  created_at
  resolved_at
```

Use JSON text columns for payloads initially. Promote fields only when the UI or query path needs indexing.

## Migrations

Use `drizzle-kit generate` and `drizzle-kit migrate` once the workspace is scaffolded.

For P0 implementation:

```txt
src/db/schema.ts
src/db/client.ts
drizzle.config.ts
drizzle/*.sql
```

Enable SQLite pragmas at startup:

```txt
journal_mode = WAL
foreign_keys = ON
```

## Risk

`better-sqlite3` is a native package. The likely failure modes are missing build tools, a new Node version before prebuilt binaries are available, or cached `node_modules` from another platform.

Implementation note: the repository allows the `better-sqlite3` install script in `.npmrc` because local pnpm policy may otherwise block native binding generation. If the binding is still missing on Node 24+, run `pnpm exec node-gyp rebuild --release` from the installed `better-sqlite3` package directory before falling back.

Fallback if native install blocks the demo:

```txt
Use sql.js behind the same storage port.
Keep Drizzle schema definitions in sqlite-core.
Persist sql.js explicitly by exporting the database buffer.
```

The fallback is slower and less ergonomic, but acceptable for P0 scale.

## Boundary

Storage persists Vela domain state. OpenCode raw objects must stay as raw payload references or raw event blobs; replay must use Vela artifacts and events, not OpenCode internal session state.
