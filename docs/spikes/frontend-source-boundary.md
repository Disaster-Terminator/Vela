# Frontend Source Boundary

Vela Web is a Vela-owned Codex Web-like shell. Codex Web HTML and screenshots are product references for layout, density, motion, and interaction semantics; they are not source code or asset sources.

The frontend may use public OSS primitives and libraries where they reduce implementation risk:

- React and Vite for the app shell.
- Radix / shadcn-style primitives for accessible controls.
- lucide-react for icons.
- CodeMirror merge / diff APIs for the review panel.
- A public resizable-panel primitive if the task-page side panel needs it.

Vela owns these product surfaces:

- Home composer and recent-task overview.
- Task transcript and bottom steering / stop input.
- Permission cards and Vela API control surface.
- Diff / Logs review panel behavior.
- PR entry points and task-stage presentation.

The frontend must not import backend runtime SDKs, hold GitHub tokens, call OpenCode directly, or expose provider/session internals as product state. The browser talks only to Vela API endpoints.

Existing task-page code is a prototype shell until it is reviewed against the Codex Web reference. It should not be treated as a completed product surface merely because the route exists.
