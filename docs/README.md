# Vela 仓内文档入口

本文档只解释 **Vela 仓库内部的工程事实**，不是比赛提交材料、答辩稿或演示文案。

如果两份文档冲突，优先级如下：

```txt
代码和测试
  > docs/current/*
  > docs/architecture/*
  > docs/operations/*
  > docs/superpowers/plans/*
  > 根目录历史资料 / 草稿 / trace
```

## 先读什么

新成员、评审前自查、Agent 接手任务时，按这个顺序读：

1. [`current/baseline.md`](current/baseline.md)：当前 Vela 到底是什么，不是什么。
2. [`current/delivery-loop.md`](current/delivery-loop.md)：PM-to-PR 闭环怎么跑，哪些状态和产物可信。
3. [`architecture/vela-opencode-agent-command-orchestration.md`](architecture/vela-opencode-agent-command-orchestration.md)：为什么 Vela 选择 OpenCode-native enhancement layer，而不是第二套 agent runtime。
4. [`current/documentation-system.md`](current/documentation-system.md)：以后仓内文档怎么放，旧文档怎么降级。

## 正确的目录抽象

```txt
docs/
  README.md
    仓内文档总入口。只负责导航和优先级，不承载长篇设计。

  current/
    当前事实层。这里的文档描述当前主线、边界、运行闭环和稳定协议。
    任何旧计划要重新成为当前事实，必须先被消化进这里或 architecture/。

  architecture/
    架构决策层。放已经稳定下来的设计判断、边界、取舍和非目标。
    不放一次性执行计划，不放长任务列表。

  operations/
    运行和验收层。放 live trace、验收脚本说明、运行手册、故障复盘。
    可以记录某次失败和修复路线，但不能自动代表当前产品基线。

  superpowers/plans/
    历史计划层。这里多数是 Agent/人协作生成的执行计划。
    默认是“当时怎么想”，不是“现在是什么”。
```

## 当前主线一句话

Vela 当前主线是：

```txt
一个 Vela Task = 一个 Conduit worktree + 一个 OpenCode primary session + 一个 Pilot Agent。
```

Vela 不自研第二套 chat runtime，不把 workflow phase 做成独立 agent 编排，不再以旧的 DSL / static skill matcher / PlanAttempt gate 作为主流程。

## 与比赛要求的对齐方式

比赛要求的关键不是“看起来像 Agent 平台”，而是能在 Conduit 实仓上交付一条真实链路：

```txt
PM 输入 -> 澄清 -> 计划 -> 模块定位 -> 代码生成 -> 写入 Conduit -> 验证 -> PR
```

Vela 对这条链路的回答是：

- 用 OpenCode 承担真实 agent session、工具调用、提问、权限和代码执行。
- 用 Vela 承担任务状态、worktree 绑定、产物同步、验证投影和 PR 创建入口。
- 用 `.vela/plan.md` 和 `.vela/pr.md` 作为人和系统都能读懂的稳定交付物。
- 用 git commit、验证记录、plugin evidence 和 PR handoff 判断是否可提测，而不是相信模型最后一句“已完成”。

## 旧文档处理原则

旧文档不一定要删，但必须降级：

- 旧路线仍有参考价值，例如 OpenCode extension surface、OMO/Superpowers 方法论、live failure trace。
- 旧路线不能继续作为当前事实引用，例如多 agent plan/build 拆分、旧 DSL 主流程、PlanAttempt/GateResult 产品态主线。
- 新文档引用旧文档时，必须明确它是“历史背景”“参考依据”还是“当前决策”。

## 写新文档的规则

- 默认中文。
- 先写结论，再写边界和证据。
- 当前事实放 `docs/current/`。
- 稳定架构判断放 `docs/architecture/`。
- 一次性执行计划放 `docs/operations/` 或 `docs/superpowers/plans/`，不要污染 current。
- 不要把答辩提交材料、演示脚本、宣传稿写进仓内工程文档主线。
