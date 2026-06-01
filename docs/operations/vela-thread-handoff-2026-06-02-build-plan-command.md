# Vela Handoff 2026-06-02: build-plan command and agent control surface

## Current State

Branch: `main`

Latest pushed commits:

- `41e8182 fix: hide native plan build controls`
- `4413354 fix: route build-plan through vela command`
- `5539045 chore: track vela plan build state bugs`
- `1beecf1 test: add focused vela trace diagnostics`

Working tree was clean after push.

## User Concern

The user saw two `buildplan/build-plan` command entries and could not tell whether `plan`/`build` were Vela agents or OpenCode native agents. The planning-stage frontend also showed `build`, which made the Vela control surface ambiguous.

The important product principle is still: do not invent a heavy wrapper around OpenCode. Reuse OpenCode/TUI/Desktop semantics where possible. In this case, do not change sessions just to switch agent. Keep the same OpenCode primary session and use Vela's control surface to route the transition.

## What Changed

### Commit `4413354`

Aligned `/build-plan` with OpenCode Desktop/TUI local command semantics:

- `apps/opencode-shell/src/pages/session/use-session-commands.tsx`
  - Registers `vela.build-plan` as a local slash command with `slash: "build-plan"`.
  - It calls Vela API `executeVelaPlan(apiUrl, taskId)`.
- `apps/opencode-shell/src/components/prompt-input/submit.ts`
  - When a slash command matches a builtin local command, it triggers `command.trigger(...)` before falling through to OpenCode custom commands.
- `apps/api/src/index.ts`
  - `/execute-plan` keeps the same bound OpenCode primary session.
  - It PATCHes the current session permission profile to `execution`.
  - It then sends the OpenCode `build-plan` command to the same session with `agent: "vela-build"`.
  - It does not create a separate build session.
- `opencode.json` and `packages/opencode-runner/src/profile-files.ts`
  - `vela-plan` and `vela-build` are marked hidden.
- Tests:
  - `apps/api/tests/api.test.ts` asserts no separate build session is created; the bound session is patched and receives `agent: "vela-build"`.
  - `apps/opencode-shell/src/vela/vela-api.test.ts` covers hidden internal agents.
  - `packages/opencode-runner/tests/profile-files.test.ts` covers hidden generated profile agents.

### Commit `41e8182`

Removed the visible ambiguity reported by the user:

- `apps/opencode-shell/src/vela/vela-api.ts`
  - `isVelaInternalAgent()` now treats `plan`, `build`, `vela-plan`, and `vela-build` as internal UI choices.
  - Added `isVelaReservedSlashCommand()` for Vela-owned slash names.
- `apps/opencode-shell/src/components/prompt-input.tsx`
  - Filters OpenCode custom commands whose name is Vela-reserved. This prevents the OpenCode config `build-plan` command from appearing as a second slash menu entry.
- `opencode.json` and `packages/opencode-runner/src/profile-files.ts`
  - Hide native `plan` and `build` as well as `vela-plan` and `vela-build`.
- Tests:
  - `apps/opencode-shell/src/vela/vela-api.test.ts` covers reserved slash commands and internal agent names.
  - `packages/opencode-runner/tests/profile-files.test.ts` covers generated `plan`/`build` hidden flags.

## Verified

Commands run:

```bash
rtk pnpm --filter @vela/api test -- api.test.ts
rtk pnpm --filter @vela/opencode-shell test -- src/vela/vela-api.test.ts
rtk pnpm --filter @vela/opencode-runner test -- profile-files.test.ts
rtk pnpm --filter @vela/api run typecheck
rtk pnpm --filter @vela/opencode-shell run typecheck
rtk pnpm --filter @vela/opencode-shell run build
rtk git diff --check
rtk git status --short
```

Notes:

- `opencode-shell` build passes.
- Vite still prints existing chunk/dynamic import warnings and duplicate wasm sourcemap warning; no build failure.
- No live 5173/5174 manual verification was performed after the final duplicate-command fix.

## Open Issues

### `Vela-pb5o` remains open

Do not close `Vela-pb5o` until a fresh real trace proves the mixed state is gone.

Current acceptance is:

- `/build-plan` is triggered through Vela local slash command rather than OpenCode custom command.
- No separate build session is created.
- The same bound OpenCode session receives execution permissions before `agent: "vela-build"` command dispatch.
- A fresh `track-task` report no longer shows build agent still has plan-stage tool denies.

### User must validate UI

The user specifically needs to check in the running app:

- Slash menu shows one `build-plan` entry, not two.
- Agent selector no longer shows native `plan` or `build`.
- Planning stage frontend does not misleadingly show `build`.
- Sending `/build-plan` routes through Vela and results in a build-capable run.

If `build` still appears, inspect whether it is:

- cached OpenCode agent list from the running server,
- old dev-server bundle,
- another UI component not using `useLocal().agent.list()`,
- or a separate display of message agent/runtime state.

## Next Recommended Step

Start 5173/5174 fresh, reproduce from a new task, then run:

```bash
rtk pnpm --filter @vela/api exec node scripts/track-task.mjs --trace 'vela_trace=<trace>:<session>'
```

If the report still says build inherited plan-stage denies, focus on whether OpenCode `PATCH /session/:id { permission }` is actually applied by the server before `session.command`. Do not switch back to creating a second session unless user explicitly changes the product direction.
