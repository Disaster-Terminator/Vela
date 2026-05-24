# Issues

## 2026-05-24 Task: start-work
- External research for Web Speech and Playwright mocking is running in background librarian agents. Do not duplicate those searches; collect results before tasks that depend on detailed docs/examples if needed.
- Attempted `bd create` for feature tracking, but beads database is not initialized (`issue_prefix config is missing`). Granular work tracking is recorded in `.omo/notepads/browser-native-voice-input/task-breakdown.md` and plan checkboxes until beads is initialized.

- No spec files exist yet, so `pnpm --filter @vela/web e2e -- --list` will only become meaningful after Task 6 adds `apps/web/e2e/voice-input.spec.ts`.
- Task 3 finished without notable issues.
