# 当前 PM-to-PR 交付闭环

更新时间：2026-06-10

## 目标

Vela 的当前交付闭环要证明一件事：

```txt
PM 的自然语言需求可以在 Conduit 实仓上变成经过验证、可提交 PR 的真实代码变更。
```

这不是“聊天回答闭环”，而是“仓库写入 + 验证 + commit + PR handoff 闭环”。

## 主流程

```txt
1. 用户在 Vela 创建任务
2. Vela 创建 / 绑定 Conduit worktree
3. Vela 启动或复用 OpenCode server，并生成 Vela profile
4. Vela 创建 OpenCode primary session
5. Pilot 在同一 session 中澄清需求
6. Pilot 检查仓库上下文并写 .vela/plan.md
7. Pilot 标记 <!-- vela:plan-ready --> 并发出 OpenCode-native post-plan question
8. 用户选择“执行计划”
9. 同一个 Pilot session 继续实现、测试、验证
10. Pilot 创建 git commit
11. Pilot 写 .vela/pr.md
12. Vela 同步 plan / verification / commit / pr handoff
13. Vela 判断 pr_ready
14. 用户点击 Create PR
15. Vela API 创建 GitHub PR
```

## 关键设计：一个 session 到底

当前基线不再把 planning 和 execution 做成两个 Vela runtime。

原因：

- OpenCode 已经拥有成熟的 session、tool、question、permission、shell 和 Agent 能力。
- 分裂成 planner/build 两套流程会让 Vela 变重，而且很容易变成 OpenCode 外面的脆弱 prompt 编排。
- 比赛真正要看的不是 Agent 数量，而是 PM-to-PR 真实闭环和可解释的工程抽象。

因此：

```txt
计划、澄清、执行、验证、commit、PR draft 都发生在同一个 OpenCode primary session lineage 中。
```

## 阶段和可信证据

| 阶段 | 触发 | 可信证据 | 不能信什么 |
| --- | --- | --- | --- |
| `planning` | Task 创建并绑定 session | OpenCode session、task binding、worktree cwd | 模型说“我已理解需求” |
| `waiting_question` | Pilot 发出 OpenCode question | question event / stored question request | 前端临时 UI 状态 |
| `plan_ready` | `.vela/plan.md` 有 ready marker 且同步通过 | 完整 plan 文件、`<!-- vela:plan-ready -->`、路径检查 | 只追加 marker 的 edit payload |
| `executing` | 用户批准 post-plan question | 匹配 question id + label + plan_ready | 未匹配的 question reply |
| `verifying` / `verified` | 执行验证命令 | verifier report、plugin evidence、命令 exit code | 最终回答里的“测试通过” |
| `pr_ready` | commit + pr handoff + verification | git commit、`.vela/pr.md`、verification passed | 没有 commit 的 PR 草稿 |
| `pr_created` | Vela API 创建 PR | PR URL / provider result | agent 自己调用 gh pr create |

## post-plan question 合约

计划 ready 后，Pilot 必须使用 OpenCode 原生 `question` 发出三选项决策：

```txt
Header: Vela 下一步
Question: 计划已生成，下一步怎么处理？
Labels:
  - 执行计划
  - 请求高标准审查
  - 修改计划
```

Vela 只把匹配该合约的 question reply 解释为 post-plan decision。

这样做是为了避免把普通澄清问题、权限问题或其他 OpenCode question 错当成“执行计划”。

## 执行阶段合约

用户选择 `执行计划` 后，同一个 Pilot 继续工作。默认要求：

- 按 `.vela/plan.md` 实施。
- 优先补测试或更新验证面，不能只改 UI 让它“看起来对”。
- 运行计划中的验证命令。
- 记录验证结果。
- 验证通过后创建 git commit。
- commit 后写 `.vela/pr.md`。
- 不直接 `git push`。
- 不直接 `gh pr create`。

Vela 的职责是约束和投影，不是替 Pilot 写业务代码。

## PR-ready 门槛

`pr_ready` 至少需要这些条件同时成立：

```txt
ready plan exists
real diff exists
verification passed or explicit waiver exists
commit exists after base SHA
.vela/pr.md exists and references the task
no blocking plugin failure exists
```

如果 verification 状态失败，例如“代码改动后没有重新运行验证”，任务应进入 `needs_repair`，而不是默默停在执行中或错误显示 Create PR。

## 修复态

`needs_repair` 是产品态，不是失败兜底桶。

它应该告诉用户：

- 卡在哪里。
- 哪个 gate 没过。
- 需要 steering 还是重新运行验证。
- Create PR 为什么不可用。

典型原因：

```txt
post_plan_decision_before_plan_ready
plugin_verification_failed
missing_pr_handoff
missing_commit
verification_missing_after_edits
```

## 验证策略

单元测试可以覆盖状态机、schema、事件翻译和 API 行为，但不能单独证明 Agent 效果。

当前验证应分三层：

1. **快速代码门禁**：Vitest / unit tests / package-level tests。
2. **集成门禁**：API + shell + artifact sync + PR-ready gate。
3. **live 端到端验收**：真实 OpenCode session、真实 Conduit worktree、真实验证命令、真实 commit / PR handoff。

mock-heavy 测试只适合保护确定性逻辑，不适合替代 Agent 运行质量判断。

## 前端呈现原则

前端不是第二个 IDE，也不是 ChatGPT 式输出窗口。

它应该清楚呈现：

- 当前 task id 和绑定 session。
- OpenCode questions / permissions。
- `.vela/plan.md` readiness。
- `.vela/pr.md` handoff。
- verifier / repair reason。
- diff / PR 状态。
- `Create PR` 只在 `pr_ready` 后出现或可用。

## 失败时不要怎么做

- 不要用后端重新拼一个“执行提示”绕过同一 session。
- 不要让 agent 最终回答“已完成”就推进状态。
- 不要在没有 commit 的情况下让 PR-ready 通过。
- 不要把任意 question reply 当作计划批准。
- 不要新增大量 mock 来证明 live Agent 行为。
- 不要为了修一个 trace 过拟合一个中文小标题或字符串规则。
