# Vela

Vela 是一个 **OpenCode-native 的 PM-to-PR 交付层**。

它不重写 Agent runtime。OpenCode 负责会话、工具、Shell、提问、权限和代码执行；Vela 负责任务、worktree、状态投影、产物同步、验证门槛和 PR 创建入口。

一句话：

```txt
一个 Vela Task = 一个目标仓库 worktree + 一个 OpenCode primary session + 一个 Pilot Agent + 一组可信交付状态。
```

## 主链路

```txt
PM 自然语言需求
  -> Vela 创建任务和隔离 worktree
  -> OpenCode Pilot 澄清需求并写 .vela/plan.md
  -> 用户通过 OpenCode question 批准计划
  -> 同一个 session 执行、测试、验证、commit
  -> Pilot 写 .vela/pr.md
  -> Vela 判断 pr_ready
  -> 用户点击创建 PR
```

Vela 的状态不相信模型最后一句“完成了”，只相信可观察事实：plan、question、diff、验证记录、commit、`.vela/pr.md` 和 PR provider 返回结果。

## 快速启动

```bash
pnpm install
cp .env.example .env
pnpm run build
pnpm run test
pnpm run opencode:sync-env
pnpm dev
```

`.env` 至少需要配置：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_OPENCODE_PROVIDER=your-provider-id
VELA_LITELLM_BASE_URL=http://127.0.0.1:4000/v1
VELA_LITELLM_API_KEY=
VELA_OPENCODE_MODEL=your-provider-id/your-model-id
VELA_OPENCODE_MODELS=your-model-id
VELA_GITHUB_PR_PROVIDER=gh
```

检查 OpenCode profile：

```bash
pnpm run opencode:doctor
```

## 工作区

```txt
apps/api                 Vela API、状态机、产物同步、PR 入口
apps/opencode-shell      Vela 定制的 OpenCode shell 前端
packages/opencode-runner OpenCode profile / plugin / session 适配
packages/repo-runner     worktree 和 git 能力
packages/verifier        验证能力
packages/pr              PR provider 抽象
packages/core            共享 schema
packages/storage         存储
```

## 文档

仓内文档只保留一个入口：

- [`docs/README.md`](docs/README.md)

旧计划、旧 handoff、私人交接、过时 trace 和 AI 生成草稿不长期保留。有效结论吸收到当前文档，原文删除。
