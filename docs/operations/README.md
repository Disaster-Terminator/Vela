# 运行与验收文档

本目录放 **运行手册、验收记录、live trace 和故障复盘**。

它回答的问题是：

```txt
这套系统怎么跑？
某次真实运行发生了什么？
失败卡在哪个 gate？
下一次验收应该检查什么？
```

## 当前应先读

- [`../current/delivery-loop.md`](../current/delivery-loop.md)：当前 PM-to-PR 运行闭环。
- [`opencode-omo-evidence.md`](opencode-omo-evidence.md)：OpenCode / OMO 能力证据和 Vela 转译关系。
- [`opencode-profile-config.md`](opencode-profile-config.md)：OpenCode profile 配置相关说明。
- [`runtime-event-mapping.md`](runtime-event-mapping.md)：OpenCode 事件到 Vela 事件的映射。

## live trace 文档怎么读

live trace 只证明“某一次运行的事实”，不自动代表当前产品基线。

例如：

- trace 可以证明某个 question 没有正确映射。
- trace 可以证明 plan ready marker 被错误 gate 阻断。
- trace 可以证明 verification 没跑导致 `needs_repair`。

但 trace 不能直接定义新的架构抽象。稳定结论需要进入：

```txt
docs/current/* 或 docs/architecture/*
```

## 本目录适合写什么

适合：

- 本地启动和 live 验收步骤。
- 端口、环境变量、profile 检查。
- 验证命令和证据路径。
- 某次失败 trace 的事实记录。
- 修复后如何复验。

不适合：

- 当前产品总叙事。
- 长期架构边界。
- 一次性任务计划。
- 比赛提交稿。

## 验收优先级

Vela 的运行验收优先证明：

```txt
真实 Conduit worktree
  -> 真实 OpenCode session
  -> 真实 plan artifact
  -> 真实代码 diff
  -> 真实验证记录
  -> 真实 commit
  -> 真实 PR handoff
```

单测和 mock 可以保护确定性逻辑，但不能替代 live Agent 验收。
