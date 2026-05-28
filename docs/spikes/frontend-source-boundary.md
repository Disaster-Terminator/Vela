# Frontend Source Boundary

Vela Web is a Vela-owned Codex Web-like shell. Codex Web HTML and screenshots are product references for layout, density, motion, and interaction semantics; they are not source code or asset sources.

This boundary applies to Codex Web and proprietary/non-source references. It
does not prohibit reusing compatible open-source agent frontends.

The strongest current candidate is the MIT-licensed OpenCode app shell. See
`docs/spikes/opencode-app-frontend-adoption.md`. If Vela adopts that path,
OpenCode app code should be treated as an OSS dependency/fork/vendor with its
license notice preserved, not as a screenshot-derived clone.

The frontend may use public OSS primitives and libraries where they reduce implementation risk:

- React and Vite for the app shell.
- Radix / shadcn-style primitives for accessible controls.
- lucide-react for icons.
- CodeMirror merge / diff APIs for the review panel.
- A public resizable-panel primitive if the task-page side panel needs it.
- OpenCode app/ui/sdk packages if the replacement spike proves they can carry
  Vela's runtime shell.

Vela owns these product surfaces:

- Home composer and recent-task overview.
- Task/workflow creation and navigation.
- Artifact gates, verifier results, and PR handoff.
- Vela API control surface and backend runtime binding.
- Any task transcript, steering input, permissions, diff, terminal, or review
  surfaces that remain outside an adopted OpenCode app shell.
- PR entry points and task-stage presentation.

Vela product APIs must not accept raw OpenCode session ids, permission ids, or
directories from user-editable frontend state. If an OpenCode-native app shell
is embedded or vendored, it may speak OpenCode's SDK protocol within that shell;
Vela still resolves task ids to runtime bindings on the backend.

Existing task-page code is a prototype shell until it is reviewed against the Codex Web reference. It should not be treated as a completed product surface merely because the route exists.
