# Browser Native Voice Input

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` or `superpowers:executing-plans` to implement this plan task-by-task.

## TL;DR
> **Summary**: Add browser-native Mandarin dictation to both Vela composers using Web Speech API and local Web Audio waveform visualization. Preserve manual input, attachments, focus, expansion, layout, and send semantics.
> **Deliverables**: shared voice controller, InlineWaveform UI, HomePage + TaskInput wiring, Playwright browser tests.
> **Effort**: Medium
> **Parallel**: YES - 3 waves
> **Critical Path**: Task 1 → Tasks 4/5 → Task 7 → Final Verification

## Context

### Original Request
Implement a Vela frontend “浏览器原生语音输入” add-on. Use `window.SpeechRecognition || window.webkitSpeechRecognition`, `zh-CN`, continuous recognition, interim results, and local Web Audio waveform. Do not use backend ASR, external speech APIs/providers, or API keys. Users must still manually send.

### Interview Summary
- Cover both existing composers: `HomePage` creation composer and `TaskInput` conversation composer.
- Add Playwright for browser-level tests.
- Unsupported copy must be: `当前浏览器不支持网页内语音识别，可继续手动输入或使用系统语音输入`.
- Positive browser tests should mock SpeechRecognition/getUserMedia/AudioContext in Chromium; runtime feature detection handles real browsers.

### Metis Review (gaps addressed)
- Added cleanup requirements for recognition, media tracks, audio context, and animation frames.
- Added edge cases for unsupported browser, permission denial, early recognition errors, unexpected `onend`, empty/multiple final results, submit while listening, and unmount during recording.
- Added guardrails against backend ASR, provider abstractions, settings UI, broad composer redesign, and auto-send.

## Work Objectives

### Core Objective
Enable in-page speech-to-text in supported browsers while keeping Vela composer behavior non-destructive and manually submitted.

### Deliverables
- Create `apps/web/src/browserVoiceInput.ts` for types, helpers, and hook/controller.
- Create `apps/web/src/components/InlineWaveform.tsx`.
- Modify `apps/web/src/runConsole.tsx` to use explicit draft/selection state and wire voice controls into both composers.
- Modify `apps/web/src/styles.css` for stable active mic/waveform/error styling.
- Add `apps/web/playwright.config.ts` and `apps/web/e2e/voice-input.spec.ts`.
- Modify `apps/web/package.json` to include Playwright dependency and script.

### Definition of Done (verifiable conditions with commands)
- `pnpm --filter @vela/web test` passes.
- `pnpm --filter @vela/web typecheck` passes.
- `pnpm --filter @vela/web build` passes.
- `pnpm --filter @vela/web e2e` passes.
- Evidence files exist under `.omo/evidence/` for task QA scenarios.

### Must Have
- VoiceState values: `idle`, `checking_support`, `requesting_permission`, `listening`, `stopping`, `unsupported`, `error`.
- ComposerState independently tracks `draftText`, attachments if present/added later, selection, focus, expansion.
- Mic click captures textarea selection and creates `VoiceInsertion` using `beforeText = draftText.slice(0, selection.start)` and `afterText = draftText.slice(selection.end)`.
- Recording display text is `beforeText + finalText + interimText + afterText`.
- Final transcript merges into `draftText`; interim transcript never permanently writes to `draftText`.
- Escape cancels recording; clicking active mic stops recording.
- All voice statuses and controls have `aria-label`.

### Must NOT Have
- No backend ASR, no ASR provider, no external speech API, no API key/env var.
- No auto-submit.
- No primary Win+H/system-dictation UI; unsupported fallback uses only required lightweight copy.
- No voice-flow `form.reset()`, `setDraftText("")`, `setAttachments([])`, `setIsExpanded(false)`, composer key changes, or composer DOM remounts.
- No composer layout redesign; optional overlay, if ever added, must be fixed/portal and not participate in composer grid.

## Verification Strategy
> ZERO HUMAN INTERVENTION - all verification is agent-executed.
- Test decision: Playwright E2E + existing Vitest.
- QA policy: Every task has agent-executed happy and failure/edge scenarios.
- Evidence: `.omo/evidence/task-{N}-{slug}.{ext}`.

## Execution Strategy

### Parallel Execution Waves
Wave 1: Tasks 1, 2, 3.
Wave 2: Tasks 4, 5, 6.
Wave 3: Tasks 7, 8.

### Dependency Matrix (full, all tasks)
- Task 1 blocks Tasks 4, 5, 6, 7.
- Task 2 blocks Task 6.
- Task 3 blocks Tasks 4 and 5.
- Tasks 4 and 5 block Task 7.
- Tasks 4, 5, 6, and 7 block Task 8.

### Agent Dispatch Summary (wave → task count → categories)
- Wave 1 → 3 tasks → `unspecified-high`, `quick`, `visual-engineering`.
- Wave 2 → 3 tasks → `unspecified-high`, `visual-engineering`.
- Wave 3 → 2 tasks → `unspecified-high`, `quick`.

## TODOs
> Implementation + Test = ONE task. Never separate.
> EVERY task MUST have: Agent Profile + Parallelization + QA Scenarios.

- [x] 1. Create shared browser voice input controller

  **What to do**: Create `apps/web/src/browserVoiceInput.ts` with exported `VoiceStatus`, `ComposerSelection`, `VoiceInsertion`, `ComposerState`, `VoiceState`, `getSpeechRecognitionConstructor`, `createVoiceInsertion`, `voiceDisplayText`, `commitVoiceFinal`, and `useBrowserVoiceInput`. The hook must configure SpeechRecognition exactly with `lang = "zh-CN"`, `continuous = true`, `interimResults = true`; request `getUserMedia({ audio: true })`; build `AudioContext + AnalyserNode`; sample 12 normalized waveform bars; append multiple final results; keep interim text visual-only; expose `startVoice`, `stopVoice`, `cancelVoice`; cleanup recognition, tracks, audio context, and animation frames on stop/error/unmount.
  **Must NOT do**: No backend imports, no `fetch`, no provider abstraction, no attachment ownership.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: browser API state machine and cleanup are failure-prone.
  - Skills: [`test-driven-development`] - helper behavior should be test-first.
  - Omitted: [`fullstack-dev`] - no backend/API work.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: [4, 5, 6, 7] | Blocked By: []

  **References**:
  - Pattern: `apps/web/src/runConsole.tsx:22` - React hook import style.
  - Test: `apps/web/tests/run-console.test.tsx:38-48` - existing pure function test pattern.
  - External: MDN Web Speech API `SpeechRecognition`.
  - External: MDN Web Audio API `AnalyserNode`.

  **Acceptance Criteria**:
  - [ ] `pnpm --filter @vela/web test -- browser-voice-input` passes, or appended helper tests pass through `pnpm --filter @vela/web test -- run-console`.
  - [ ] `browserVoiceInput.ts` contains no `fetch(`, `/api/`, `OPENAI`, `doubao`, `volc`, or `ASR`.
  - [ ] Helper test constructs `const insertion = createVoiceInsertion("给文章详情页加", { start: 7, end: 7 }); insertion.finalText = "字数统计和预计阅读时间";` and verifies `commitVoiceFinal(insertion)` yields `给文章详情页加字数统计和预计阅读时间`.

  **QA Scenarios**:
  ```
  Scenario: Cursor insertion helper
    Tool: Bash
    Steps: Run `pnpm --filter @vela/web test -- browser-voice-input`.
    Expected: Test passes for before/final/interim/after display and final commit behavior.
    Evidence: .omo/evidence/task-1-helper-test.txt

  Scenario: Unsupported constructor helper
    Tool: Bash
    Steps: Run same test with mocked window missing both SpeechRecognition constructors.
    Expected: Helper returns null without throwing.
    Evidence: .omo/evidence/task-1-unsupported-helper.txt
  ```

  **Commit**: YES | Message: `feat(web): add browser voice input controller` | Files: [`apps/web/src/browserVoiceInput.ts`, `apps/web/tests/browser-voice-input.test.ts`]

- [x] 2. Add Playwright infrastructure

  **What to do**: Modify `apps/web/package.json` to add dev dependency `@playwright/test` and script `"e2e": "playwright test"`. Create `apps/web/playwright.config.ts` with `testDir: "./e2e"`, `webServer.command: "pnpm --filter @vela/web dev"`, `webServer.url: "http://127.0.0.1:5173"`, `reuseExistingServer: !process.env.CI`, Chromium project only, screenshots/traces on failure, and output under `../../.omo/evidence/playwright-results` or equivalent inside repo evidence. Do not add root CI until requested.
  **Must NOT do**: Do not add Cypress/Selenium; do not require real microphone hardware in tests.

  **Recommended Agent Profile**:
  - Category: `quick` - Reason: package/config setup is bounded.
  - Skills: [] - No special skill needed.
  - Omitted: [`playwright`] - Not necessary unless using browser manually; this task only writes config.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: [6] | Blocked By: []

  **References**:
  - Pattern: `apps/web/package.json:6-10` - existing scripts.
  - Pattern: `README.md` frontend dev command: `pnpm --filter @vela/web dev`.

  **Acceptance Criteria**:
  - [ ] `pnpm --filter @vela/web exec playwright --version` prints a version after install.
  - [ ] `pnpm --filter @vela/web e2e -- --list` lists specs once Task 6 adds them.

  **QA Scenarios**:
  ```
  Scenario: Playwright lists tests without starting real ASR
    Tool: Bash
    Steps: Run `pnpm --filter @vela/web e2e -- --list` after Task 6.
    Expected: Command lists `voice-input.spec.ts` tests.
    Evidence: .omo/evidence/task-2-playwright-list.txt

  Scenario: No non-Playwright browser framework added
    Tool: Bash
    Steps: Inspect package changes with `git diff -- apps/web/package.json apps/web/playwright.config.ts`.
    Expected: Diff contains `@playwright/test` only; no Cypress/Selenium dependency.
    Evidence: .omo/evidence/task-2-package-diff.txt
  ```

  **Commit**: YES | Message: `test(web): add playwright voice input harness` | Files: [`apps/web/package.json`, `apps/web/playwright.config.ts`, `pnpm-lock.yaml`]

- [x] 3. Add stable InlineWaveform UI primitives

  **What to do**: Create `apps/web/src/components/InlineWaveform.tsx`. Props: `levels: number[]`, `active: boolean`, `label: string`. Render a compact `<span className="inline-waveform" aria-label={label} data-active={active ? "true" : "false"}>` with 12 bars using CSS custom property `--level`. Modify `apps/web/src/styles.css` to add `.inline-waveform`, `.inline-waveform-bar`, `.composer-icon-button[data-voice-active="true"]`, `.voice-status-message`, and `.task-input-voice-actions`. Keep dimensions fixed so composer grid columns do not shift.
  **Must NOT do**: Do not add overlay inside composer grid; do not animate layout-affecting width/height.

  **Recommended Agent Profile**:
  - Category: `visual-engineering` - Reason: small UI but strict layout stability.
  - Skills: [] - Existing CSS patterns are enough.
  - Omitted: [`frontend-dev`] - no premium/marketing UI needed.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: [4, 5] | Blocked By: []

  **References**:
  - Pattern: `apps/web/src/styles.css:365-401` - composer quick action/icon button sizing.
  - Pattern: `apps/web/src/styles.css:741-752` - task input grid.
  - Pattern: `apps/web/src/runConsole.tsx:181-195` - home composer action cluster.

  **Acceptance Criteria**:
  - [ ] Existing test `keeps home composer icon controls on a shared button box for visual alignment` still passes.
  - [ ] Static CSS check confirms `.inline-waveform` has fixed width and does not change `.home-task-form` grid rows/columns.

  **QA Scenarios**:
  ```
  Scenario: Waveform renders accessible bars
    Tool: Bash
    Steps: Add/extend static markup test and run `pnpm --filter @vela/web test -- run-console`.
    Expected: Markup includes `aria-label` for waveform and 12 bar elements.
    Evidence: .omo/evidence/task-3-waveform-static.txt

  Scenario: Composer icon dimensions preserved
    Tool: Bash
    Steps: Run existing CSS assertion test.
    Expected: `.composer-icon-button` remains 36px by 36px with centered content.
    Evidence: .omo/evidence/task-3-icon-css.txt
  ```

  **Commit**: YES | Message: `feat(web): add inline voice waveform UI` | Files: [`apps/web/src/components/InlineWaveform.tsx`, `apps/web/src/styles.css`, `apps/web/tests/run-console.test.tsx`]

- [x] 4. Wire voice input into HomePage composer

  **What to do**: In `apps/web/src/runConsole.tsx`, convert `HomePage` requirement textarea from uncontrolled to explicit `draftText` state while preserving `requirementRef`, `composerExpanded`, resize, Enter submit, focus/blur collapse, and submit error behavior. Add `selection` state updated on `onSelect`, `onKeyUp`, `onClick`, `onFocus`, and before mic start. Use `useBrowserVoiceInput` with `requirementRef`. Textarea `value` should be `voiceDisplayText(insertion) ?? draftText`; `onChange` updates `draftText` only when voice status is not using interim display, or cancels interim before manual edit. Mic button at `runConsole.tsx:181-184` becomes active/stop toggle with aria-labels for each VoiceStatus. Render `InlineWaveform` next to the mic within `.composer-quick-actions`. Render unsupported/error message in existing non-layout-disruptive error area below the form, using required copy for unsupported.
  **Must NOT do**: Do not clear draft on unsupported/error/permission denial; do not collapse expanded composer during voice errors; do not submit after final result.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: refactor uncontrolled form to controlled state without behavior regression.
  - Skills: [`test-driven-development`] - Preserve existing composer tests and add new static checks.
  - Omitted: [`fullstack-dev`] - no API changes.

  **Parallelization**: Can Parallel: YES | Wave 2 | Blocks: [7, 8] | Blocked By: [1, 3]

  **References**:
  - Pattern: `apps/web/src/runConsole.tsx:69-75` - current HomePage state/ref declarations.
  - Pattern: `apps/web/src/runConsole.tsx:91-108` - current submit behavior.
  - Pattern: `apps/web/src/runConsole.tsx:110-125` - resize and Enter behavior.
  - Pattern: `apps/web/src/runConsole.tsx:131-137` - collapse-on-blur logic to preserve.
  - Pattern: `apps/web/src/runConsole.tsx:172-184` - textarea and mic placeholder.

  **Acceptance Criteria**:
  - [ ] Existing HomePage static tests still pass.
  - [ ] HomePage submit uses `draftText.trim()` and only clears/redirects according to existing parent flow; voice does not call form reset.
  - [ ] Unsupported path focuses textarea and displays required copy without clearing text.

  **QA Scenarios**:
  ```
  Scenario: HomePage appends final transcript at cursor
    Tool: Playwright
    Steps: Mock SpeechRecognition final result `字数统计和预计阅读时间`; type `给文章详情页加`; place cursor at end; click `Voice input`; emit final result; stop.
    Expected: Home textarea value is `给文章详情页加字数统计和预计阅读时间`; no submit request fired.
    Evidence: .omo/evidence/task-4-home-final.png

  Scenario: HomePage unsupported is non-destructive
    Tool: Playwright
    Steps: Remove both SpeechRecognition constructors; type `已有文字`; click mic.
    Expected: Required unsupported copy visible; textarea still `已有文字`; composer remains expanded and focused.
    Evidence: .omo/evidence/task-4-home-unsupported.png
  ```

  **Commit**: YES | Message: `feat(web): enable voice input on home composer` | Files: [`apps/web/src/runConsole.tsx`, `apps/web/src/styles.css`, `apps/web/tests/run-console.test.tsx`]

- [x] 5. Wire voice input into TaskInput composer

  **What to do**: In `TaskInput` at `apps/web/src/runConsole.tsx:524-574`, add `messageRef`, `draftText`, selection state, focus state, and `useBrowserVoiceInput`. Convert `<Textarea name="message" ... />` to controlled value `voiceDisplayText(insertion) ?? draftText`. Add a mic button + `InlineWaveform` in a stable action cell before Send, using a wrapper such as `.task-input-voice-actions` so grid remains `textarea | stop? | voice/send` or explicitly update grid with fixed-width action cluster. Change submit to `async` if needed: prevent default, stop/cancel voice if listening, call `onMessage?.(draftText.trim(), model.task.stage)`, and clear `draftText` only after `onMessage` resolves successfully. Remove or constrain `event.currentTarget.reset()` so it is not used in voice flow and cannot clear failed submissions.
  **Must NOT do**: Do not clear draft on failed `onMessage`; do not auto-send on final transcript; do not move Stop/Send unexpectedly.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: current `form.reset()` must be safely replaced.
  - Skills: [`test-driven-development`] - Existing static TaskPage tests must remain green.
  - Omitted: [`fullstack-dev`] - no endpoint changes.

  **Parallelization**: Can Parallel: YES | Wave 2 | Blocks: [7, 8] | Blocked By: [1, 3]

  **References**:
  - Pattern: `apps/web/src/runConsole.tsx:535-541` - current submit/reset logic that must be constrained.
  - Pattern: `apps/web/src/runConsole.tsx:545-572` - current task input layout.
  - Pattern: `apps/web/src/styles.css:741-752` - sticky task input grid.
  - Test: `apps/web/tests/run-console.test.tsx:108-128` - task input endpoint/static rendering expectations.

  **Acceptance Criteria**:
  - [ ] `TaskInput` no longer uses unconditional `event.currentTarget.reset()`.
  - [ ] Existing TaskPage static tests still pass.
  - [ ] Send cleanup occurs only after successful `onMessage` resolution.

  **QA Scenarios**:
  ```
  Scenario: TaskInput inserts final transcript and does not auto-send
    Tool: Playwright
    Steps: Open task page fixture, type `给文章详情页加`, click mic, emit final `字数统计和预计阅读时间`.
    Expected: Task input value is combined text; no message POST occurs until Send is clicked.
    Evidence: .omo/evidence/task-5-taskinput-final.png

  Scenario: Permission denial preserves typed text
    Tool: Playwright
    Steps: Mock `getUserMedia` rejection; type `已有文字`; click mic.
    Expected: Voice error visible; input remains `已有文字`; Send remains usable.
    Evidence: .omo/evidence/task-5-taskinput-permission-denied.png
  ```

  **Commit**: YES | Message: `feat(web): enable voice input on task composer` | Files: [`apps/web/src/runConsole.tsx`, `apps/web/src/styles.css`, `apps/web/tests/run-console.test.tsx`]

- [x] 6. Implement Playwright voice input specs and browser mocks

  **What to do**: Create `apps/web/e2e/voice-input.spec.ts`. Use `page.addInitScript` to install mocks before app load:
  - Mock class `MockSpeechRecognition` with static registry so tests can emit `onstart`, `onresult`, `onerror`, and `onend`.
  - Set both `window.SpeechRecognition` and `window.webkitSpeechRecognition` unless testing unsupported.
  - Mock `navigator.mediaDevices.getUserMedia` to resolve a fake stream with tracks whose `stop()` calls are observable; for denial tests reject with `NotAllowedError`.
  - Mock `window.AudioContext`/`webkitAudioContext` with fake analyser returning changing values to drive waveform.
  - Intercept network requests for create/send endpoints so tests can assert no auto-submit occurred.
  Cover both HomePage and TaskInput. For HomePage, route `GET /api/tasks` to `{ "tasks": [] }` and navigate to `/`. For TaskInput, route `GET /api/tasks/voice-fixture/snapshot` with a deterministic `TaskSnapshotDto`: task `{ id: "voice-fixture", title: "Voice fixture", stage: "executing", createdAt: "2026-05-24T00:00:00.000Z", updatedAt: "2026-05-24T00:00:00.000Z" }`, `artifacts: []`, `events: []`, `transcript: [{ id: "event-1", role: "user", text: "文章详情页新增字数统计" }]`, `permissions: []`, `controls: { canAcceptPlan: false, canRun: false, canStop: false, canVerify: false, canRetry: false, canCreatePr: false }`, `pr: { status: "not_ready", url: null }`, `sidePanel` omitted, `diff` omitted, `logs` omitted, `runtime: null`; then navigate to `/tasks/voice-fixture`. Route `GET /api/tasks/voice-fixture/stream?live=1` by fulfilling an empty/event-stream-compatible response or by aborting after asserting no console error, and intercept `POST /api/tasks/voice-fixture/messages` for no-auto-submit assertions.
  **Must NOT do**: Do not depend on real microphone permission prompts or real browser speech recognition.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: browser mocking and routes require care.
  - Skills: [`playwright`] - Browser automation is central.
  - Omitted: [`fullstack-dev`] - do not add backend fixtures.

  **Parallelization**: Can Parallel: YES | Wave 2 | Blocks: [8] | Blocked By: [1, 2, 3]

  **References**:
  - Pattern: `apps/web/tests/run-console.test.tsx:80-128` - TaskPage model expectations for task input.
  - Pattern: `apps/web/src/runConsole.tsx:158-214` - HomePage DOM selectors.
  - Pattern: `apps/web/src/runConsole.tsx:545-572` - TaskInput DOM selectors.

  **Acceptance Criteria**:
  - [ ] `pnpm --filter @vela/web e2e` passes in Chromium with mocks.
  - [ ] Specs cover user acceptance cases 1-6 from original request.
  - [ ] Tests assert waveform bar style/attribute changes after analyser samples.

  **QA Scenarios**:
  ```
  Scenario: Full supported dictation suite
    Tool: Playwright
    Steps: Run `pnpm --filter @vela/web e2e -- voice-input.spec.ts`.
    Expected: Supported insertion, final commit, no auto-submit, and waveform tests pass for both composers.
    Evidence: .omo/evidence/task-6-supported-suite.txt

  Scenario: Negative suite
    Tool: Playwright
    Steps: Run tests tagged/filtered for unsupported and permission-denied cases.
    Expected: No input clearing, no attachment/layout clearing, required copy/error shown.
    Evidence: .omo/evidence/task-6-negative-suite.txt
  ```

  **Commit**: YES | Message: `test(web): cover browser voice input flows` | Files: [`apps/web/e2e/voice-input.spec.ts`]

- [x] 7. Harden cleanup, preservation, and accessibility

  **What to do**: Audit Tasks 1, 4, and 5 together. Add explicit Escape handling to both textareas or composer forms: if voice status is `listening`, `requesting_permission`, or `stopping`, Escape calls `cancelVoice` and prevents propagation only for that cancel. Submit while listening must call `stopVoice`/cleanup before successful send cleanup. Add status-specific aria labels:
  - idle: `开始网页内语音输入`
  - checking_support: `正在检查语音识别支持`
  - requesting_permission: `正在请求麦克风权限`
  - listening: `停止网页内语音输入`
  - stopping: `正在停止网页内语音输入`
  - unsupported: `当前浏览器不支持网页内语音识别`
  - error: `网页内语音输入失败`
  Verify no voice path clears attachments; if attachments are still only placeholder UI, add regression assertions that the existing `Add context` button remains present and unchanged.
  **Must NOT do**: Do not add new visible overlay unless fixed/portal; do not introduce live transcript announcement that spams screen readers for every interim token.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: cross-cutting hardening.
  - Skills: [`verification-before-completion`] - Evidence required before claiming complete.
  - Omitted: [`frontend-dev`] - no new visual concept.

  **Parallelization**: Can Parallel: NO | Wave 3 | Blocks: [8] | Blocked By: [1, 4, 5]

  **References**:
  - Pattern: `apps/web/src/runConsole.tsx:119-125` - existing keydown submit behavior to compose with Escape.
  - Pattern: `apps/web/src/runConsole.tsx:169-184` - Add context and mic controls.
  - Pattern: `apps/web/src/runConsole.tsx:535-541` - reset behavior to verify removed/constrained.

  **Acceptance Criteria**:
  - [ ] Static search finds no `form.reset()` call reachable from voice flow; any remaining reset is documented as successful-send-only.
  - [ ] All mic buttons and waveform/status elements have useful aria labels.
  - [ ] Playwright confirms Escape cancels without clearing draft.

  **QA Scenarios**:
  ```
  Scenario: Escape cancels without clearing text
    Tool: Playwright
    Steps: Start voice with text `已有文字`, emit interim `临时`, press Escape.
    Expected: Input remains `已有文字`; interim disappears; mic inactive; no submit request.
    Evidence: .omo/evidence/task-7-escape-cancel.png

  Scenario: Cleanup on unmount/navigation
    Tool: Playwright
    Steps: Start voice, navigate away or unmount composer route.
    Expected: Mock recognition abort/stop called, media track stop called, audio context closed/suspended, no console error.
    Evidence: .omo/evidence/task-7-unmount-cleanup.txt
  ```

  **Commit**: YES | Message: `fix(web): harden voice input cleanup and accessibility` | Files: [`apps/web/src/browserVoiceInput.ts`, `apps/web/src/runConsole.tsx`, `apps/web/src/styles.css`, `apps/web/e2e/voice-input.spec.ts`]

- [x] 8. Run final package verification and lock scope

  **What to do**: Run the full web verification set and add any missing regression tests discovered by failures. Verify no forbidden speech provider/backend/API-key strings were introduced. Record command output in `.omo/evidence/`.
  **Must NOT do**: Do not broaden scope to language settings, global toasts, backend endpoints, or CI workflow changes.

  **Recommended Agent Profile**:
  - Category: `quick` - Reason: verification and small fixes only.
  - Skills: [`verification-before-completion`] - Must verify before reporting.
  - Omitted: [`receiving-code-review`] - no review feedback yet.

  **Parallelization**: Can Parallel: NO | Wave 3 | Blocks: [] | Blocked By: [4, 5, 6, 7]

  **References**:
  - Command: `pnpm --filter @vela/web test`.
  - Command: `pnpm --filter @vela/web typecheck`.
  - Command: `pnpm --filter @vela/web build`.
  - Command: `pnpm --filter @vela/web e2e`.

  **Acceptance Criteria**:
  - [ ] All four commands pass.
  - [ ] Forbidden-string scan reports no backend/provider/API-key additions.
  - [ ] Evidence files exist for each command.

  **QA Scenarios**:
  ```
  Scenario: Full verification suite
    Tool: Bash
    Steps: Run `pnpm --filter @vela/web test && pnpm --filter @vela/web typecheck && pnpm --filter @vela/web build && pnpm --filter @vela/web e2e`.
    Expected: All commands exit 0.
    Evidence: .omo/evidence/task-8-full-verification.txt

  Scenario: Scope guard scan
    Tool: Bash
    Steps: Search changed files for backend ASR/provider/API-key strings and network speech calls.
    Expected: No forbidden additions found.
    Evidence: .omo/evidence/task-8-scope-scan.txt
  ```

  **Commit**: YES | Message: `chore(web): verify browser voice input` | Files: [changed verification/test files only]

## Final Verification Wave (MANDATORY — after ALL implementation tasks)
> 4 review agents run in PARALLEL. ALL must APPROVE. Present consolidated results to user and get explicit "okay" before completing.
> **Do NOT auto-proceed after verification. Wait for user's explicit approval before marking work complete.**
> **Never mark F1-F4 as checked before getting user's okay.** Rejection or user feedback -> fix -> re-run -> present again -> wait for okay.
- [x] F1. Plan Compliance Audit — oracle
- [x] F2. Code Quality Review — unspecified-high
- [x] F3. Real Manual QA — unspecified-high (+ playwright)
- [x] F4. Scope Fidelity Check — deep

## Commit Strategy
- Commit after each task using the task-specific commit message.
- Do not squash during execution unless user explicitly requests it after all verification passes.
- Stage only files listed in each task plus lockfile changes caused by declared package updates.

## Success Criteria
- Both HomePage and TaskInput support Web Speech API dictation in supported browsers.
- Unsupported/permission/error paths are non-destructive.
- Final transcript inserts at captured cursor position; interim transcript is visual-only.
- Inline waveform changes with mocked audio levels.
- No backend ASR/API/provider/key additions.
- User manually sends messages after dictation.
