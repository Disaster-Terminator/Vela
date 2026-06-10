# Superpowers Plans 历史计划目录

本目录保留 Agent / 人协作生成的计划文档。

默认解释：

```txt
这里的文档是历史计划，不是当前事实。
```

## 为什么保留

这些计划仍有价值：

- 记录某个阶段的判断和争论。
- 保留 OMO / Superpowers / OpenCode 借鉴过程。
- 记录 live failure 和修复路线。
- 帮助理解为什么当前基线收敛到 OpenCode-native enhancement layer。

## 为什么降级

这些计划不能直接作为当前实现依据：

- 有些文档描述的是旧路线，例如 planner/build 双阶段、独立 DSL、static skill matcher、PlanAttempt/GateResult。
- 有些文档是任务拆分，不是架构决策。
- 有些文档已经被后续 live trace 或实现结果修正。
- 有些文档标题看起来像“最新计划”，但内容只代表生成当天。

## 如何把历史计划升级为当前事实

不要直接引用整份历史计划作为依据。

正确流程：

```txt
历史计划中的仍有效结论
  -> 提炼成短结论
  -> 对照当前代码和测试
  -> 写入 docs/current/* 或 docs/architecture/*
  -> 原计划继续留在本目录作为背景
```

## 当前主线入口

当前主线以这些文档为准：

- [`../../current/baseline.md`](../../current/baseline.md)
- [`../../current/delivery-loop.md`](../../current/delivery-loop.md)
- [`../../architecture/vela-opencode-agent-command-orchestration.md`](../../architecture/vela-opencode-agent-command-orchestration.md)

## 给 Agent 的提醒

接任务时不要只搜索 `plans/` 里的最新日期文件就开始改。

必须先读：

```txt
docs/README.md
docs/current/baseline.md
docs/current/delivery-loop.md
```

再把历史计划作为背景材料使用。
