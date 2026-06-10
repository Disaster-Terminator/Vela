# Vela 当前基线

更新时间：2026-06-10

## 结论

Vela 当前不是“自研 Agent 平台”，而是 **OpenCode-native PM-to-PR 交付层**。

它的核心抽象是：

```txt
一个 Vela Task
  = 一个隔离 Conduit worktree
  + 一个 Vela-managed OpenCode profile
  + 一个绑定的 OpenCode primary session
  + 一个 Pilot Agent
  + 一组 Vela 可信状态投影
```

Vela 的价值不在于替 OpenCode 重写模型循环，而在于把 OpenCode 的真实 coding-agent 能力产品化为比赛要求的 PM-to-PR 闭环。

## 当前产品边界

### OpenCode 拥有

- Agent session 和模型循环。
- 工具调用、shell、文件编辑、问题询问、权限请求。
- Primary session 内的 task/subagent 能力。
- OpenCode UI primitives、文件查看、权限交互和 question 机制。

### Vela 拥有

- Vela Task 创建与状态机。
- Conduit worktree 生命周期和路径安全边界。
- Vela-owned OpenCode profile 生成。
- Task 与 OpenCode primary session 的绑定关系。
- `.vela/plan.md`、`.vela/pr.md`、验证状态和 git commit 的同步。
- 前端产品控制面：任务状态、产物、修复原因、Create PR 控制。
- Vela API 创建 PR 的入口。

### Vela 不拥有

- 第二套 chat runtime。
- 独立 planner / builder 双 Agent 产品主线。
- 独立需求 DSL 作为当前主流程硬约束。
- 静态 skill matcher 作为当前执行编排核心。
- 通过最终回答文本判断是否完成。
- 前端自造 IDE 或复制完整 OpenCode runtime。

## 与比赛要求的对齐

比赛 MVP 要求至少跑通一条真实端到端链路：

```txt
PM 自然语言输入
  -> 澄清 Agent
  -> 方案
  -> 模块定位
  -> 代码生成
  -> 写入 Conduit 实仓
  -> Lint / 单测通过率
  -> 提交 PR
```

Vela 当前基线对应关系：

| 比赛要求 | Vela 当前实现口径 |
| --- | --- |
| PM 自然语言输入 | Vela Task 创建后进入 OpenCode primary session |
| 澄清 Agent | Pilot 使用 OpenCode-native `question` 追问 |
| 方案 | Pilot 写 `.vela/plan.md` |
| 模块定位 | 计划中必须包含 inspected repository context 和具体路径 |
| 代码生成 | Pilot 在同一 worktree / session 内执行 |
| 写入 Conduit 实仓 | 任务绑定 Conduit worktree，禁止无关 mock 仓 |
| Lint / 单测 / 验证 | Vela verifier / plugin evidence / planned verification commands |
| 提交 PR | Pilot commit + `.vela/pr.md`，Vela API 创建 PR |

## 为什么不是旧路线

旧路线里曾出现过几类抽象：

- `plan/build` 双阶段 Agent。
- 独立 DSL / static skill matcher 决定业务文件范围。
- PlanAttempt / GateResult 成为产品主状态。
- `context.md` / `questions.md` / `notepad.md` / `evidence.md` 作为 P0 多产物协议。
- 后端根据 plan revision API 反复修计划。

这些抽象的问题是：它们容易把 Vela 做成 OpenCode 外面的第二套 runtime，既重，又难以解释自研边界，还会把可信状态建立在模型自述和脆弱 prompt 协议上。

当前基线选择收窄：

```txt
OpenCode 负责完成工作；Vela 负责让工作可控、可见、可验证、可交付。
```

## 当前稳定产物

任务 worktree 内只承认两个主产物：

```txt
.vela/plan.md
.vela/pr.md
```

### `.vela/plan.md`

计划产物，必须包含：

- 目标和用户可见验收标准。
- 已澄清答案或明确剩余阻塞。
- 已检查的仓库上下文和具体路径。
- 实施范围与非目标。
- 有序执行步骤。
- 验证命令或测试豁免理由。
- 风险和回滚说明。

计划可批准标记：

```txt
<!-- vela:plan-ready -->
```

该标记只是 handoff signal，不是完成证明。Vela 仍必须检查路径、task binding、完整性和状态。

### `.vela/pr.md`

PR handoff 产物，只有在执行、验证、commit 之后才应写入。

它应包含：

- PR 标题。
- PR body。
- 修改摘要。
- 验证命令和结果。
- commit SHA 或分支引用。
- 已知风险。
- Vela task id。

## 当前状态机

核心状态应围绕可观察事实推进：

```txt
planning / waiting_question
  -> plan_ready
  -> executing
  -> verifying / verified
  -> pr_ready
  -> pr_created
```

`pr_ready` 不能只看 Agent 说“完成了”，至少需要：

- 计划已 ready。
- 有真实 diff / change summary。
- 有验证通过或明确 waiver。
- worktree 中存在基于 base SHA 之后的 commit。
- `.vela/pr.md` 已同步为 PR handoff。
- 没有 plugin failure flag 阻止 PR。

## 当前最重要的产品问题

文档和实现都应围绕这几个问题收敛：

1. **闭环可信度**：能否稳定从需求走到 Conduit diff、验证、commit、PR。
2. **状态可解释性**：用户知道现在卡在问题、计划、执行、验证、修复还是 PR。
3. **自研边界可解释**：Vela 不是简单启动 OpenCode，而是提供 task binding、artifact gate、verification projection 和 PR handoff。
4. **测试不过度自欺**：mock-heavy 单测不能证明 Agent 效果，必须保留 live / headed / end-to-end 验收证据。
5. **旧文档不误导新实现**：历史计划、旧 handoff 和私人交接在结论吸收后删除，不能继续占据仓内入口。

## 非目标

P0 不追求：

- 多 Agent OMO team mode。
- 完整 IDE 级右侧工作台。
- 复杂 DSL 编译器。
- 每个需求模式一个重型 Skill class。
- 全自动无人工确认发布。
- 用大量 mock 单测替代真实 Agent 运行验证。
