# Vela OpenCode Agent / Command 编排决策

日期：2026-06-01

## 决策

Vela 是 **OpenCode 增强层**，不是第二套 Agent 框架。

当前核心编排模型是：

```txt
Vela Task
  -> 使用专属 task worktree 作为 OpenCode cwd
  -> 使用 Vela-owned OpenCode profile
  -> 绑定一个 OpenCode primary session
  -> Pilot 负责计划、提问，并写入 .vela/plan.md
  -> Vela 观察 post-plan question 的用户回复和阶段变化
  -> 同一个 Pilot / session 继续执行、验证、commit，并写入 .vela/pr.md
  -> Vela API 基于 agent 写好的 handoff 创建 PR
```

Vela 应优先使用 OpenCode 原生扩展面：

- `opencode.json` agent 配置；
- OpenCode permission，包括 `question`；
- OpenCode plugin hooks，例如 `chat.message`、`command.execute.before`、`tool.execute.before`；
- OpenCode 原生 model / profile / session 行为。

Vela 不应在 OpenCode 外部重建一套重型 planner / executor runtime。Vela 自己的状态机是产品控制面：task stage、artifact、verification、PR 创建。

## 为什么需要这次 reset

早期设计过度拟合 planner / build-agent 拆分，以及 plan-to-build slash command。这对 Vela 来说是错误抽象：OpenCode 暴露的是较粗粒度的 agent/profile 权限，如果为了模拟细粒度阶段权限而频繁切换 agent，workflow 反而更难解释。

当前 reset 保留一个 OpenCode primary session，把阶段边界放进 Vela 可观察状态中：

- `planning`：Pilot 收集上下文、询问产品问题、写计划。
- `waiting_question`：OpenCode 原生 question / permission 等待用户输入。
- `plan_ready`：`.vela/plan.md` 已 ready，且 Pilot 已发出 post-plan 决策问题。
- `executing`：同一个 session 执行已批准的计划。
- `verifying` / `verified`：Vela plugin / verifier 观察验证证据。
- `pr_ready`：`.vela/pr.md` 存在，worktree 有 commit，验证通过或被显式豁免。
- `pr_created`：Vela API 已创建 GitHub PR。

任务产物路径永远相对 worktree cwd：

```txt
.vela/plan.md
.vela/pr.md
```

不要在 worktree 内创建嵌套的 `.vela/tasks/<taskId>/...` 产物。task id 已经由 Vela task binding 和 OpenCode cwd 表达。

## Plan 合约

`plan.md` 是任务 workflow 的人工可读事实源。

必需内容：

- 目标和用户可见验收标准；
- 已澄清答案或明确剩余阻塞；
- 已检查的仓库上下文和具体路径；
- 实施范围和非目标；
- 有序执行步骤；
- 验证命令或有理由的测试面豁免；
- 风险和回滚说明。

只有在没有阻塞歧义、计划可执行时，Pilot 才能标记 ready：

```txt
<!-- vela:plan-ready -->
```

该 marker 本身不是证明，只是 handoff signal。Vela / plugin 仍需检查 plan 路径、当前 task binding 和基本完整性。

## Vela 职责

Vela 拥有：

- task 创建和 worktree 生命周期；
- OpenCode profile 生成；
- agent、permission、command、plugin 配置；
- 当前 task 到一个 OpenCode session lineage 的绑定；
- plan / question / permission / verifier 状态到 UI 的投影；
- 独立 verifier 执行；
- diff 收集和 PR handoff；
- 用于排障的审计日志。

Vela 不拥有：

- 模型循环调度；
- 另一套 planning conversation；
- 合成的 `context/questions/evidence` 产物协议；
- 由 UI-only 状态机决定 agent 是否可以继续执行。

## UI 立场

右侧 browser-style workbench 是产品优势，但不应牵引 reset。后端和 workflow 正确性优先。

P0 UI 应保持薄控制面：

- 展示当前 OpenCode session；
- 暴露 OpenCode questions 和 permissions；
- 展示唯一 plan 路径和 readiness；
- 展示 verifier 和 diff 状态；
- 在观察到 `pr_ready` 或 `pr_created` 后，提供 Vela-owned 控制，例如 Create PR / View PR。

应移除或废弃那些暗示 Vela 拥有独立 planning runtime 的产品控件，尤其是 plan revision buttons 和陈旧的 plan-decision docks。

## 清理原则

会把旧基线伪装成当前事实的文档和代码路径不在仓内长期保留。仍有效的结论已经吸收到 `docs/current/`、本架构决策和运行手册中；原旧计划、旧 handoff、过时执行草稿应删除。

持续避免重新引入：

- 把 `context.md` / `questions.md` / `notepad.md` / `evidence.md` 当作 P0 产物；
- `/plan/revise` 产品流；
- 根据陈旧事件历史推断当前能力的前端 plan-decision dock；
- 让同一个 `build` agent 修弱计划的 API prompt repair loops；
- 把模型声明当证据的 prose-heavy plan gates；
- 把 PlanAttempt / GateResult 描述成产品级编排核心。

当前仍可引用的证据：

- 比赛要求；
- OpenCode extension-surface research；
- OMO 和 Superpowers 中支持 planning-before-build、question-first clarification、single plan files、verifier evidence 的结论；
- reset 后仍准确的 runtime / profile 文档。

## 验证策略

reset 只有在 live task 能证明完整路径时才成立：

```txt
requirement
  -> Vela Task binds one OpenCode primary session
  -> Pilot asks question if needed
  -> Pilot writes .vela/plan.md
  -> post-plan OpenCode question is answered by user
  -> same session executes and produces a real diff
  -> Pilot writes tracked test evidence and .vela/pr.md
  -> Vela verifier runs independently
  -> Vela marks pr_ready and UI creates PR through API
```

回归测试命名应直接描述产品失败：

- `planning_agent_cannot_edit_product_files`；
- `planner_question_blocks_plan_ready`；
- `post_plan_question_blocks_execution_until_answered`；
- `execution_produces_diff_before_verifier`；
- `pr_ready_requires_commit_pr_handoff_and_verification`；
- `ui_button_creates_pr_only_after_pr_ready`。

## 非目标

这次 reset 不要求：

- multi-agent OMO team mode；
- Metis / Momus 风格模型 critique；
- 后端流程跑通前先做复杂右侧工作台；
- 兼容旧 plan-revision API；
- 保留描述旧抽象的误导性文档。
