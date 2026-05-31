# Vela 接力记录：OpenCode shell 周期性跳变未解决

日期：2026-05-31
分支：`refactor/opencode-enhancement-layer`
最新已推提交：`36c28fa Fix home task creation refresh`

## 当前结论

5174 OpenCode shell 仍然存在周期性跳变/刷新回归。不要把它视为已修；`Vela-2nin` 仍是 P0。

这不是简单文案或样式问题，而是运行态生命周期/导航稳定性问题。当前已有 mock e2e 能覆盖 `/tasks/:id/run` 等待 shell target 的基本跳转，但不能证明真实 5174 shell 页面在 idle 或执行后不会发生主 frame 重导航、remount 或被 Vela 轮询扰动。

## 已完成且已推送

- `36c28fa Fix home task creation refresh`
  - 首页创建任务后，即使首次 `GET /api/tasks?view=active` 仍返回空列表，也会通过短期 `sessionStorage` pending cache 和乐观插入保持任务可见。
  - active 视图中的 completed/pr_ready 任务继续路由到 `/tasks/:id/run`，避免从首页落回旧版任务摘要页。
  - `prompt-events` e2e 已迁到当前 OpenCode shell 主链路。
  - 已关闭 beads：
    - `Vela-1iie`：Fix home task list refresh after task creation
    - `Vela-8hki`：Route runtime-bound completed tasks to OpenCode shell

## 仍未解决

### P0：`Vela-2nin`

标题：Add real navigation-stability regression for OpenCode shell

现象：
- 用户仍观察到 5174 整个任务页周期性跳变。
- 该问题在多轮中反复出现，说明当前的“修复”没有抓住真实触发路径。
- 现有 `apps/web/e2e/opencode-shell.spec.ts` 只是 mock shell target，不足以证明真实 OpenCode shell 页面稳定。

必须先做的事：
1. 写一个真实导航稳定性观测/回归测试，针对真实 shell-open/session URL，而不是只 mock `/shell-target`。
2. 测试需要记录至少这些信号：
   - `framenavigated` 次数和 URL。
   - `domcontentloaded/load` 次数。
   - shell 根节点是否 remount。
   - URL query 是否被周期性重写。
   - 点击“执行计划”后是否出现重复导航。
3. 先让测试在当前回归上失败，再修实现。

当前仓库里有一个未提交诊断文件：
- `apps/opencode-shell/e2e/live-observe.spec.ts`

它可能是开始做 live observe 的草稿，但未被纳入提交。下个线程应先检查这个文件是否可用；如果可用，把它正规化为 `Vela-2nin` 的回归测试；如果不可用，删除或重写，不要让未跟踪文件长期漂着。

### P1：`Vela-mqe0`

标题：Migrate stale legacy task-page e2e to OpenCode shell baseline

背景：
- `pnpm --filter @vela/web e2e` 当前不是绿色。
- 最新全量结果：16 passed, 2 skipped, 7 failed。
- 失败集中在旧 `/tasks/:id` 自研运行页测试：
  - `runtime-visual.spec.ts`
  - `scroll-boundaries.spec.ts`
  - `task-composer-actions.spec.ts`
  - `voice-input.spec.ts` 中 3 个 TaskInput 用例
- 这些测试仍在期待 `data-task-transcript-scroll`、`data-vela-api="task-input"`、旧 tool card 等元素，但当前产品基线已经是 runtime-bound task 打开 OpenCode shell。

不要为了让全量 e2e 变绿而恢复旧自研运行页。正确方向是把这些测试迁到 OpenCode shell baseline，或者降级为 `runConsole` 组件级测试。

## 最新验证结果

已通过：

```bash
pnpm --filter @vela/web test
# 114 passed

pnpm --filter @vela/web typecheck

pnpm --filter @vela/web build

pnpm --filter @vela/web e2e -- prompt-events.spec.ts
# 4 passed

pnpm --filter @vela/web e2e -- opencode-shell.spec.ts task-archive-view.spec.ts
# 5 passed
```

未通过：

```bash
pnpm --filter @vela/web e2e
# 16 passed, 2 skipped, 7 failed
```

因此当前只能把以下作为临时主链路门禁：

```bash
pnpm --filter @vela/web test
pnpm --filter @vela/web typecheck
pnpm --filter @vela/web build
pnpm --filter @vela/web e2e -- opencode-shell.spec.ts prompt-events.spec.ts task-archive-view.spec.ts
```

完整防回归门禁尚未建立。

## 推荐下一步

1. 先处理 `Vela-2nin`，不要继续做 UI polish。
2. 以真实 5174 shell URL 做 Playwright 观测，不要只看静态截图，也不要只 mock Vela web 层。
3. 如果跳变来自 Vela 决策 dock 或 metadata 轮询：
   - 停止任何会写入状态或触发 shell target 变动的周期性请求。
   - 轮询只读化，且不要导致主 shell 重挂载。
4. 如果跳变来自 OpenCode shell 内部 route/layout handoff：
   - 定位 `apps/opencode-shell/src/pages/session.tsx`、`apps/opencode-shell/src/context/layout.tsx`、`apps/opencode-shell/src/components/prompt-input/submit.ts` 的 session/tab handoff 逻辑。
   - 检查 `vela_home_url`、`vela_task_id`、`vela_api_url` query 是否被反复 normalize。
5. 修复后必须保留真实导航稳定性回归测试，并把它纳入主链路 gate。

## 注意事项

- 不要再把“mock route 不跳”当成 5174 真页面不跳的证据。
- 不要回到自研塑料任务页；当前产品抽象仍是 Vela home + OpenCode shell task runtime。
- 不要杀 Retinue 或用户本机 OpenCode server。Vela 只管理自己启动且有所有权标记的 runtime。
- 本机/仓库状态结束时只有一个未跟踪文件：`apps/opencode-shell/e2e/live-observe.spec.ts`。
