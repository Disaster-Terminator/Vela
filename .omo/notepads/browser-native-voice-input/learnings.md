# Learnings

## 2026-05-24 Task: start-work
- Plan file: `.omo/plans/browser-native-voice-input.md`.
- Target frontend package: `apps/web`.
- Composer implementation is concentrated in `apps/web/src/runConsole.tsx`.
- HomePage has existing `requirementRef`, `composerExpanded`, submit/resize/Enter behavior, and no-op Mic button.
- TaskInput currently calls `event.currentTarget.reset()` after `onMessage`; voice work must remove/constrain unconditional reset.
- Existing tests are Vitest/static rendering; Playwright is being added by plan.
- Direct searches found no existing Web Speech/Web Audio implementation in `apps/web/src`.

- Added Playwright harness to `apps/web` with Chromium-only config, webServer pointing at the Vite dev server, and evidence output routed under `.omo/evidence`.
- `apps/web` now has an `e2e` script for `playwright test`; no spec file was created in this task.
- Task 3 completed: added InlineWaveform UI rendering 12 bars properly, fixed size and no layout shifts.
