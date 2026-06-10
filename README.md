# Vela

Vela 是 OpenCode-native 的 PM-to-PR 交付层。

OpenCode 运行 coding-agent session、模型循环、工具、Shell、提问、权限和代码执行。Vela 管理任务、Conduit worktree、状态投影、交付产物、验证门槛和 PR 创建入口。

```txt
Vela Task
  = Conduit worktree
  + OpenCode primary session
  + Vela Pilot agent
  + .vela/plan.md
  + .vela/pr.md
  + verification / commit / PR gate
```

## 交付链路

```txt
PM 输入自然语言需求
  -> Vela 创建 task 和隔离 worktree
  -> Pilot 在 OpenCode primary session 中澄清需求
  -> Pilot 写 .vela/plan.md
  -> 用户通过 OpenCode question 批准执行
  -> 同一 session 改代码、跑验证、创建 commit
  -> Pilot 写 .vela/pr.md
  -> Vela 检查 pr_ready
  -> 用户点击 Create PR
  -> Vela API 创建 GitHub PR
```

`pr_ready` 读取可观察证据：ready plan、真实 diff、验证记录、跟踪测试或用户豁免、本地 commit、`.vela/pr.md`、pending question / permission 状态、PR provider 返回结果。

## 快速启动

```bash
pnpm install
cp .env.example .env
pnpm run build
pnpm run test
pnpm run opencode:sync-env
pnpm dev
```

`.env` 需要连接本地 Conduit 仓库、OpenCode server、模型和 PR provider：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.opencode/vela
VELA_OPENCODE_PROVIDER=your-provider-id
VELA_OPENCODE_MODEL=your-provider-id/your-model-id
VELA_LITELLM_BASE_URL=http://127.0.0.1:4000/v1
VELA_LITELLM_API_KEY=
VELA_GITHUB_PR_PROVIDER=gh
```

检查 OpenCode profile：

```bash
pnpm run opencode:doctor
```

## 工作区

```txt
apps/api                 Vela API、状态机、artifact sync、PR 入口
apps/web                 Vela home、task console、diff / logs / verify 面板
apps/opencode-shell      Vela 定制 OpenCode shell 与 Workspace 面板
packages/opencode-runner OpenCode profile、agent、plugin、session 适配
packages/repo-runner     Conduit worktree 和 git 能力
packages/verifier        验证命令发现与执行
packages/pr              GitHub PR provider
packages/core            共享 schema
packages/storage         SQLite / Drizzle 存储
```

## 工程文档

比赛要求、功能覆盖、加分锚点、演示链路和材料清单集中在：

- [`docs/README.md`](docs/README.md)
