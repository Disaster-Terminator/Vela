# Task Tracking During Frontend Testing

Vela must be debuggable from the task record, not from screenshots alone.
When a tester reports a frontend symptom, the operator should be able to inspect
the latest active task or a specific task id through the API-backed tracker.

## Operator Tracker

```bash
pnpm run track-task -- --latest
pnpm run track-task -- --task <task-id>
pnpm run track-task -- --latest --json
pnpm run track-task -- --watch
pnpm run track-task -- --watch --interval 1000
```

Connection resolution:

1. `--api <base-url>`
2. `VELA_API_BASE_URL`
3. `VELA_API_HOST` and `VELA_API_PORT`
4. local API dev default

The tracker reads Vela's public task APIs and prints:

- task id, title, stage, runtime status, branch, and controls
- pending OpenCode questions normalized by Vela
- pending OpenCode permission requests normalized by Vela
- artifact and diff summary
- recent task events and log tail

## Question Event Boundary

An OpenCode question is not a separate Vela chat workflow. It belongs to the
same OpenCode session that owns the task execution.

Vela's responsibility is to:

1. translate OpenCode `question.asked` into a persisted `question_requested`
   task event,
2. expose the question, options, freeform input, and multi-select metadata to
   the frontend,
3. accept the frontend answer,
4. forward the answer back to the same OpenCode session,
5. persist `question_answered` for audit.

The frontend should render this as an answerable interaction block in the task
conversation. If the tracker shows a pending question and the frontend does not,
the bug is in frontend event mapping or view-model composition. If the tracker
does not show the question, the bug is in the OpenCode event bridge or Vela
runtime event translation.
