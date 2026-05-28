# Agent frontend baseline research

Date: 2026-05-28

## Position

Vela should stop expanding the current handcrafted agent frontend until a
mature baseline has been tested against real Vela/OpenCode events. The next
frontend move should be a replacement spike, not another polish pass.

The goal is not originality. The goal is to reach the baseline of a mature
coding-agent shell: task creation, immediate navigation into the run, readable
streaming transcript, natural tool summaries, shell output, edit/diff review,
blocking questions/permissions, stop/steer controls, and final artifact/PR
review.

## Candidate ranking

### 1. OpenCode app / UI packages

Fit: highest for the OpenCode runtime path.

Local evidence:

- `/home/raystorm/projects/opencode/packages/app/package.json` is the real
  Solid/Vite application package, not the Astro docs site in
  `/home/raystorm/projects/opencode/packages/web`.
- It already has session timeline, review, terminal, permission, question, and
  UI packages: `@opencode-ai/ui/message-part`, `@opencode-ai/ui/diff-changes`,
  `@opencode-ai/ui/session-review`, `@opencode-ai/ui/dock-prompt`,
  `ghostty-web`, `virtua`, and `diff`.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/message-timeline.tsx`
  groups messages, tool parts, nested scroll regions, and summary diffs.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/review-tab.tsx`
  delegates real review rendering to `SessionReview`.
- `/home/raystorm/projects/opencode/packages/app/src/pages/session/composer/session-permission-dock.tsx`
  treats permission as a docked blocking prompt with scoped actions.

Pros:

- Runtime-native semantics: less impedance mismatch than inventing Vela event
  cards around OpenCode parts.
- Already solves several bugs Vela keeps rediscovering: local scroll inside
  blocks, diff summary rows, permission docks, virtualized timeline, session
  review surface.
- MIT license in the local package.

Gaps:

- Solid stack differs from Vela's React stack.
- Product model is OpenCode session-first, while Vela still wants PM-to-PR task
  orchestration and Conduit-specific workflow gates.
- Borrowing individual components may be harder than adapting the app shell or
  copying patterns.

Recommended use:

- Treat this as the first baseline to run and screenshot locally.
- If it can be embedded or forked around Vela's task route faster than fixing
  current React code, stop current frontend work and pivot.

### 2. OpenHands Agent Canvas / OpenHands GUI

Fit: strongest full coding-agent web product reference.

External evidence:

- OpenHands describes a Local GUI with a REST API and React SPA, familiar to
  Devin/Jules users.
- OpenHands Web GUI is positioned for planning, running, monitoring execution,
  and reviewing results.
- OpenHands is MIT except its enterprise directory.

Local evidence:

- `/home/raystorm/projects/agent-canvas/package.json` is a published MIT React
  package: `@openhands/agent-canvas`.
- It exports component groups for `conversation`, `files`, `terminal`,
  `browser`, `settings`, and `sidebar`.
- It uses Monaco, xterm, React Router, TanStack Query, socket.io, and has
  snapshot/live E2E scripts.
- `/home/raystorm/projects/agent-canvas/src/components/conversation-events/chat/event-content-helpers/get-event-content.tsx`
  maps agent actions/observations into human-readable events instead of raw
  JSON.
- `/home/raystorm/projects/agent-canvas/src/components/features/diff-viewer/file-diff-viewer.tsx`
  uses Monaco DiffEditor with a dark diff theme and old/diff/new modes.

Pros:

- Closest shape to a web coding-agent product: conversation, terminal, file
  view, diff view, status, and task event mapping.
- Component exports mean Vela may not need to fork the whole app.
- React stack is closer to Vela than OpenCode's Solid app.

Gaps:

- Built around OpenHands event schemas, not OpenCode parts.
- The UI vocabulary and backend assumptions may be heavier than Vela needs.
- Requires a real adapter spike to prove whether OpenCode/Vela events can map
  cleanly.

Recommended use:

- Use as the React coding-agent component baseline.
- Spike with a static fixture first: Vela task events -> Agent Canvas event
  renderer and diff/file/terminal panes.

### 3. assistant-ui

Fit: best composable chat/thread primitive if Vela keeps its own product shell.

Evidence:

- assistant-ui provides composable primitives (`Thread`, `Message`,
  `Composer`, `ThreadList`, `ActionBar`) plus production chat UX such as
  streaming, auto-scroll, markdown, code highlighting, attachments,
  accessibility, and keyboard shortcuts.
- It supports generative UI, tool-call rendering, inline human approvals, and
  custom runtimes.
- Current docs include runtime adapters for Vercel AI SDK, LangGraph, AG-UI,
  A2A, Google ADK, and OpenCode.

Pros:

- Avoids rebuilding the transcript/composer layer.
- React-native and likely lower migration cost than OpenCode Solid.
- OpenCode runtime adapter is strategically important for Vela.

Gaps:

- It is an agent chat framework, not a full coding-agent workbench.
- Diff review, repo files, PR artifacts, and task lifecycle still need Vela
  product code or another component library.

Recommended use:

- Use for the thread/composer/tool-call layer if Vela keeps its React app.
- Do not use it alone as the full replacement baseline.

### 4. AG-UI / CopilotKit

Fit: best event-protocol reference, not a complete coding-agent frontend.

Evidence:

- AG-UI defines event streams for text messages, thinking, tool calls, tool
  results, state snapshots/deltas, lifecycle, and errors.
- CopilotKit positions itself as a frontend stack for agents with AG-UI,
  generative UI, shared state, and human-in-the-loop workflows.

Pros:

- Helps fix Vela's current wrong abstraction: the frontend should consume a
  semantic event protocol, not raw OpenCode logs or internal Vela statuses.
- Good candidate for a Vela `AgentEvent` compatibility layer.

Gaps:

- Generic agent protocol. It does not decide what a coding-agent shell should
  do with file diffs, worktrees, PRs, and shell transcripts.
- Adopting the protocol still requires mapping OpenCode parts and Vela task
  state.

Recommended use:

- Use as the backend/frontend event vocabulary reference.
- Consider emitting an AG-UI-like normalized stream from Vela core even if the
  UI uses assistant-ui or Agent Canvas.

### 5. LangGraph Agent Chat UI / Vercel AI SDK Elements

Fit: useful reference/components, lower fit for Vela's coding-agent workbench.

Evidence:

- LangGraph Agent Chat UI provides streaming chat, thread management,
  multimodal input, HITL approval workflows, artifact side panels, and tool
  call rendering.
- AI SDK Elements provides production-ready React components for conversation,
  message rendering, prompt input, reasoning, tool displays, markdown, and
  auto-scroll.

Pros:

- Mature patterns for chat, artifacts, HITL, and stream rendering.
- Good if Vela pivots to a LangGraph-style backend, or wants isolated
  component ideas.

Gaps:

- Neither is a coding-agent shell with repo diff/terminal/worktree/PR review as
  the core workflow.
- LangGraph UI creates a new backend contract; AI SDK Elements is component
  primitives, not runtime workflow.

Recommended use:

- Reference only unless assistant-ui/OpenCode/Agent Canvas fail the spike.

## Explicit non-fit

Open WebUI is mature, but it is primarily a model/chat frontend. It is not a
good baseline for Vela's coding-agent task lifecycle, file diffs, shell output,
PR workflow, or OpenCode server integration.

The OMO web project in `/home/raystorm/projects/oh-my-openagent/web` is a
marketing/docs Next app, not an agent task execution UI. OMO remains useful for
workflow concepts, not frontend component adoption.

OpenClaw is useful for one architectural idea: shared semantic presentation
contracts should describe intent once and let renderers choose the native shape.
Its `docs/plugins/message-presentation.md` is a good reminder not to leak
provider-native or raw runtime fields through the public UI contract. It is not
a direct Vela coding-agent frontend replacement.

## Recommended next spike

Timebox: 1 to 2 working days.

1. Run the OpenCode app and Agent Canvas locally against real or fixture data.
   Capture desktop and mobile screenshots for the same Vela task shape:
   requirement -> clarification -> plan/approval -> tool/shell/edit/diff ->
   final review.
2. Build a static adapter fixture, not a production integration:
   Vela/OpenCode event stream -> candidate UI event model.
3. Test three surfaces only:
   transcript/composer, runtime event/tool rendering, and diff/artifact review.
4. Compare code deleted vs code added. If the candidate still requires
   recreating Vela's current abstractions, kill it.

## Kill criteria for the current frontend

Replace the current handcrafted frontend if any candidate can satisfy all of
these in the spike:

- Immediate navigation from task creation into task view.
- Streaming agent transcript with no raw prompt leakage.
- Tool calls rendered as human actions: read/edit/search/shell, target path,
  concise status, optional expandable details.
- Shell output visible inside the relevant operation block.
- File edits produce visible diff review with dark theme and red/green
  highlighting.
- Permissions/questions render as blocking controls, not log cards.
- Stop/send behavior is unified in the composer.
- Completion moves raw operational detail into review/log surfaces without
  losing diff/artifact visibility.
- The implementation deletes more fragile custom UI/event-mapping code than it
  adds.

Keep Vela's current frontend only if the spike proves that all mature baselines
force an equal or larger custom event/workbench layer.

## Current recommendation

Do not start a broad rewrite yet. Start with a replacement spike:

- Primary path: OpenCode app/UI baseline, because Vela already depends on
  OpenCode server semantics.
- Parallel React path: Agent Canvas, because it already packages conversation,
  terminal, files, and diff surfaces.
- Fallback component path: assistant-ui for transcript/composer plus AG-UI-like
  normalized event stream from Vela core.

## 2026-05-28 OpenCode App Update

Follow-up source review moved OpenCode app from "candidate to compare" to the
recommended first POC. The app package exports `AppBaseProviders` and
`AppInterface`, desktop also wraps that same app, and the source already owns
the runtime surfaces Vela has been trying to rebuild: session timeline, event
coalescing, directory/session sync, diff review, terminal tabs, questions,
permissions, todos, and composer docking.

The next frontend spike should therefore test direct OpenCode app shell
adoption before any more current React task-page polish. The detailed adoption
plan is in `docs/spikes/opencode-app-frontend-adoption.md`.

If either OpenCode app or Agent Canvas clears the spike, Vela should pivot to
that baseline instead of continuing the self-built frontend.

## Sources

- OpenHands repository: https://github.com/OpenHands/OpenHands
- OpenHands Web GUI product page: https://www.openhands.dev/product/gui
- OpenCode app local source: `/home/raystorm/projects/opencode/packages/app`
- Agent Canvas local source: `/home/raystorm/projects/agent-canvas`
- assistant-ui repository/docs: https://github.com/assistant-ui/assistant-ui
- AG-UI protocol repository: https://github.com/ag-ui-protocol/ag-ui
- CopilotKit repository: https://github.com/CopilotKit/CopilotKit
- LangGraph Agent Chat UI: https://github.com/langchain-ai/agent-chat-ui
- AI SDK Elements: https://vercel.com/academy/ai-sdk/ai-elements
- OpenClaw message presentation reference:
  `/home/raystorm/projects/openclaw/docs/plugins/message-presentation.md`
