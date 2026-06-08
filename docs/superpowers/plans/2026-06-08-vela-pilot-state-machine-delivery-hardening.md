# Vela Pilot 交付状态机加固分轮计划

## 抽象边界

Vela 自己掌握任务状态机和 artifact 投影；OpenCode 继续负责原生 `question`、`task`、`permission`、tool hook 和 worktree 内执行。不要在 OpenCode 外再包一层 steering 控制面。

主流程状态收敛为：

`planning -> plan_ready -> executing -> pr_ready -> pr_created`

阻塞交互不是主状态，只作为 snapshot overlay 暴露：

`blockingInteraction.kind = "question" | "permission"`

PR-ready 的最低证据：

- worktree 有本地 commit，且 `HEAD != baseSha`
- worktree clean
- `.vela/pr.md` 存在，且 commit SHA 指向当前 `HEAD`
- `.vela/verification-status.json` 不为 `verified:false`
- 验证后没有新的代码、测试、依赖或配置改动
- 不能由 agent 自批“没有可回归测试文件”的例外

## Round 1: 稳定验证证据原子性

目标：先修复已经观测到的 `pr_ready -> needs_repair` 穿帮。插件必须在验证过期时尽早写稳定 artifact，让 API 同步时看到一致状态。

文件：

- `packages/opencode-runner/src/profile-files.ts`
- `packages/opencode-runner/tests/profile-files.test.ts`

步骤：

- [x] 新增回归测试：delivery session 运行验证后，如果再次编辑文件，立刻写 `.vela/verification-status.json`。
- [x] 确认红灯：缺少 `verification-status.json`。
- [x] 在生成的 `vela-workflow` plugin 中统一写 `verification-status.json` 的 helper。
- [x] 在 delivery session 的 `edit/write` hook 中，如果当前 session 已验证，再次编辑就删除 verified 标记并写 `verified:false`。
- [x] 修正旧测试：测试文件改动必须发生在最后一次验证之前。
- [x] 运行 `pnpm --filter @vela/opencode-runner test`。
- [x] 运行 `pnpm --filter @vela/opencode-runner typecheck`。

本轮不做：

- 不重写 API 状态机。
- 不改前端按钮。
- 不改 reviewer 子代理。
- 不改 repo-runner worktree base 逻辑。
- 不改实验仓 demo 脚本。

## Round 2: PR-ready API 原子校验

目标：API promotion 不再临时暴露 `pr_ready`，所有失败证据先同步再决定是否显示创建 PR。

候选文件：

- `apps/api/src/index.ts`
- `apps/api/tests/api.test.ts`
- `packages/opencode-runner/src/profile-files.ts`
- `packages/opencode-runner/tests/profile-files.test.ts`

待执行检查：

- [x] `artifact-gates/sync` 在存在 `verified:false` 时保持 `needs_repair`，不返回 `canCreatePr:true`。
- [x] PR handoff 的文字验证证据只用于展示和失败识别，不再作为 `pr_ready` 正向门禁。
- [x] 手动 OpenCode shell 交付必须有结构化 `verify_report:passed` 或 plugin 写出的 `.vela/verification-status.json { verified:true }` 才能进入 `pr_ready`。
- [x] plugin 在完整通过验证、commit、`.vela/pr.md` 检查后写 `verified:true`。
- [x] PR 创建 endpoint 和 snapshot controls 复用同一组验证证据，防止 stale UI。
- [ ] no-test handoff 不能由 agent 自批；没有用户阻塞问答批准时进入 `needs_repair`。（已有自曝缺测试的失败识别，本轮未做“用户批准例外”建模。）

## Round 3: 执行入口和审查能力

目标：把“执行计划”和“高标准审查”都收敛到 OpenCode 原生能力，而不是 Vela 额外 steering。

候选文件：

- `apps/api/src/index.ts`
- `packages/opencode-runner/src/profile-files.ts`
- `packages/opencode-runner/tests/profile-files.test.ts`
- `apps/web/src/runConsole.tsx`

待执行检查：

- [ ] 执行计划来自 OpenCode question answer，而不是直接 `/plan/accept` 控制入口。
- [ ] 高标准审查由 Pilot 调 OpenCode `task` 子代理完成，Vela 只转发用户回答和记录 artifact。
- [ ] plugin 对可疑工作流以 warning/artifact 为主，直接 push/GitHub PR 仍硬拦。

## Round 4: UI 和现场演示链路

目标：只在状态和 artifact 可信后处理用户可见体验。

候选文件：

- `apps/web/src/runConsole.tsx`
- `apps/web/src/main.tsx`
- `apps/api/scripts/live-p0-smoke.mjs`
- 实验仓默认分支的单个环境适配 commit

待执行检查：

- [ ] shell topbar 保持任务 ID、返回 5173、创建/查看 PR 按钮，不显示穿帮浏览器前进后退。
- [ ] `/tasks/:id/run` 未绑定 session 时不无限 loading。
- [ ] demo 拉起命令对已有数据库和 Node/Sequelize 版本有明确入口。
