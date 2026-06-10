# Vela 架构说明

Vela 是 OpenCode-native 的 PM-to-PR 交付层。它不替代 OpenCode coding-agent runtime，而是在 OpenCode 之上增加任务状态、仓库隔离、交付 artifact、验证门槛和 PR 出口。

## 一句话架构

```txt
PM requirement
  -> Vela task
  -> Conduit worktree
  -> OpenCode primary session
  -> .vela/plan.md
  -> question approval
  -> code / test / verify / commit
  -> .vela/pr.md
  -> pr_ready
  -> GitHub PR
```

## 架构图

```mermaid
flowchart LR
  PM[PM requirement] --> Web[Vela Web]
  Web --> API[Vela API]
  API --> DB[(SQLite task store)]
  API --> Runner[Repo Runner]
  Runner --> Worktree[Conduit task worktree]

  API --> Runtime[OpenCode Runtime Adapter]
  Runtime --> Profile[Vela-managed OpenCode Profile]
  Profile --> Pilot[Vela Pilot]
  Profile --> Explorer[Explorer subagent]
  Profile --> Reviewer[Reviewer subagent]

  Pilot --> Worktree
  Explorer --> Worktree
  Reviewer --> Worktree

  Worktree --> Plan[.vela/plan.md]
  Worktree --> Handoff[.vela/pr.md]
  Worktree --> SkillProposal[.vela/skill-proposal.md]

  API --> Sync[Artifact Sync]
  Plan --> Sync
  Handoff --> Sync
  Sync --> Gate[PR-ready Gate]
  Gate --> PRProvider[GitHub PR Provider]
  PRProvider --> GitHub[GitHub Pull Request]
```

## 模块边界

| 模块 | 位置 | 职责 |
| --- | --- | --- |
| Vela Web | `apps/web` | 首页、任务列表、task console、timeline、question、permission、diff、verify、PR 操作 |
| Vela API | `apps/api` | task API、状态机、runtime binding、artifact sync、repair、PR-ready gate、PR 创建 |
| OpenCode Shell | `apps/opencode-shell` | vendored OpenCode app shell，承载 OpenCode 原生交互和 Vela workspace 面板 |
| Core | `packages/core` | task stage、artifact、runtime timeline、verify、PR handoff 等共享 schema |
| Storage | `packages/storage` | SQLite / Drizzle 存储，保存 task、event、artifact、binding、verify、PR、model call、delivery memory |
| OpenCode Runner | `packages/opencode-runner` | OpenCode profile 文件、agent prompt、workflow plugin、session / permission / question 适配 |
| Repo Runner | `packages/repo-runner` | Conduit worktree 创建、branch、diff、git 状态、运行态 artifact 排除 |
| Verifier | `packages/verifier` | 发现并执行目标仓库验证命令，生成 verify report |
| PR Provider | `packages/pr` | GitHub CLI provider 和 token provider |

## Runtime 边界

OpenCode 负责执行：

- 模型调用和上下文窗口。
- assistant 消息、工具调用、shell 命令。
- 文件读写、编辑和测试命令。
- OpenCode question 与 permission。
- subagent 调用。
- session status、diff、abort。

Vela 负责产品协议：

- 一个 Vela task 绑定一个 Conduit worktree。
- 一个 Vela task 绑定一个 OpenCode primary session。
- task stage 由 Vela API 统一投影。
- `.vela/plan.md` 和 `.vela/pr.md` 是 task artifact。
- PR-ready 必须由 gate 判断，不接受模型口头完成。
- Create PR 只在 gate ready 后出现。
- GitHub token 不进入前端。

## Task Stage

Vela task 使用以下状态：

```txt
created
planning
waiting_question
plan_ready
executing
waiting_permission
verifying
verified
needs_repair
pr_ready
pr_created
failed
cancelled
```

状态含义：

| 状态 | 含义 |
| --- | --- |
| `created` | task 已创建，需求已记录 |
| `planning` | Pilot 正在澄清、探索、编写计划 |
| `waiting_question` | 等待用户回答 OpenCode question |
| `plan_ready` | `.vela/plan.md` 已带 ready marker，可批准执行 |
| `executing` | Pilot 正在按计划修改代码 |
| `waiting_permission` | 等待用户处理权限请求 |
| `verifying` | 正在运行验证 |
| `verified` | 验证通过，但 PR handoff 或 gate 可能尚未完成 |
| `needs_repair` | gate 发现缺口，需要修复 |
| `pr_ready` | plan、diff、verify、commit、handoff 等证据满足 PR gate |
| `pr_created` | GitHub PR 已创建 |
| `failed` | 任务失败 |
| `cancelled` | 任务被取消 |

## Artifact

Vela 主要处理以下 artifact：

| Artifact | 来源 | 作用 |
| --- | --- | --- |
| `plan` | `.vela/plan.md` | 需求理解、澄清审计、决策来源、文件计划、步骤、验证命令 |
| `verify_report` | verifier / plugin | 验证命令、结果、失败原因 |
| `pr_handoff` | `.vela/pr.md` | PR title、body、branch、commitSha、验证摘要、测试证据 |
| `pr_artifact` | PR provider | GitHub PR url、provider payload |
| `change_summary` | API / diff | worktree 相对 base 的实际变更摘要 |
| `execution_run` | API / runtime | 执行运行记录 |

任务 worktree 内的 `.vela/` 是运行态 artifact 区，不应作为目标仓库业务改动提交。repo-runner 和 git 检查需要排除这些运行态文件，PR 只包含 Conduit 业务代码变更。

## Plan Contract

`.vela/plan.md` 是规划阶段唯一可执行计划文件。

计划必须包含：

- 任务阅读。
- 任务理解。
- 澄清审计。
- 决策来源清单。
- 低风险假设。
- 精确文件路径。
- 有顺序的 checklist 步骤。
- 验证命令和预期结果。
- 风险。
- 非目标。
- 验收行为。

只有计划可执行时，Pilot 才能追加：

```txt
<!-- vela:plan-ready -->
```

没有 ready marker 的计划不能进入执行批准。

## PR-ready Gate

`pr_ready` 由 Vela API 统一判断。至少需要以下证据：

- task 绑定到 Conduit worktree。
- task 绑定到 OpenCode primary session。
- `.vela/plan.md` 存在并带 ready marker。
- `.vela/pr.md` 可解析为 PR handoff。
- worktree HEAD 相对 baseSha 存在真实 commit。
- handoff commitSha 与当前 HEAD 一致。
- verify report 或 plugin verification 通过。
- 行为代码变更带有测试文件，或 handoff 记录用户明确测试豁免。
- pending question 清空。
- pending permission 清空。
- PR provider 创建成功后写入 `pr_artifact`。

前端只根据 API snapshot 展示 gate 状态。Create PR 按钮不能绕过 API gate。

## Repair Path

当 gate 未通过时，API 生成缺口清单并进入 repair 路径。常见缺口：

- 没有 ready plan。
- 没有 PR handoff。
- handoff commitSha 过期。
- 没有真实 diff 或 commit。
- 验证失败。
- 行为变更缺少测试证据。
- 仍有 pending question。
- 仍有 pending permission。

Pilot 收到 repair prompt 后，应在同一个 OpenCode primary session 中补计划、补验证、补测试、补 handoff 或继续上浮 question。

## 数据模型

SQLite 保存 Vela 的产品状态。核心表包括：

- `tasks`
- `task_events`
- `artifacts`
- `model_calls`
- `delivery_memories`
- `permission_requests`
- `question_requests`
- `repos`
- `worktrees`
- `execution_runs`
- `task_runtime_bindings`
- `verify_runs`
- `pr_artifacts`

`task_events` 驱动 timeline，`artifacts` 驱动 gate，`task_runtime_bindings` 保证 task、worktree、OpenCode session 的一一绑定关系。

## 设计取舍

### 复用 OpenCode runtime

Vela 不重复实现模型循环、工具执行、权限系统和 shell。成熟 runtime 由 OpenCode 负责，Vela 聚焦在 PM-to-PR 产品协议。

### 一个 task 一个 primary session

澄清、计划、执行、修复、验证、handoff 都围绕同一个 primary session 推进。subagent 只作为 OpenCode session 内部能力，不升级成第二套 Vela task。

### Artifact gate 代替口头完成

模型不能直接宣告任务完成。Vela 必须看到计划、diff、验证、commit、handoff 和权限/问题状态后，才能把 task 推到 `pr_ready`。

### Worktree 隔离

每个 task 使用独立 Conduit worktree，避免任务之间互相污染。运行态 artifact 留在 worktree 的 `.vela/`，业务提交只包含目标仓库代码变更。
