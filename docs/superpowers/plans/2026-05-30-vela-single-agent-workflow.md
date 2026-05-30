# Vela 单 Agent 任务工作流改造计划

日期：2026-05-30

## 背景

Vela 之前的问题不是单个 UI 或文案问题，而是运行态抽象错位：

- Vela API 试图自己拼 planning prompt。
- artifact 被设计成模型必须填的伪 API 文件。
- 权限配置把真实工具面藏掉，导致模型退化成聊天机器人，甚至出现 unavailable tool。
- 过早设计 planner/executor 多 agent 框架，偏离了当前最该跑通的 OpenCode 单 session 基线。

调研结论见：

```txt
docs/operations/omo-superpowers-single-agent-research.md
```

本计划目标是先把 Vela 做成一个 OpenCode 单 agent 增强层，学习 OMO 单 agent 模式和 Superpowers 的工作流纪律，而不是先复刻 OMO 多 agent。OMO 的具体触发词和内部名字不进入 Vela 产品命名。

## 目标

建立一个最小但正确的运行态：

```txt
主页输入需求
  -> 创建 Vela task 和隔离 worktree
  -> 立即进入 OpenCode task session
  -> 同一个 primary agent 收到 Vela 单 agent 任务工作协议
  -> agent 探索仓库、必要时提问、维护 artifact、实现、验证
  -> Vela 索引 artifact、执行 gate、运行独立 verifier、生成 PR handoff
```

成功标准：

- 不再由 Vela API 自研 planner runtime。
- 不再有计划确认后还要点一次 Run 的矛盾交互。
- OpenCode agent 能看到并使用真实工具。
- 计划来自真实仓库探索和 artifact，而不是提示词泄漏。
- 用户能看到 agent 的自然中文进展、问题、计划、改动和验证证据。
- Vela 保留 task、worktree、profile、artifact、verifier、PR 的产品控制面。

## 非目标

当前阶段不做：

- Prometheus / Atlas 风格多 primary agent 切换。
- Metis / Momus 模型 critique。
- 复杂 team mode。
- 自研 OpenCode 事件流 UI。
- 把 OpenCode shell 拆成 React 组件重写。
- 把本机用户 OpenCode profile 当作 Vela profile 使用。

这些可以作为 P1/P2 增强，但不能阻塞单 agent 基线。

## 核心设计

### 1. 一个任务一个 OpenCode primary session

保持已有边界：

```txt
one Vela task = one worktree = one OpenCode primary session lineage
```

所有理解、探索、澄清、计划、实现、验证都发生在这个 session 内。Vela 不能再创建一个隐藏 planning chat，然后把结果交给 OpenCode。

### 2. Vela 单 Agent 任务协议注入

参考 OMO 单 agent 模式：

- 在 task 首条用户请求进入 OpenCode 前注入 Vela 单 agent 任务协议。
- 注入点优先采用 OpenCode plugin `chat.message` hook。
- 协议内容中文优先。
- 协议不要求模型输出 raw system prompt，不显示给普通用户。

Vela 单 agent 任务协议必须包含：

- 先探索代码库，再判断歧义。
- 歧义影响实现边界时使用 OpenCode Question 或自然追问。
- 启动 durable notepad。
- 定义 scenario contract。
- 生产代码改动必须 TDD 或写明合理豁免；对可测试的生产行为，语法检查、lint、build 不能替代需求级测试。
- 完成前必须有真实表面验证和 Vela verifier 证据。
- 简单任务自己完成；多 agent/delegation 是可选能力，不是默认路径。

### 3. Artifact contract 从四文件改为工作记忆优先

已确认的 P0 artifact workspace：

```txt
.vela/tasks/<taskId>/
  notepad.md
  plan.md
  evidence.md
```

语义：

- `notepad.md`：持续追加的工作记忆，包含 Plan、Scenarios、Now、Todo、Findings、Learnings。
- `plan.md`：用户可读计划，包含目标、边界、修改文件、步骤、验证、风险、需要确认的问题。
- `evidence.md`：需求级测试、RED/GREEN/SURFACE、verifier、diff、PR 等证据。

不再设计 `plan/context/questions/evidence` 四文件作为 P0 默认 artifact。仓库上下文、关键问题、用户回答和决策结论写入 `notepad.md` / `plan.md`；交互问题本身走 OpenCode 原生 Question、permission 或普通 steering，不用 `questions.md` 冒充交互系统。

### 4. 工具面和安全边界

不能把规划做成第二个 Vela planner runtime；但同一个 OpenCode
primary session 内仍然需要阶段权限。OMO 能让模型听话，关键不是更长的
prompt，而是 prompt + permission/hook/gate 共同形成硬边界。

P0 策略：

- 同一个 OpenCode primary session 先进入 planning profile。
- planning profile 允许 read/search/list/lsp，并只允许写
  `.vela/tasks/<taskId>/**/*.md` artifact。
- planning profile 禁止产品源码 edit/write、bash、task/todowrite 和外部目录。
- plan accept 前，Vela 检查 artifact gate、计划质量、行为测试契约，以及
  planning 阶段是否污染产品文件。
- 只有 plan accept 通过后，Vela 才把同一个 OpenCode session 升级到
  execution profile。
- execution profile 允许正常 edit/write 和受控 bash，同时继续 deny/ask
  危险命令、外部目录和嵌套 agent。

这不是两个上下文，也不是另起 planner/executor。它是一个 session 的阶段化
权限边界：先强制产出计划和证据，再允许实现。

### 5. UI 运行态

任务运行态继续以 OpenCode shell 为基线：

- 左侧 transcript / tool event / shell / question / permission 使用 OpenCode 原生能力。
- 右侧文件、diff、artifact、review 使用 OpenCode shell + Vela 增强。
- Vela 首页保留任务入口和任务列表。
- 提交需求后立即进入任务页，不在首页等待模型生成计划。
- task 页需要返回首页入口，避免用户困在 OpenCode shell。
- 前端二开暂缓到后端抽象正确之后；禁止添加未经视觉验收的临时悬浮窗、遮挡层或塑料感控件。

### 6. Vela API 职责

Vela API 只做控制面：

- task 创建；
- worktree 创建；
- Vela-owned OpenCode profile 准备；
- OpenCode server/session lifecycle；
- artifact workspace 路径和索引；
- gate 检查；
- verifier 执行；
- diff/PR handoff；
- 审计记录。

API 不再拥有 planning prompt-packet runtime。

## 实施里程碑

### M0：收敛错误抽象

目标：停止沿错误方向继续扩展。

工作：

- 标记当前 prompt-packet planning 为 legacy/tactical。
- 撤回或重写“预创建四文件 artifact workspace + stage permission profile”的临时补丁。
- 删除 P0 设计中对 `context.md` / `questions.md` 的默认依赖。
- 更新相关架构文档，说明 P0 采用单 agent 任务工作流基线。
- 保留 beads issue `Vela-e7m` 作为跟踪项。

验收：

- 文档明确“不先做 planner/executor 多 agent”。
- 后续实施计划不再依赖 Vela API 自研 planner runtime。

### M1：Vela 单 Agent 任务协议文本

目标：形成可注入的中文工作协议。

工作：

- 新建 Vela 单 agent 任务协议文档或模板。
- 从 OMO 单 agent 模式 prompt 提炼单 agent 规则。
- 从 Superpowers 提炼 brainstorming、planning、TDD、verification 要求。
- 去掉 OMO 中当前 P0 不需要的多 agent 强制委派。
- 加入 Vela-specific task/worktree/artifact/verifier 语义。

验收：

- 协议不会要求模型“复制系统提示词”。
- 协议不会要求模型调用不可用工具。
- 协议默认中文交流。
- 协议明确 artifact 路径和完成证据。
- 协议明确不能只用语法检查、lint 或 build 替代需求级测试。

### M2：OpenCode 原生注入点

目标：用 OpenCode plugin/hook 注入协议，而不是 Vela API 拼 prompt。

工作：

- 在 Vela-owned OpenCode profile 中配置 Vela plugin。
- plugin 监听首条或 task-bound `chat.message`。
- 对绑定了 Vela task 的 session 注入 Vela 单 agent 任务协议。
- 避免重复注入。
- 保留 debug 证据，但默认 UI 不显示 raw prompt。

验收：

- live task 首条消息进入同一个 OpenCode session。
- agent 收到协议后开始探索，而不是直接输出文件全文。
- 刷新/重连不会重复注入。

### M3：Artifact 工作区和索引

目标：让 artifact 成为工作记忆和证据，而不是伪 API。

工作：

- 为每个 task 确定 `.vela/tasks/<taskId>/`。
- 要求 Vela 单 agent 任务协议维护 `notepad.md`、`plan.md`、`evidence.md`。
- Vela API 只索引这些文件并生成 task artifact snapshot。
- artifact gate 检查计划质量、提示词泄漏、文件证据、需求级测试计划和验证命令。

验收：

- agent 运行中能写入/更新 artifact。
- 前端 artifact 面板不再空白。
- 计划不出现 “You are...” 之类 prompt 泄漏。
- artifact 文件不进入业务 diff。
- 不要求生成 `context.md` / `questions.md`；问题交互以 OpenCode 原生机制为准。

### M4：阶段权限和执行升级

目标：避免 agent 在规划阶段直接改产品代码，同时避免计划通过后仍被困在
artifact-only 权限里。

工作：

- 检查并修正 OpenCode agent permission 配置。
- task/planning profile 只允许 `.vela/tasks/**` artifact 写入。
- execution profile 允许正常产品文件 edit/write 和受控 bash。
- plan accept 前阻止 planning session 已经修改产品文件的任务进入执行。
- 复用已有 OpenCode primary session 执行时，先 PATCH session permission 到
  execution profile，再发送 execution prompt。

验收：

- planning 阶段不能修改产品文件或运行 shell。
- plan accept 前如发现产品文件 dirty，任务保持 waiting_user 并返回明确错误。
- 复用 primary session 的执行路径先升级权限，再发送执行 prompt。
- 新建 execution session 仍直接使用 execution profile。

### M5：任务页运行态产品化

目标：恢复 Vela 首页入口，同时任务页复用 OpenCode shell。

工作：

- 首页继续使用 Vela 产品入口，不直接暴露 OpenCode 项目首页。
- 创建任务后立即跳转 task shell。
- OpenCode shell Vela mode 隐藏不相关项目管理入口。
- 增加回到 Vela 首页按钮。
- artifact/PR/verifier 作为 Vela 增强面展示。
- 删除或隐藏当前未经设计验收的丑陋悬浮窗；后续任何任务页二开必须先完成视觉验收。

验收：

- 用户不需要手改 URL 回 5173。
- 任务页不会显示本机 OpenCode profile 的项目管理噪声。
- 运行态比自研前端更接近 OpenCode/Codex desktop 的成熟交互。
- 不出现未经验收的临时悬浮 UI。

### M6：端到端验收

目标：证明 Vela 不只是 OpenCode 套壳，也不是聊天机器人。

至少跑两类任务：

1. 清晰 L2 改动：
   - agent 探索代码；
   - 写 plan/notepad；
   - 真实改文件；
   - 运行测试；
   - Vela verifier 通过；
   - diff 可见。

2. 有设计歧义的 L2 改动：
   - agent 先探索；
   - 识别影响实现边界的问题；
   - 使用 OpenCode Question 或自然追问；
   - 根据回答更新 plan；
   - 再执行。

验收：

- 有截图或 Playwright 证据。
- 有 API/log 证据。
- 有真实 worktree diff。
- 有 verifier 输出。
- 失败时错误可读，不是 raw provider payload。

## 风险和处理

### 风险：只注入 prompt，仍然像聊天机器人

处理：

- 协议必须要求 notepad/scenario/evidence。
- M6 必须用真实 L2 任务验收。
- 如果 agent 仍只输出文件全文，不调用工具，优先检查工具配置和模型兼容性。

### 风险：OpenCode plugin 接入成本高

处理：

- 先做最小 `chat.message` 注入 POC。
- 不在第一步实现完整 hook 体系。
- 保持 Vela API fallback 只用于调试，不作为产品路径。

### 风险：artifact 被写但质量低

处理：

- artifact gate 做 deterministic 检查。
- 缺少目标文件、验证命令、证据时要求同一 session 修订。
- 模型 critique 放到 P1。

### 风险：单 agent 不够强

处理：

- 先证明单 agent 基线。
- 后续可引入 read-only exploration 或 plan review，但必须从属同一 primary session lineage。
- 不允许因为能力焦虑提前引入自研多 agent runtime。

## 已确认设计点

1. P0 采用单 agent 任务工作流基线，而不是 planner/executor 多 agent。
2. `plan/context/questions/evidence` 四文件是未认可的自研抽象，不作为 P0 默认方向。
3. P0 artifact 收敛为 `notepad.md`、`plan.md`、`evidence.md`。
4. 保留真实工具面，用 permission/hook 做边界；单纯禁用工具会导致 agent 退化。
5. 首页保留 Vela 入口，任务页复用 OpenCode shell。
6. 任务页必须提供退回主页的入口。
7. 后端抽象正确前不做未经视觉验收的前端二开，不添加丑陋悬浮窗。

下一步应先把本计划拆成可执行的 TDD 实施计划，再开始代码改造。
