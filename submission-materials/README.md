# Vela 比赛提交材料

更新时间：2026-06-10

## 基础信息与交付链接

| 字段 | 内容 |
| --- | --- |
| 项目名称 | Vela |
| 课题 | 实现一个可以端到端交付全栈项目的“超级个体” |
| 团队名称 | 待填写 |
| 成员名单 | 待填写 |
| 分工说明 | 待填写 |
| 在线 Demo | 待填写；本地演示可使用 `pnpm dev` |
| 演示视频链接 | 待填写 |
| Vela 源码仓库 | 待填写 |
| Conduit fork 仓库 | 待填写 |
| 提交版本 | 待填写最终提交 commit |

## 项目简介

Vela 是 OpenCode-native 的 PM-to-PR 交付层。PM 在 Vela 输入自然语言需求，系统创建 Conduit 隔离 worktree，绑定 OpenCode primary session，由 Vela Pilot 完成需求澄清、计划编写、代码改动、验证、commit 和 PR handoff。Vela API 汇总 `.vela/plan.md`、`.vela/pr.md`、验证记录、diff、commit、OpenCode question、permission 和 GitHub PR 返回值，形成可审计的交付状态。

项目服务于 Conduit 全栈博客仓库。Conduit 的文章、标签、评论、用户资料、收藏、关注等业务对象覆盖常见 PM 需求模式，适合展示从产品描述到可提测 PR 的完整路径。Vela 将 coding-agent 能力沉到 OpenCode runtime，把比赛交付关注点放到任务状态、上下文约束、人工介入、验证门槛和技能沉淀。

## 端到端使用流程

PM 在 Vela 首页输入需求，例如“文章详情页新增字数统计和预计阅读时间”。Vela API 创建 task，并用 repo-runner 从 Conduit 基准分支创建 `vela/<taskId>` worktree。Vela Pilot 在同一个 OpenCode primary session 中读取仓库、识别需求边界、通过 OpenCode question 向 PM 追问产品语义。需求明确后，Pilot 写入 `.vela/plan.md`，追加 ready marker，Vela 将 task 推到 `plan_ready`。PM 在界面中批准执行后，Pilot 在同一 session 内修改代码、补测试或记录测试豁免、运行验证命令并创建本地 commit。Pilot 写入 `.vela/pr.md` 后，Vela 的 PR gate 检查 plan、diff、验证、测试证据、commit、handoff、pending question 和 pending permission。gate 通过后，界面显示 Create PR，Vela API 调用 GitHub provider 创建 pull request，并保存 PR artifact。

## 本地运行与演示方式

### 环境

| 依赖 | 版本或配置 |
| --- | --- |
| Node.js | 以仓库当前 pnpm lockfile 为准 |
| pnpm | `10.11.0` |
| OpenCode | `opencode-ai 1.15.11` |
| 目标仓库 | Conduit fork 或本地 clone |
| 模型 | OpenCode provider 配置，官方资源可接入 doubao-seed-2.0-lite EP |
| PR provider | GitHub CLI OAuth 或 GitHub token |

### 配置

```bash
pnpm install
cp .env.example .env
```

`.env` 关键配置：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_WORKTREE_ROOT=.vela-worktrees
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.opencode/vela
VELA_OPENCODE_PROVIDER=your-provider-id
VELA_OPENCODE_MODEL=your-provider-id/your-model-id
VELA_LITELLM_BASE_URL=http://127.0.0.1:4000/v1
VELA_LITELLM_API_KEY=
VELA_GITHUB_PR_PROVIDER=gh
VELA_GITHUB_BASE_BRANCH=main
```

### 启动

```bash
pnpm run build
pnpm run opencode:sync-env
pnpm dev
```

常用检查：

```bash
pnpm run opencode:doctor
pnpm run test
pnpm run build
```

### live 验收

```bash
pnpm run live
pnpm run live:status
pnpm run live:stop
```

`pnpm run live` 会创建隔离运行目录：

```txt
.vela-live-runs/<run-id>/
  runtime/vela-api.db
  worktrees/
  opencode-profile/
  evidence/
  playwright-report/index.html
  live-pr.log
  status.json
```

演示题推荐使用 L1「文章详情页新增字数统计」。页面从 Vela 首页开始，展示需求输入、OpenCode question、计划批准、执行日志、diff、验证结果、PR-ready 状态和 GitHub PR 链接。

## 技术方案

### 架构图

```mermaid
flowchart LR
  PM[PM requirement] --> Web[Vela web console]
  Web --> API[Vela API]
  API --> DB[(SQLite task store)]
  API --> Runner[Repo runner]
  Runner --> Worktree[Conduit task worktree]
  API --> Runtime[OpenCode runtime adapter]
  Runtime --> Profile[Vela managed OpenCode profile]
  Profile --> Pilot[Vela Pilot]
  Profile --> Explorer[Explorer subagent]
  Profile --> Reviewer[Reviewer subagent]
  Pilot --> Worktree
  Explorer --> Worktree
  Reviewer --> Worktree
  Worktree --> Artifacts[.vela plan pr verification]
  Artifacts --> Gate[PR ready gate]
  Gate --> PR[GitHub PR provider]
  PR --> GitHub[GitHub pull request]
```

### 模块说明

| 模块 | 位置 | 职责 |
| --- | --- | --- |
| Vela Web | `apps/web` | 首页、任务列表、task console、问题卡片、权限卡片、diff / logs / verify 面板、PR 按钮 |
| Vela API | `apps/api` | task API、状态机、runtime binding、artifact sync、PR gate、GitHub PR 创建 |
| OpenCode Shell | `apps/opencode-shell` | Vela 定制 OpenCode shell、Workspace 面板、交付文件和 skill 管理 |
| Core schema | `packages/core` | task stage、artifact、timeline、handoff、verify、PR DTO |
| Storage | `packages/storage` | SQLite / Drizzle 表结构、task event、artifact、model call、delivery memory |
| OpenCode runner | `packages/opencode-runner` | OpenCode SDK / HTTP 适配、Vela profile、Pilot / Explorer / Reviewer、workflow plugin |
| Repo runner | `packages/repo-runner` | Conduit worktree 创建、diff 采集、runtime artifact 排除、worktree 清理 |
| Verifier | `packages/verifier` | package scripts 发现、验证命令执行、缺失脚本识别、verify report |
| PR provider | `packages/pr` | GitHub token provider、GitHub CLI provider、PR artifact |

### 数据与状态

Vela 的任务状态来自 SQLite。核心表包含 `tasks`、`task_events`、`artifacts`、`worktrees`、`execution_runs`、`task_runtime_bindings`、`permission_requests`、`question_requests`、`verify_runs`、`pr_artifacts`、`model_calls` 和 `delivery_memories`。事件用于 task timeline 和恢复，artifact 用于 plan、verify report、PR handoff 和 PR artifact，runtime binding 记录 task 与 OpenCode primary session 的关系。

### PR-ready 门槛

`pr_ready` 由 Vela API 统一判断：

- task 绑定到 Conduit worktree 和 OpenCode primary session。
- `.vela/plan.md` 带 ready marker。
- `.vela/pr.md` 解析出 PR title、body、branch、commitSha 和验证摘要。
- worktree HEAD 相对 baseSha 有 commit。
- handoff commitSha 与当前 HEAD 一致。
- verify report 或 plugin verification 通过。
- 行为代码变更带有测试文件，或 PR handoff 记录用户通过 OpenCode question 认可测试豁免。
- question 与 permission 队列清空。
- GitHub PR provider 创建成功后写入 `pr_artifact`。

### 核心技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React、Vite、Tailwind 风格 CSS、Playwright |
| OpenCode shell | Solid、vendored OpenCode UI、Vite |
| 后端 | Node.js、Fastify、Zod |
| 存储 | SQLite、Drizzle |
| Agent runtime | OpenCode、Vela-managed OpenCode profile、OpenCode `question` / permission / task |
| 验证 | Vitest、Bun test、Playwright、目标仓库 package scripts |
| Git / PR | git worktree、GitHub CLI、GitHub token API |
| 包管理 | pnpm workspace |

## 关键工程难点与处理

### 单一 runtime 线索

Vela 将计划、执行、修复、提问和权限集中到同一个 OpenCode primary session。`task_runtime_bindings` 保存 session ref、worktree、execution run 和 runtime ownership，前端 snapshot 读取同一条线索。Explorer / Reviewer 以只读 subagent 参与探索和审查，主交付仍由 Pilot 推进。

### Artifact gate

PR-ready 由 artifact gate 推动。Vela 读取 `.vela/plan.md`、`.vela/pr.md`、verify report、git diff、commitSha、question、permission 和 plugin status，形成 `prReadyGate.reasons`。前端按 gate 显示 Create PR 或 repair 提示，API 在创建 PR 前再次检查 gate。

### Conduit worktree 隔离

repo-runner 按 task 创建 `vela/<taskId>` 分支和独立 worktree，`VELA_WORKTREE_ROOT` 与 `VELA_SANDBOX_REPO_PATH` 做路径隔离。`.vela/` 运行态产物写入 worktree 本地 exclude，目标仓库提交只包含业务改动。

### Skill 注册与召回

Vela 使用 `delivery-skills/` 存放本地自定义 skill。`scripts/dev-runtime.mjs` 将它投影到 `.opencode/vela/xdg/config/opencode/skills/vela-custom/<slug>/SKILL.md`，OpenCode skill discovery 可在相似任务中召回已沉淀方法。用户在 `pr_ready` 或 `pr_created` 后通过 question 决定是否沉淀。

### 可观测验证

`model_calls` 记录 provider、model、purpose、latencyMs、promptTokens、completionTokens 和 totalTokens。`execution_runs`、`verify_runs`、`task_events` 和 live run 目录共同保留演示证据，Playwright report 可用于现场回放。

## AI 使用说明与合规

Vela 使用 OpenCode 作为 coding-agent runtime。Vela-managed OpenCode profile 内置 `vela-pilot`、`vela-explorer`、`vela-reviewer` 和 workflow plugin。Pilot 拥有规划、执行、提问、权限和 skill 调用能力；Explorer / Reviewer 采用只读权限，用于仓库探索和高标准审查。

模型通过 OpenCode provider 配置接入。官方豆包 EP 可通过 `VELA_OPENCODE_PROVIDER`、`VELA_OPENCODE_MODEL`、`VELA_LITELLM_BASE_URL` 和 `VELA_LITELLM_API_KEY` 注入。API key 保存在本地 `.env` 或部署密钥系统，公开仓库仅保留配置字段。PR 创建凭据通过 GitHub CLI OAuth 或 `VELA_GITHUB_TOKEN` 注入。

AI 过程留痕包括：

- OpenCode session message、tool、question、permission。
- Vela task event 和 runtime timeline。
- `.vela/plan.md` 与 `.vela/pr.md`。
- verify report、git diff、commitSha。
- `model_calls` token、延迟和调用状态。
- custom skill proposal 与 delivery memory。

## 项目亮点

1. Vela 用 artifact gate 管理交付可信度。PR-ready 来自 plan、handoff、验证、测试证据、commit、question、permission 和 GitHub PR artifact。
2. Vela 复用 OpenCode 原生 runtime。任务推进保留在一个 primary session，产品层只管理 task、worktree、artifact、gate 和 PR。
3. Vela 支持业务方法沉淀。交付后的 skill proposal 可进入 `delivery-skills/`，后续相似需求由 OpenCode skill discovery 召回。

## 加分项对应

| 加分项 | 当前支撑 |
| --- | --- |
| 新需求模式新增 Skill 文件 | `delivery-skills/` + profile projection |
| 暂停、修改、修复下游 | stage、question、permission、abort、repair、artifact sync |
| 跨栈一致性 | Pilot 在 Conduit worktree 内统一修改前后端，PR gate 要求验证和测试证据 |
| 可观测性 | `model_calls`、`task_events`、`verify_runs`、live run evidence |
| 业务上下文反哺 | `delivery_memories`、`.vela/skill-proposal.md`、custom skill library |
| 澄清深度 | PM-facing OpenCode question、owner check、计划批准 gate |

## 提交前检查

| 检查项 | 命令或位置 |
| --- | --- |
| 安装依赖 | `pnpm install` |
| 构建 | `pnpm run build` |
| 测试 | `pnpm run test` |
| OpenCode profile | `pnpm run opencode:doctor` |
| 本地演示 | `pnpm dev` |
| live 验收 | `pnpm run live` |
| README | `README.md` |
| 工程说明 | `docs/README.md` |
| 提交材料 | `docs/submission-materials/README.md` |
| 架构图源文件 | `docs/submission-materials/vela-architecture.mmd` |
