# OpenCode App Frontend Adoption Spike

Date: 2026-05-28

## Conclusion

OpenCode app is the strongest frontend baseline for Vela's task runtime. It is
not only a visual reference. The local OpenCode repo already contains a complete
Solid/Vite app shell, session timeline, review panel, terminal panel, question
and permission docks, SDK client, and SSE event reducer.

Vela should stop investing in a handcrafted React clone until this path is
proven or killed. The first proof should reuse OpenCode app as a shell, not
copy small UI fragments into the current frontend.

## Evidence

Local source inspected:

- `/home/raystorm/projects/opencode/packages/app/package.json`
  - `@opencode-ai/app`, MIT, Solid/Vite app package.
  - Exports `./src/index.ts`, `./src/desktop-menu.ts`, Vite config, and CSS.
- `/home/raystorm/projects/opencode/packages/app/src/index.ts`
  - Exports `AppBaseProviders` and `AppInterface`.
- `/home/raystorm/projects/opencode/packages/app/src/app.tsx`
  - `AppInterface` accepts `defaultServer`, optional `servers`, optional
    `router`, and `disableHealthCheck`.
  - Routes are `/`, `/:dir`, and `/:dir/session/:id?`.
- `/home/raystorm/projects/opencode/packages/app/src/entry.tsx`
  - Web entry creates a `Platform` and points at an OpenCode HTTP server.
- `/home/raystorm/projects/opencode/packages/desktop/src/renderer/index.tsx`
  - Desktop renderer also wraps `AppInterface`; desktop is not a separate UI
    architecture.
- `/home/raystorm/projects/opencode/packages/app/src/context/server-sdk.tsx`
  - Owns global SSE subscription, heartbeat, reconnect, batching, and event
    coalescing.
- `/home/raystorm/projects/opencode/packages/app/src/context/server-sync.tsx`
  and `/home/raystorm/projects/opencode/packages/app/src/context/directory-sync.ts`
  - Map server state into app stores for sessions, messages, diffs, todos,
    permissions, questions, and project data.
- `/home/raystorm/projects/opencode/packages/app/src/context/global-sync/event-reducer.ts`
  - Handles `session.diff`, `session.status`, `message.part.*`,
    `permission.*`, and `question.*`.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session.tsx`
  - Implements the left transcript and right review/context/file panel layout.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/message-timeline.tsx`
  and `message-timeline.data.ts`
  - Virtualized transcript and semantic row construction.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/review-tab.tsx`
  - Diff/review surface backed by `@opencode-ai/ui/session-review`.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/terminal-panel.tsx`
  and `/home/raystorm/projects/opencode/packages/app/src/context/terminal.tsx`
  - Workspace-scoped terminal tabs backed by OpenCode PTY APIs.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/composer/session-composer-region.tsx`
  - Composer dock that switches between questions, permissions, todos,
    followups, revert controls, and normal prompt input.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/composer/session-question-dock.tsx`
  and `session-permission-dock.tsx`
  - Mature blocking interaction surfaces for questions and permissions.
- `/home/raystorm/projects/opencode/LICENSE`
  - MIT license. Forking or vendoring requires keeping the copyright and
    license notice.

Retinue read-only cross-check reached the same result: the OpenCode frontend is
an integrated app shell with deep Solid context coupling. Pulling isolated
components into Vela's React app is the least attractive path.

## What This Changes

The previous Vela frontend assumption was:

```txt
Vela React app owns the whole task shell.
OpenCode is only a backend runtime.
Vela translates OpenCode events into its own handcrafted UI.
```

The corrected preferred assumption is:

```txt
OpenCode app owns the runtime shell.
Vela owns the delivery protocol, gate policy, artifacts, verifier, and PR
handoff around one OpenCode primary session.
One Vela task binds one worktree and one OpenCode primary session lineage.
Clarification, planning, execution, review, and steering all happen inside that
same session.
```

This is not "bare OpenCode". Vela still owns:

- task creation and worktree/session binding;
- skill/workflow packet injection;
- artifact gates for requirement, context, plan, execution contract, verify,
  PR handoff;
- lifecycle management for reused/local/embedded OpenCode server;
- audit and verifier results;
- product navigation between tasks and final artifacts.

The difference is that Vela should not reinvent the default runtime transcript,
planner chat, tool event mapping, shell panel, diff panel, question dock, or
permission dock unless the spike proves OpenCode app cannot be adapted.

## Integration Options

### Option A: Direct OpenCode App Shell POC

Use `@opencode-ai/app` as a sibling frontend shell or replacement active task
route. Vela creates/binds an OpenCode primary session immediately, then routes
the active task into the OpenCode app route for that directory/session.

This is the recommended first POC because it tests the largest assumption with
the least UI work.

Required backend shape:

- `POST /tasks` returns a Vela task id plus enough Vela-owned routing metadata
  to reach the bound OpenCode directory/session.
- Task creation creates or binds one OpenCode primary session before the user
  enters the active run route.
- Vela starts or reuses an OpenCode server through the existing server lifecycle
  abstraction.
- Vela stores raw OpenCode server/session/directory refs in backend bindings,
  not in user-editable frontend DTOs.
- The frontend gets a Vela route that resolves a task id to a shell target and
  opens the same-origin app route.

Risks:

- OpenCode app route uses base64-encoded local directories and OpenCode session
  ids.
- Vela-specific task list, artifact gates, and PR handoff are not native
  OpenCode screens.
- The app is Solid, while Vela web is currently React.

### Option B: Fork or Vendor OpenCode App

Fork or vendor the OpenCode app/ui/sdk packages and make Vela-specific shell
changes in that fork.

This is the production direction if Option A proves the runtime UI and we need
first-class Vela routing, shell mode, artifact gates, and branding. It
preserves the correct event model while allowing product changes.

Risks:

- Upstream drift must be managed deliberately.
- License notices must be preserved.
- Vela would carry a Solid frontend subproject or migrate the web shell around
  it.

### Option C: React Port of Selected Patterns

Keep the current Vela React app and port OpenCode patterns manually.

This should be the fallback, not the plan. It repeats the failure mode we have
seen: inventing a parallel event/workbench abstraction and slowly rediscovering
what OpenCode already solved.

Use this only if the OpenCode app cannot be run, forked, or vendored within the
competition timeline.

## Recommended POC

Timebox: 1 day.

1. Sync the local OpenCode fork to a known upstream commit or explicitly record
   the commit used for the spike.
2. Start an OpenCode server through Vela's server lifecycle path:
   reuse existing server, otherwise start a local server, otherwise start the
   project-provided embedded server.
3. Run OpenCode app locally and point it at that server.
4. Create a disposable Vela task/worktree and bind one OpenCode primary session.
5. Navigate immediately from Vela task creation into the OpenCode session route.
6. Send one L2 task through the bound session and observe:
   - user prompt in transcript;
   - assistant text;
   - tool events;
   - shell command and output;
   - file edits and diff review;
   - question/permission docks if triggered;
   - stop/steer composer behavior;
   - final summary and review panel.
7. Compare against the current Vela React route with screenshots and code
   deleted/kept.

The repo now has a narrow dev-only bridge for steps 3 to 6:

```bash
pnpm run dev:runtime -- \
  --repo /home/raystorm/projects/conduit-realworld-example-app \
  --web \
  --opencode-app /home/raystorm/projects/opencode \
  --opencode-app-port 5174
```

This command:

- reuses `VELA_OPENCODE_SERVER_URL` if reachable;
- starts a loopback OpenCode server if no server is reachable and a local or
  bundled `opencode` command exists;
- starts Vela API and Vela web;
- starts OpenCode app from the supplied OpenCode checkout;
- sets `VELA_EXPOSE_OPENCODE_SHELL=1` and `VELA_OPENCODE_APP_URL` only for the
  dev run.

The dev-only shell target is:

```txt
GET /api/tasks/:id/opencode-shell
```

It is disabled by default and returns 404 unless
`VELA_EXPOSE_OPENCODE_SHELL=1`. When enabled, it maps the Vela task runtime
binding to OpenCode app's route shape:

```txt
/{base64url(worktreePath)}/session/{opencodeSessionId}
```

If execution has not created the OpenCode session yet, the route falls back to:

```txt
/{base64url(worktreePath)}/session
```

This endpoint exists to prove the OpenCode app shell path without changing the
default Vela public DTOs. Raw OpenCode refs remain absent from normal task
snapshot/log/diff endpoints.

Pass criteria:

- OpenCode app can display the live runtime without Vela raw-log translation.
- User can steer/stop from the task view.
- File edits appear in the review/diff surface.
- Questions and permissions are native blocking controls.
- The Vela-specific additions are limited to task routing, server binding, and
  artifact/PR gates.

Fail criteria:

- The app cannot be pointed at a Vela-managed OpenCode server.
- Directory/session routing cannot be safely hidden behind Vela task ids.
- Vela would need to rewrite most of the timeline, diff, terminal, and docks.
- The Solid/Bun/vendor cost exceeds simply using another mature web agent
  frontend.

## Product Boundary

Do not leak OpenCode provider internals as Vela product state. Direct app reuse
does not mean every Vela API starts accepting OpenCode ids from the browser.

The safe boundary is:

```txt
Vela task id
  -> backend runtime binding
  -> OpenCode server/directory/session
  -> same-origin OpenCode app shell route
```

Raw OpenCode refs are allowed inside the OpenCode app shell because that shell
is OpenCode-native. They should not become Vela's public task API.

## Decision

Proceed with fork/vendor OpenCode app shell as the product runtime frontend
baseline.

The product route is same-origin full-page shell, not iframe-first embedding.
Iframe remains acceptable only as a dev POC or emergency fallback.

One Vela task must stay attached to one OpenCode primary session lineage from
clarification through planning, execution, review, steering, verification, and
PR handoff. Vela gates project state into the shell and may pause/release the
session, but they must not create a separate Vela planner runtime.
