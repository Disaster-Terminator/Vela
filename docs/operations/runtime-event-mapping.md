# Runtime Event Mapping

Vela must not render OpenCode provider events directly. The default task UI renders
semantic operations, while raw provider events stay available only for debug and
audit views.

## Layers

1. Provider event
   - OpenCode event names, raw ids, state transitions, and payload details.
   - Kept for storage/debug only.
2. Runtime timeline item
   - Normalized Vela event with provider-specific identifiers removed from
     product labels.
   - Keeps enough structured data to merge lifecycle events: hashed
     `operationKey`, `tool`, sanitized `input`, sanitized `structured`,
     `content`, `command`, and `filePath`.
3. Runtime operation
   - User-facing activity unit.
   - Groups lifecycle updates by `operationKey`.
   - Started/progress/completed are operation states, not separate cards.

## Operation Types

- Workflow: task created, question asked, plan file ready, execution started,
  verification updated, PR handoff ready, PR created, or repair requested. Show
  the task-level meaning, not raw command ids.
- Shell: command execution. Show a sanitized command, output excerpt, exit code
  when present, and failure text. Do not show provider event subtype or call id.
- Edit: file mutation from edit/write/patch tools. Show relative target files and
  a diff or patch preview when the tool provides one. If inline diff is absent,
  point the user to the Diff tab rather than inventing raw JSON.
- Read/search/glob/list: context-gathering tools. Show the target file,
  directory, or query compactly. Do not expand raw input blobs by default.
- Verification: test/build/check results. Show the command/result summary and
  failure reason when present.
- Permission/question: blockers that need user action. Show the decision target,
  not provider ids.
- Agent message/error/PR: normal transcript-level output, errors, and PR state.

## Default UI Rules

- The Activity view is an operation feed, not a raw log.
- Each operation owns its own vertical and horizontal overflow if content is
  long. The page must not become horizontally scrollable because of a command,
  output, or diff line.
- Successful completed operations do not need a visible "completed" badge.
  Active or failed operations may show human labels such as "running" or
  "failed"; raw state strings are never the primary content.
- Thinking and internal execution prompts are hidden from default Activity.
- Pilot prompts are OpenCode profile content, not timeline content.
- Raw event subtype, provider, session id, call id, and unfiltered input JSON are
  debug-only.

## Reference Position

Codex Web is useful for its transcript-first task shape and post-completion
side panel behavior, but its shell-only log is not enough for Vela. TUI/Desktop
agent surfaces are the stronger model for runtime activity: show operation name,
target, output/diff/result, and hide lifecycle plumbing.
