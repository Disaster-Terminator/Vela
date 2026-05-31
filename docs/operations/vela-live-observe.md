# Vela Live Shell Observation

Use this when a real OpenCode shell task behaves differently from mocked e2e.

The product page exposes only a low-intrusion trace anchor:

- `data-vela-trace-id`
- `data-vela-task-id`

Do not add bulky runtime metadata to visible UI. The observer expands the trace through browser events and backend diagnostics.

## Observe A Task Id

```bash
VELA_OBSERVE_TASK_ID=<task-id> \
VELA_API_URL=http://127.0.0.1:8787 \
pnpm run observe:shell
```

## Observe A Direct Shell URL

```bash
VELA_OBSERVE_URL='<full 5174 shell URL>' \
VELA_OBSERVE_IDLE_MS=30000 \
pnpm run observe:shell
```

## Evidence

The Playwright output directory contains:

- `live-observe-evidence.json`
- `live-observe-final.png`
- Playwright trace on failure

The JSON records:

- task id, API base, and DOM trace id
- final URL and navigation lifecycle
- history `pushState` / `replaceState` counts
- console warnings/errors
- relevant network requests
- per-second DOM/loading/Splash/execute-button samples
- backend snapshot, artifact gates, artifact workspace, and shell-open diagnostics
