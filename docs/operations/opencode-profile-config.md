# Vela OpenCode Profile Configuration

## Boundary

Vela owns the OpenCode profile root and runtime lifecycle. OpenCode owns the
provider, model, and credential format inside that profile.

Vela's OpenCode profile owns only OpenCode-native workflow configuration:
agents, commands, permissions, plugins, providers, and model defaults.

If a workflow rule can be represented as OpenCode agent, command, permission,
or plugin behavior, represent it there instead of in Vela API prompt packets.

```txt
Vela:
  .vela/opencode profile root
  managed vs attached server lifecycle
  task -> worktree -> OpenCode session binding
  generated agents, commands, permissions, and plugins
  verification and PR gates

OpenCode:
  opencode.json
  custom agents and commands
  plugin hook execution
  provider/model definitions
  apiKey references such as {env:...} and {file:...}
  provider connection and custom provider UI
```

Do not add another Vela-specific provider credential format. If a provider can
be represented by OpenCode's `opencode.json`, represent it there.

## Effective Local Paths

Vela keeps five path meanings separate:

```txt
velaRuntimeRoot      Vela API database and control-state files
taskWorktreeRoot     task repository checkouts used as OpenCode cwd
taskArtifactRoot     worktree-local .vela directory for agent artifacts
opencodeProfileRoot  OpenCode XDG config/data/state/cache
liveRunRoot          isolated headed/headless acceptance evidence
```

The agent-facing artifact contract is cwd-relative only:

```txt
.vela/plan.md
.vela/pr.md
```

Do not write or read task artifacts from nested `.vela/tasks/<taskId>/...`
paths inside the worktree. The task id is already expressed by the task binding
and OpenCode cwd.

`pnpm run dev:runtime` calls `buildVelaOpenCodeProfileEnv()` and redirects
OpenCode into the Vela-owned profile:

```txt
VELA_OPENCODE_PROFILE_ROOT=.vela/opencode
XDG_CONFIG_HOME=.vela/opencode/xdg/config
XDG_DATA_HOME=.vela/opencode/xdg/data
XDG_STATE_HOME=.vela/opencode/xdg/state
XDG_CACHE_HOME=.vela/opencode/xdg/cache
OPENCODE_CONFIG_DIR=.vela/opencode/xdg/config/opencode
OPENCODE_DISABLE_PROJECT_CONFIG=true
```

The default provider config is therefore:

```txt
.vela/opencode/xdg/config/opencode/opencode.json
```

Provider key files referenced with `{file:...}` are resolved from that same
directory unless OpenCode is given an absolute path.

## Diagnostics

Use the read-only doctor:

```bash
pnpm run opencode:doctor
```

The doctor prints the effective profile path, config path, provider IDs, model
IDs, base URLs, and key fingerprints. It never prints full secret values.
It must not generate or refresh the profile by default. To explicitly refresh
the Vela workflow files in the local profile, use:

```bash
pnpm run opencode:refresh -- --skip-dispose
```

## Development Shell UI

The Vela task shell runs the vendored OpenCode app with `OPENCODE_CHANNEL=prod`
by default so the stable Desktop chrome is visible in task mode. Do not hide
large parts of the OpenCode UI by default; remove or proxy individual controls
only after they are selected as Vela policy decisions.

For local diagnostics that need the explicit debug launch flag, use either:

```bash
pnpm run dev:runtime -- --repo <target-repo> --web --opencode-shell-chrome
```

or:

```bash
VELA_OPENCODE_SHELL_CHROME=1 pnpm run dev:runtime -- --repo <target-repo> --web
```

When enabled, Vela shell links include `vela_debug_chrome=1` and the vendored
OpenCode app receives `VITE_VELA_SHOW_OPENCODE_CHROME=true`.

## Import And Refresh

`scripts/sync-opencode-profile.mjs` is an explicit import/refresh helper, not a
runtime configuration dependency. It may copy provider definitions and key file
contents from an existing OpenCode profile into Vela's isolated profile, but
after import the source profile is not read at runtime.

The effective model is OpenCode's model selection. In Vela's normal runtime,
leave `VELA_OPENCODE_MODEL` empty and configure the desired model in the
Vela-owned OpenCode profile's `opencode.json` `model` field. `VELA_OPENCODE_MODEL`
is only an explicit runtime override; Vela does not own a model fallback chain
and does not read ARK or DSL model environment variables at runtime. Runtime
overrides are not written back into `opencode.json`.

The 5174 Vela task shell treats browser model selection as a user override only
after the current task shell explicitly changes it. Historical workspace
selection stored in browser local state is not a Vela task default.

For local demos, pin the model by updating the ignored profile file:

```json
{
  "model": "litellm-cloud/openai/deepseek-v4-flash"
}
```

If a key rotates, refresh the Vela profile or update it through the OpenCode
configuration surface. Do not hardcode source machine paths or source key names
into Vela runtime code.
