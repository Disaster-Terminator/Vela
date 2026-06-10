# AI Runtime 与 Skill 设计

Vela 使用 OpenCode 作为 coding-agent runtime。Vela 的 AI 编排不是另造一个模型循环，而是通过 Vela-managed OpenCode profile、agent prompt、workflow plugin、artifact gate 和 delivery skill 约束 OpenCode 如何交付任务。

## Runtime 设计

```txt
Vela task
  -> Vela-managed OpenCode profile
  -> OpenCode primary session
  -> Vela Pilot
  -> optional Explorer / Reviewer subagent
  -> .vela artifacts
  -> Vela artifact sync / gate
```

一个 Vela task 对应一个 OpenCode primary session。澄清、计划、执行、修复、验证、handoff 都在这条 session 线索下完成。

## Agent

Vela profile 内置以下 agent：

| Agent | 类型 | 职责 | 权限 |
| --- | --- | --- | --- |
| `vela-pilot` | primary | 主要交付 agent，负责澄清、计划、执行、验证、handoff | 可读写、可执行、可提问、可申请权限、可调用指定 subagent |
| `vela-plan` | primary | 规划辅助 agent | 用于计划相关场景 |
| `vela-explorer` | subagent | 只读探索仓库、定位模块、收集证据 | 只读 |
| `vela-reviewer` | subagent | 只读审查计划或改动风险 | 只读 |

Explorer / Reviewer 不能变成第二套工作流。它们只提供证据和审查意见，最终计划、代码改动、commit、handoff 仍由 Pilot 在 primary session 内完成。

## Pilot 规划规则

规划阶段只允许做：

- 阅读需求。
- 探索仓库。
- 识别产品歧义。
- 使用 OpenCode question 向 PM 提问。
- 编写或更新 `.vela/plan.md`。
- 在计划可执行时追加 `<!-- vela:plan-ready -->`。

规划阶段不允许：

- 修改产品源码。
- 修改测试。
- 修改依赖或 lockfile。
- 创建 commit。
- 创建 PR。
- 把计划只写在 assistant 回复里而不落盘。

## PM-facing Question

Pilot 必须区分两类问题：

| 类型 | 归属 | 处理 |
| --- | --- | --- |
| 产品语义、用户可见行为、验收标准、权限、文案、展示位置、失败/空状态 | PM-owned | 用 OpenCode question 上浮 |
| 后端路由、表结构、框架 API、文件组织、测试实现细节 | Agent-owned | 根据仓库约束自行决策并在计划中记录证据 |

不能直接问 PM “数据库字段怎么设计”或“接口路由叫什么”。如果工程选择会影响用户可见行为，应翻译成产品问题再问。

## Plan Ready Marker

`.vela/plan.md` 只有在可执行时才能追加：

```txt
<!-- vela:plan-ready -->
```

追加 marker 后，Pilot 应发起计划后置 question：

- 执行计划。
- 请求高标准审查。
- 修改计划。

用户选择执行后，Vela 将同一个 primary session 推进到执行阶段。

## 执行规则

执行阶段读取 `.vela/plan.md` 并按计划工作。

要求：

- 保持在当前 task worktree 内。
- 保持在当前用户确认范围内。
- 行为变化优先补可跟踪测试或 test seam。
- 验证失败先定位原因，不随机试修。
- 完成前必须运行验证。
- 验证通过后创建本地 commit。
- 写入 `.vela/pr.md`。
- 不由 agent 直接创建 GitHub PR；GitHub PR 由 Vela API gate 后创建。

## `.vela/pr.md`

PR handoff 至少应包含：

- PR title。
- PR body。
- branch。
- commitSha。
- 变更摘要。
- 验证摘要。
- 测试证据。
- 已知风险或用户豁免。

handoff 的 commitSha 必须和当前 worktree HEAD 一致，否则 gate 不能进入 `pr_ready`。

## Skill 设计

Vela 使用两类 skill：

### 1. 内置 workflow skill

由 `packages/opencode-runner` 投影到 Vela-managed OpenCode profile，约束规划、执行、验证和 skill 写作方法。

这些 skill 是 workflow 方法论，不直接替代 Vela API 的状态机和 gate。

### 2. Delivery skill

交付后沉淀的业务方法，放在：

```txt
delivery-skills/
```

dev runtime 会把这些 markdown skill 投影到：

```txt
.opencode/vela/xdg/config/opencode/skills/vela-custom/<slug>/SKILL.md
```

新任务由 OpenCode skill discovery 召回相似方法。

## Skill 边界

Skill 应该描述：

- 适用需求模式。
- 需要检查的 Conduit 模块。
- 常见文件路径。
- 澄清问题清单。
- 决策来源要求。
- 测试和验证建议。
- 常见风险。

Skill 不应该：

- 硬编码某一次任务的最终答案。
- 绕过 `.vela/plan.md`。
- 绕过 OpenCode question。
- 决定 PR-ready。
- 直接规定所有业务文件必须修改。
- 把低风险假设伪装成用户已确认决策。

## Skill 沉淀流程

```txt
task pr_ready / pr_created
  -> Pilot 写 .vela/skill-proposal.md
  -> 用户确认是否沉淀
  -> Vela API 写入 delivery-skills/<slug>.md
  -> dev runtime 下次启动时投影到 OpenCode profile
  -> 后续相似任务可召回
```

## 过程留痕

Vela 应保留以下 AI 过程证据：

- OpenCode session messages。
- tool 调用。
- question 请求和回答。
- permission 请求和处理。
- `.vela/plan.md`。
- `.vela/pr.md`。
- verify report。
- git diff。
- commitSha。
- `model_calls` 中的 provider、model、purpose、latency、token、status。
- delivery memory。
- skill proposal。

这些证据用于 task timeline、PR gate、repair 和后续复盘。

## 合规原则

- API key、token、EP 不提交到仓库。
- `.env` 不提交。
- OpenCode provider secret file 不提交。
- live run 证据目录不提交。
- 用户隐私和内部数据不写入公开文档。
- 如使用官方以外模型，只在 README 或本文件说明用途和配置方式，不写密钥。
