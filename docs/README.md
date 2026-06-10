# Vela 工程文档

更新时间：2026-06-10

## 结论

Vela 当前只有一个核心抽象：

```txt
OpenCode 负责真实 coding-agent runtime。
Vela 负责把这个 runtime 产品化为 PM-to-PR 交付闭环。
```

不要把 Vela 做成第二套 Agent 框架、第二套 IDE、第二套 workflow DSL，或 planner / builder 双 Agent 产品。

## 产品边界

OpenCode 拥有：

- Agent session 和模型循环。
- 文件读写、Shell、测试命令、工具调用。
- `question`、permission、task/subagent 等原生能力。
- OpenCode shell 的基础交互。

Vela 拥有：

- Task 创建、状态机和 worktree 绑定。
- Vela-managed OpenCode profile。
- `.vela/plan.md`、`.vela/pr.md`、验证记录和 commit 的可信投影。
- `pr_ready` 判断和 Create PR / View PR 控制。
- 自定义 skill 的本地资产管理和 OpenCode profile 投影。

## 交付闭环

```txt
1. 用户输入 PM 需求
2. Vela 创建 task 和隔离 worktree
3. Vela 启动或复用 OpenCode server
4. Pilot 在同一个 OpenCode primary session 中澄清需求
5. Pilot 写 .vela/plan.md，并追加 <!-- vela:plan-ready -->
6. Pilot 发出 OpenCode question：执行计划 / 请求高标准审查 / 修改计划
7. 用户选择执行计划
8. 同一个 Pilot session 执行代码改动
9. Pilot 先加载 TDD，再写可跟踪测试或 test seam
10. Pilot 运行验证命令
11. Pilot 创建本地 commit
12. Pilot 写 .vela/pr.md
13. Vela 同步产物并判断 pr_ready
14. 用户点击创建 PR
15. Vela API 创建 GitHub PR
```

`pr_ready` 至少需要：

- plan ready。
- 有真实代码变更。
- 有验证通过或明确用户豁免。
- 有基于任务分支的本地 commit。
- 有 `.vela/pr.md`。
- 没有阻塞性的 plugin failure。

## 四个问题门槛

Pilot 交付任务时，关键节点必须通过 OpenCode 原生 `question` 可观察：

| Gate | 时机 | 目的 |
| --- | --- | --- |
| 探索策略 | 仓库探索前 | 询问是否启用只读并行子代理探索 |
| 需求澄清 | 写计划前 | 问 PM 拥有的产品语义，不问路由/表/字段等实现细节 |
| 计划决策 | `.vela/plan.md` ready 后 | 执行计划 / 高标准审查 / 修改计划 |
| skill 反哺 | `pr_ready` 或 `pr_created` 后 | 询问是否沉淀可复用方法 |

普通 assistant 文本不能替代这些 gate。

## 产物约定

任务 worktree 内稳定产物只有：

```txt
.vela/plan.md            当前任务计划
.vela/pr.md              PR handoff
.vela/skill-proposal.md  用户同意后生成的一次性 skill 提案
```

仓库级自定义 skill 默认位于本地 `delivery-skills/`，该目录被 git ignore。运行时会把它投影到 Vela-managed OpenCode profile：

```txt
.opencode/vela/xdg/config/opencode/skills/vela-custom/<slug>/SKILL.md
```

这样新任务可以通过 OpenCode skill discovery 召回相似流程，但不会把每次沉淀都提交进公开仓库。

## 运行命令

常用命令：

```bash
pnpm install
pnpm run build
pnpm run test
pnpm dev
pnpm run opencode:sync-env
pnpm run opencode:doctor
pnpm run build:opencode-shell
```

live 验收优先证明真实链路，而不是 mock：

```txt
真实目标仓库 worktree
  -> 真实 OpenCode session
  -> 真实 .vela/plan.md
  -> 真实 diff
  -> 真实测试或验证命令
  -> 真实 commit
  -> 真实 .vela/pr.md
  -> 真实 GitHub PR
```

## 比赛口径

MVP 对齐：

- PM 自然语言输入。
- 主动需求澄清。
- 方案和模块定位。
- 写入 Conduit 实仓。
- Lint / 单测 / 验证。
- 创建 PR。

加分项当前对应：

- 状态机和产物 gate 可观测。
- 真实 OpenCode session，可通过同一会话追踪。
- 自定义 skill 沉淀和相似流程召回。
- 高标准审查使用 OpenCode 原生 task 子代理。
- live 端到端验收脚本。

## 不做什么

- 不恢复 planner / builder 双 Agent 主线。
- 不恢复旧 DSL、PlanAttempt、GateResult 作为产品主状态。
- 不保留旧 handoff 和一次性执行计划。
- 不用大量 mock 冒充 Agent 效果。
- 不把私人文档、答辩稿、宣传稿放进仓内工程文档。

## 写文档规则

默认不新增文档。

必须新增时，先问：新同事明天是否真的会读它并按它行动？

- 当前事实：更新本文件。
- API / runtime 细节：优先写代码注释或测试名。
- 一次性计划：不要进仓。
- 私人交接：放本地个人目录，不进公开仓库。
