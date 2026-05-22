# async-code Frontend Reuse Boundary

## Decision

Vela should reuse `async-code-web` at the React component and visual-system level, not as a whole Next.js application.

The next frontend implementation should replace the current thin vanilla Vite shell with a Vite React app that ports the useful `async-code-web` wheel into Vela's Codex Web-like task flow.

The target product surface is a PM-to-PR run console, not a chat page. The frontend must let the user see why Vela asks questions, how the requirement becomes DSL, which Skill matched, what context was selected, what plan was accepted, what OpenCode changed, whether audit/verification passed, and how the PR was created.

## Why The Current Shell Is Not Enough

The current `apps/web` proves that the browser can talk to Vela API, but it is not the target product surface. It lacks the high-value interaction layer:

- No React state model for task snapshots, controls, side-panel state, or loading states.
- No SSE/EventSource consumption for `GET /api/tasks/:id/stream`.
- No async-code UI primitives, status badges, toast/dialog patterns, or CodeMirror diff viewer.
- No closeable/resizable review side panel.
- No rich execution stream projection or inline permission interaction beyond static HTML.

This is acceptable as a connectivity smoke shell, but not as the frontend foundation.

## What To Reuse From async-code-web

Reuse these pieces by porting or adapting them into `apps/web`:

- `components/ui/*`
  - Button, textarea, badge, dialog, dropdown, separator, card, input, label, select, sonner primitives.
  - Keep the shadcn/Radix style and component ergonomics.
- `components/diff-viewer.tsx`
  - Keep the CodeMirror merge/diff foundation.
  - Adapt the data input to Vela `diff.unifiedDiff` first, then later to structured file-change records when the API exposes before/after file content.
- `components/task-status-badge.tsx` and `components/pr-status-badge.tsx`
  - Re-map status values from async-code `pending/running/completed/failed` to Vela `TaskStage`.
- `app/globals.css`
  - Reuse the Tailwind v4 token baseline and CodeMirror merge styles.
  - Tune visual weight toward Codex Web's dark transcript/review feel rather than keeping the dashboard look.
- Task detail interaction ideas
  - Status/progress affordances.
  - PR entry placement.
  - Diff review body.
  - Loading and polling/refresh patterns.

## What Not To Reuse

Do not port these as product code:

- Next.js app router, unless a later deployment requirement needs SSR or file-route sharing pages.
- Supabase auth, Supabase service/types, protected route wrappers, and user profile hooks.
- Python/Flask API client endpoints from `lib/api-service.ts`.
- Frontend GitHub token storage or token-passing PR flow.
- Project dashboard, settings page, sign-in page, and agent/model selection forms.
- async-code's "Task Messages are tracking notes only" semantics.
- The dashboard three-column task detail layout.

These pieces conflict with Vela's product boundary: users talk to Vela, Vela owns orchestration, and frontend never owns raw OpenCode/GitHub credentials.

## Framework Choice

Use Vite React rather than Next.js for P0/P1.

Reasons:

- Vela is an interactive local tool; it does not need SSR, SSG, ISR, or SEO.
- The route surface is small: `/` and `/tasks/:id`.
- Vela already has a Fastify API server and Vite proxy; adding Next API routes would create a second backend surface.
- Vite is faster and keeps the existing `pnpm --filter @vela/web dev` workflow.
- The reusable value in async-code is React components, Tailwind/Radix primitives, and DiffViewer, not the Next runtime.

Next.js remains a future option only if Vela adds public share pages or server-rendered read-only transcripts.

## Target Vela Frontend Shape

The product shape remains the frozen Codex Web-like page:

- Home page:
  - One primary requirement input.
  - Default Conduit sandbox hint.
  - Collapsible advanced settings for repo/branch/mode/model, hidden by default.
  - No project dashboard or GitHub token field.
- Task page:
  - Top bar with back, task title, repo/branch/diff stats, Create PR or View PR.
  - Centered transcript as the primary surface.
  - Bottom single task input.
  - Running state: input supports steering and shows Stop.
  - Clarifying state: input submits clarification answers.
  - Waiting-user state: plan confirmation control appears inline.
  - Completed state: final summary/testing/changed files appear in transcript; review side panel opens on Diff.
  - Side panel: closeable, resizable, min width at least half page, tabs for Diff and Logs.

## Run Console Evidence Chain

The transcript should project Vela artifacts as an explainable delivery chain, not raw JSON:

- Requirement
  - original PM request
  - clarification questions and answers
  - acceptance criteria summary
- Requirement DSL
  - intent, entities, layers, surfaces, fields, constraints, and verify commands
- Skill Match
  - skill id, confidence, and matched reasons
- Context Manifest
  - selected file paths, sha, selectedBy, reason, and confidence
- Delivery Plan
  - implementation steps, expected files, verification commands, and risks
- OpenCode Execution
  - execution stream summaries, permission requests, tool/shell events, and steering messages
- Change Artifact
  - changed files, patch summary, risk flags, forbidden-file checks, and audit status
- Verify Report
  - command, status, exit code, and compact stdout/stderr summary
- PR Artifact
  - branch, commit sha, PR URL, and PR status

This evidence chain is what keeps the page from becoming a generic ChatGPT UI.

## API Boundary

All controls remain Vela API calls:

- Create task: `POST /api/tasks`
- Snapshot: `GET /api/tasks/:id/snapshot`
- Stream: `GET /api/tasks/:id/stream`
- Clarification: `POST /api/tasks/:id/clarifications`
- Steering/messages: `POST /api/tasks/:id/messages`
- Accept plan: `POST /api/tasks/:id/plan/accept`
- Run: `POST /api/tasks/:id/run`
- Stop: `POST /api/tasks/:id/abort`
- Retry: `POST /api/tasks/:id/retry`
- Verify: `POST /api/tasks/:id/verify`
- Permission response: Vela permission endpoint only
- Diff/logs: `GET /api/tasks/:id/diff`, `GET /api/tasks/:id/logs`
- PR: `POST /api/tasks/:id/pr`

The frontend must not import OpenCode SDK/types, store OpenCode session IDs as product state, call OpenCode server routes, or store GitHub tokens.

## Stage To UI Mapping

The React view layer should translate Vela stages into user-facing task states:

| Vela stage | UI behavior |
| --- | --- |
| `created` | Show the original PM request. |
| `clarifying` | Show clarification card; bottom input submits clarification answers. |
| `requirement_ready` | Show refined requirement summary. |
| `dsl_ready` | Show collapsible DSL card. |
| `skill_matched` | Show matched Skill and reasons. |
| `context_ready` | Show selected files and why they were selected. |
| `plan_ready` | Show proposed delivery plan. |
| `waiting_user` | Show Accept Plan and request-change affordances. |
| `executing` | Show execution stream/log summary; bottom input becomes steering; Stop is visible. |
| `waiting_permission` | Insert inline permission card with allow/deny controls. |
| `diff_ready` | Auto-open Diff side panel. |
| `auditing` / `audit_passed` | Show change audit status and risk flags. |
| `verifying` / `verified` | Show Verify panel/report. |
| `pr_ready` / `pr_created` | Show Create PR or View PR in the top bar. |
| `failed` | Open Logs, show failure reason, and expose Retry/follow-up. |
| `cancelled` | Show stopped state and expose Retry. |

## Migration Plan

### Phase 1: React/Vite Foundation

- Add React, React DOM, React Router, Tailwind v4, Radix dependencies used by selected async-code UI primitives, CodeMirror dependencies required by DiffViewer, and lucide-react.
- Port `components/ui/*`, status badges, and a Vela-adapted DiffViewer.
- Replace `src/main.ts` DOM manipulation with React routes:
  - `HomePage`
  - `TaskPage`
  - `TaskTopbar`
  - `Transcript`
  - `TaskInput`
  - `ReviewSidePanel`
  - `PermissionCard`
  - `ArtifactChain`
- Keep `VelaApiClient` as the only network boundary.

### Phase 2: Codex Web-like Task Page

- Render task snapshot as transcript-first UI.
- Implement closeable/resizable Diff/Logs side panel.
- Wire controls through Vela endpoints.
- Auto-open Diff panel on `diff_ready`, `verified`, `pr_ready`, and `pr_created`.
- Open Logs from runtime/status.
- Use polling as the first implementation fallback: load snapshot, POST action, refresh snapshot, and poll every 2 seconds during running stages.
- Keep the component model ready for SSE, but do not block the React migration on a live async runner.

### Phase 3: Live Execution Projection

- Add `useTaskStream(taskId)` using EventSource.
- Merge stream events into the task page without full reload.
- Show permission cards and execution/log updates as they arrive.
- Keep snapshot refresh as fallback after actions.

This phase depends on the backend moving from synchronous `/run` plus fixed sleep toward a real async job/event stream. Until then, EventSource can only be a progressive enhancement over polling.

### Phase 4: Polish And Observability

- Add loading, error toast, disabled states, and optimistic control states.
- Add log filtering/search if needed.
- Add stage timing/cost/token cards only after backend exposes stable fields.

## Test Gates

Each migration phase must keep these gates:

- `pnpm --filter @vela/web typecheck`
- `pnpm --filter @vela/web test`
- `pnpm run build`
- API boundary tests:
  - no frontend raw OpenCode server URL or session route
  - no frontend GitHub token storage
  - all controls call Vela endpoints
- UI tests:
  - home creates a task and navigates to `/tasks/:id`
  - task page renders transcript, controls, permissions, diff/log tabs, and PR action from Vela snapshot DTO
  - clarifying input routes to `/clarifications`
  - executing input routes to `/messages`
  - Stop routes to `/abort`
  - completed task opens Diff panel by default

## Retinue Review Notes

Retinue review of Vela's current web target completed and agreed with the main recommendation:

- The current shell lacks SSE, React state, resizable side panel, precise steering semantics, loading/error UX, and richer task-page controls.
- Vite React is sufficient; Next.js is unnecessary for P0/P1.
- Vela API-only boundary must remain hard.

The async-code-specific Retinue job stalled after reading several files, so this document relies on direct source inspection for async-code inventory.
