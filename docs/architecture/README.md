# 架构决策文档

本目录放 **长期有效的架构判断**，不是一次性任务计划。

## 当前应先读

1. [`../current/baseline.md`](../current/baseline.md)：当前产品和工程基线。
2. [`vela-opencode-agent-command-orchestration.md`](vela-opencode-agent-command-orchestration.md)：OpenCode-native 编排决策。

## 当前架构结论

```txt
Vela 是 OpenCode enhancement layer。
OpenCode 拥有通用 agent runtime。
Vela 拥有 PM-to-PR 交付控制面。
```

更具体地说：

- 一个 Vela Task 绑定一个 task worktree。
- 一个 Vela Task 绑定一个 OpenCode primary session lineage。
- OpenCode 负责 agent loop、tool、question、permission、shell。
- Vela 负责 task state、artifact gate、verification projection、PR handoff。
- `.vela/plan.md` 和 `.vela/pr.md` 是当前主产物。
- 前端展示控制面，不重写 IDE/runtime。

## 本目录适合写什么

适合：

- 稳定架构决策。
- 设计取舍。
- 边界说明。
- 非目标。
- 与 OpenCode / OMO / Superpowers 的转译关系。

不适合：

- 今日任务列表。
- 某次 live run 细节。
- Agent 生成的长计划。
- 比赛提交材料。

## 旧架构文档怎么处理

如果旧文档描述的是以下路线，不应继续留在本目录作为可读入口：

- Vela 自研 planner/build agent runtime。
- 独立 DSL 主流程。
- static skill matcher 决定执行边界。
- 多个 markdown artifact 共同组成 P0 协议。
- PlanAttempt / GateResult 作为产品主状态。

仍然有价值的部分，应抽取为当前架构决策或操作复盘；原旧计划、旧 handoff 和过时设计草稿删除，不让读者自行考古。
