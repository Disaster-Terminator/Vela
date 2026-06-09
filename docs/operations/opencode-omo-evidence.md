# OpenCode / OMO Evidence For Vela

Date: 2026-06-01

## Current Decision

Vela is an OpenCode enhancement layer. It uses OpenCode agents, commands,
permissions, questions, and plugins to constrain the task workflow.

## OpenCode Evidence

- `opencode.json` can define custom agents with `mode`, `model`, `prompt`, and
  `permission`.
- `opencode.json` can define custom slash commands with `template`,
  `description`, `agent`, and `model`.
- OpenCode permission config supports the `question` tool.
- OpenCode plugins can intercept `chat.message`, `command.execute.before`, and
  `tool.execute.before`.
- OpenCode plugins can block a tool call by throwing from `tool.execute.before`.

## OMO Evidence

- OMO's planner pattern is read-only except for plan markdown files.
- OMO uses hooks to enforce planner-only file writes instead of trusting prompt
  text.
- OMO uses a slash-command handoff from plan to execution; Vela does not copy
  that handoff because the current product flow keeps one OpenCode primary
  session and lets Vela observe the post-plan question reply.

## Vela Translation

- Vela agent can research, ask OpenCode questions, and write only worktree-local
  `.vela/plan.md` and `.vela/pr.md`.
- Vela execution continues in the same primary OpenCode session after the user
  answers the post-plan question.
- Vela verifier and PR handoff remain outside the agent's authority.
