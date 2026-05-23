# Phase 0.5 boundary decisions

Vela product boundary: Vela owns the delivery protocol; OpenCode is backend-only execution. P0 is single execution agent with multi-stage logical agents, not parallel multi-agent and not an OpenCode wrapper.

Infrastructure decisions:
- API: Fastify.
- Schema: Zod.
- Storage: Drizzle + better-sqlite3; sql.js fallback if native install blocks demo.
- Workflow/orchestration: self-authored reducer/state machine.
- Execution: OpenCode SDK/server adapter, backend-only.
- OpenCode lifecycle: per-task `opencode serve` process/session/worktree for P0. Shared server is P1 only after proving directory binding, event demux, permission routing, cleanup, and config isolation.
- PR: backend Octokit, token only in backend env.
- Frontend: Vela-owned Codex Web-like shell; frontend must not import OpenCode SDK/types or hold GitHub tokens.

Conduit testbed:
- Path: `/home/raystorm/projects/conduit-realworld-example-app`.
- origin: `https://github.com/Disaster-Terminator/conduit-realworld-example-app.git`.
- upstream: `https://github.com/TonyMckes/conduit-realworld-example-app.git`.
- P0 verifier commands: `npm run test`, `npm run build -w frontend`.
- No lint/typecheck script exists; do not fake lint success.
- Current checkout had no root `node_modules` when checked on 2026-05-21.

Spike docs:
- `docs/spikes/opencode-runner.md`
- `docs/spikes/conduit-verifier.md`
- `docs/spikes/storage.md`
- `docs/spikes/pr.md`

Beads:
- Phase 0.5 epic: `Vela-gbc`.
- Child tasks: `Vela-gbc.1` OpenCode runner, `Vela-gbc.2` Conduit verifier, `Vela-gbc.3` storage, `Vela-gbc.4` PR.
