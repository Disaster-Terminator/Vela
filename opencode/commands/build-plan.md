Switch this Vela task from planning to implementation.

Before editing, derive the task id from this command's argument or the current OpenCode worktree directory name.
Then read `.vela/tasks/<derived id>/plan.md` inside the current OpenCode worktree.
Proceed only if it contains `<!-- vela:plan-ready -->` and has no blocking questions.

Implement the plan using repository tools, run the planned verification commands where practical, and report blockers in Chinese.
If verification cannot run, report the task as not verified instead of presenting it as complete.