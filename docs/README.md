# Vela 工程文档

更新时间：2026-06-10

Vela 面向《实现一个可以端到端交付全栈项目的“超级个体”》赛题。产品入口是 PM 需求，交付出口是 Conduit 仓库里的可提测 PR。OpenCode 运行 coding-agent runtime，Vela 把 runtime 包装成 task、worktree、artifact、验证和 PR gate。

```txt
PM requirement
  -> Vela task
  -> Conduit worktree
  -> OpenCode primary session
  -> .vela/plan.md
  -> OpenCode question
  -> code / test / verify / commit
  -> .vela/pr.md
  -> pr_ready
  -> GitHub PR
```

## 赛题要求覆盖

| 赛题要求 | Vela 实现 | 状态 |
| --- | --- | --- |
| PM 自然语言输入 | `apps/web` 首页创建 task，`POST /api/tasks` 写入 requirement，随后跳转 task shell | 已覆盖 |
| 澄清 Agent | Vela-managed OpenCode profile 内置 `vela-pilot`，通过 OpenCode `question` 记录澄清、计划批准、权限和 skill 反哺 | 已覆盖 |
| 方案和模块定位 | Pilot 写 `.vela/plan.md`，`<!-- vela:plan-ready -->` 触发 plan artifact，同步到 task snapshot | 已覆盖 |
| 写入 Conduit 实仓 | `packages/repo-runner` 基于 `VELA_SANDBOX_REPO_PATH` 创建 task worktree，分支命名为 `vela/<taskId>` | 已覆盖 |
| Lint / 单测 / 验证 | `packages/verifier` 运行计划里的验证命令，`pr_ready` 读取 verify report、plugin verification 和测试证据 | 已覆盖 |
| 提交 PR | `packages/pr` 支持 GitHub token provider 和 `gh` provider，`POST /api/tasks/:id/pr` 创建 PR artifact | 已覆盖 |
| 前端对话页 + Node 后端 + AI 编排 | `apps/web`、`apps/api`、`packages/opencode-runner` 与 OpenCode profile / plugin 组成三端链路 | 已覆盖 |
| 现场演示 | `pnpm run live` / `pnpm run acceptance:live-pr:*` 生成隔离 live run、固定端口、证据目录和 Playwright 报告 | 已覆盖 |
| 官方豆包资源 | `.env.example` 暴露 OpenCode provider、model、LiteLLM base URL、API key 注入点；密钥留在本地环境 | 已覆盖 |

## 产品边界

OpenCode 运行：

- primary session、subagent、模型选择和模型调用。
- 文件编辑、Shell、测试命令和工具调用。
- `question`、permission、abort、diff、session status。
- OpenCode shell 基础交互。

Vela 管理：

- task、stage、event、artifact、worktree、runtime binding。
- Vela-owned OpenCode profile、Pilot / Explorer / Reviewer agent、workflow plugin。
- `.vela/plan.md`、`.vela/pr.md`、`.vela/skill-proposal.md`。
- artifact sync、PR-ready gate、Create PR / View PR 控制。
- 自定义 delivery skill 的本地资产和 OpenCode profile 投影。

## 交付闭环

1. 用户在 Vela 首页输入 PM 需求。
2. API 创建 task，记录 requirement event。
3. repo-runner 从 Conduit 基准分支创建隔离 worktree。
4. runtime binder 绑定 OpenCode primary session 和 worktree。
5. Vela Pilot 在同一 session 中读取任务、澄清需求、写 `.vela/plan.md`。
6. artifact sync 读取 plan ready marker，把 task 推到 `plan_ready`。
7. Pilot 发出计划决策 question：执行计划、请求高标准审查、修改计划。
8. 用户批准执行后，Vela 通过 OpenCode session 继续同一任务。
9. Pilot 改代码、补测试或记录用户测试豁免、运行验证命令。
10. Pilot 创建本地 commit，写 `.vela/pr.md`。
11. artifact sync 解析 PR handoff、verify report、diff、commit。
12. PR gate 通过后，task 进入 `pr_ready`，前端显示 Create PR。
13. API 创建 GitHub PR，保存 `pr_artifact`，task 进入 `pr_created`。

## PR Gate

`pr_ready` 由 API 统一判断，触发位置在 `apps/api/src/index.ts` 的 artifact sync 和 snapshot 生成逻辑。门槛包含：

- runtime binding 存在，task 绑定到 Conduit worktree。
- `.vela/pr.md` 已解析为 PR handoff。
- 当前 worktree HEAD 相对 baseSha 产生 commit。
- handoff commitSha 与当前 HEAD 一致。
- verify report 通过，或 OpenCode plugin 写入通过状态。
- 行为代码变更带有测试文件，或 handoff 里记录 OpenCode question 用户豁免。
- pending question 和 pending permission 清空。
- plugin verification 与 PR handoff verification 保持通过状态。

前端 snapshot 暴露 `prReadyGate.reasons`，Create PR 按钮只在 gate ready 时出现。失败原因进入 repair 路径，Pilot 收到缺口清单后补验证、补测试、补 handoff 或上浮阻塞 question。

## 评分映射

| 评分项 | 仓库证据 | 说明 |
| --- | --- | --- |
| 技术深度与创新性 30% | Vela-managed OpenCode profile、Pilot / Explorer / Reviewer、workflow plugin、delivery skill projection | 产品选择 OpenCode runtime 作为执行层，把比赛关注点放到交付协议、gate、artifact 和上下文纪律 |
| 工程完整度 25% | `apps/api`、`apps/web`、`apps/opencode-shell`、`packages/repo-runner`、`packages/verifier`、`packages/pr` | task 创建、worktree、session、计划、执行、验证、PR 形成闭环 |
| 业务价值 20% | question gate、PM-facing 澄清、任务列表、运行态日志、diff / verify 面板、PR 状态 | PM 看到需求进度、阻塞问题、代码差异、验证结果和 PR 出口 |
| 代码质量与文档 10% | pnpm workspace、TypeScript、Vitest、Playwright、当前文档 | 包边界清晰，测试覆盖 API、runtime、profile、shell、前端状态 |
| 数据与合规 5% | `.env.example`、本地 profile、SQLite schema、密钥环境变量 | 模型密钥经本地环境注入，公开仓库只保留配置位 |
| 材料完整度 10% | README、工程文档、live run 脚本、证据目录、Playwright report | Demo、视频、架构图、AI 使用说明仍需按提交表补齐最终链接 |

## 加分锚点状态

| 加分锚点 | Vela 命中情况 | 状态 |
| --- | --- | --- |
| 新需求模式新增 1 个 Skill 文件 | `delivery-skills/` 作为本地 skill 根目录，`scripts/dev-runtime.mjs` 投影到 `.opencode/vela/xdg/config/opencode/skills/vela-custom/<slug>/SKILL.md` | 已落地 |
| 暂停 / 修改 / 重跑下游 | stage、question、permission、abort、repair、artifact sync 支持任务停顿和修复；通用事件重放产品化待补 | 部分落地 |
| 跨栈一致性 | OpenCode Pilot 在 Conduit worktree 内执行前后端改动，PR gate 要求验证和测试证据；后端 schema 自动驱动前端类型 / Mock 待补 | 部分落地 |
| 可观测性 | SQLite `model_calls` 记录 provider、model、purpose、latencyMs、promptTokens、completionTokens、totalTokens；监控面板待补 | 部分落地 |
| 业务上下文反哺 | `delivery_memories` 表和 custom skill projection 支持历史结构沉淀与相似流程召回 | 部分落地 |
| 澄清深度 | Vela Pilot 方法要求 PM-facing owner check，通过 OpenCode `question` 保存问题和回答 | 已落地 |

## 实现亮点

Vela 把“模型说完成”改成 artifact gate。`.vela/plan.md`、`.vela/pr.md`、verify report、commit、diff、question、permission、PR provider 返回值进入同一状态机，前端显示来自 API snapshot 的同一份事实。

Vela 复用 OpenCode 原生 session。计划、执行、修复、权限、提问和高标准审查保持在 primary session 线索下，Explorer / Reviewer 作为只读 subagent 介入，产品运行在一套清晰的 agent runtime 上。

Vela 让技能沉淀进入 OpenCode skill discovery。用户同意后生成的 skill 提案保存到本地 `delivery-skills/`，dev runtime 将它投影到隔离 OpenCode profile，新任务通过 skill 召回相似交付方法。

## 演示链路

推荐演示题使用 L1「文章详情页新增字数统计」：

```txt
需求：文章详情页新增字数统计和预计阅读时间，基于 Article.body 计算。
目标仓库：Conduit fork / clone
预期变更：Article detail 前端展示新增指标
验证：前端 build 或相关测试通过
交付：task 进入 pr_ready，点击 Create PR 生成 GitHub PR
```

本地演示命令：

```bash
pnpm install
pnpm run build
pnpm run opencode:sync-env
pnpm dev
```

live 验收命令：

```bash
pnpm run live
pnpm run live:status
pnpm run live:stop
```

live run 产物位于 `.vela-live-runs/<run-id>/`：

```txt
runtime/vela-api.db
worktrees/
opencode-profile/
evidence/
playwright-report/index.html
live-pr.log
status.json
```

## 提交材料清单

| 材料 | 仓库位置或来源 | 当前状态 |
| --- | --- | --- |
| README / 运行说明 | `README.md`、`.env.example`、[`docs/submission-materials/README.md`](submission-materials/README.md) | 已补齐 |
| 系统架构说明 | [`docs/submission-materials/README.md`](submission-materials/README.md)、[`docs/submission-materials/vela-architecture.mmd`](submission-materials/vela-architecture.mmd) | 已补齐 |
| 端到端使用流程 | [`docs/submission-materials/README.md`](submission-materials/README.md) | 已补齐 |
| 在线 Demo / 本地 Demo | `pnpm dev`、`pnpm run live` | 已具备 |
| 演示视频 | 录制 live run 的需求输入、计划批准、执行、验证、PR 创建 | 待提交链接 |
| 源代码仓库链接 | Vela 主仓 + Conduit fork | 待提交链接 |
| AI 使用说明 | [`docs/submission-materials/README.md`](submission-materials/README.md) | 已补齐 |
| 工程难点说明 | [`docs/submission-materials/README.md`](submission-materials/README.md) | 已补齐 |
| 性能指标 | `model_calls` schema、live run logs | 面板待补 |

## 文档维护

仓内长期文档集中到 `docs/README.md`。当前事实进入本文件；API、runtime、gate 的细节进入代码、测试名和少量必要注释；一次性交接、答辩稿、宣传稿留在提交材料目录或外部系统。
