# 运行与排障

本文档说明如何在本地启动 Vela、连接 Conduit、配置 OpenCode runtime、运行验证和定位常见问题。

## 前置依赖

| 依赖 | 说明 |
| --- | --- |
| Node.js | 使用当前仓库 lockfile 支持的版本 |
| pnpm | 仓库声明为 `pnpm@10.11.0` |
| git | 需要支持 worktree |
| Conduit repo | 本地 clone 或 fork |
| OpenCode provider | 通过 OpenCode profile 或 Vela profile 配置 |
| GitHub CLI 或 token | 创建 PR 时使用 |

## 本地目录建议

```txt
workspace/
  Vela/
  conduit-realworld-example-app/
```

Vela `.env` 中配置：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
```

`VELA_WORKTREE_ROOT` 不能和 `VELA_SANDBOX_REPO_PATH` 重叠。

## 安装

```bash
pnpm install
cp .env.example .env
```

## 核心环境变量

```txt
VELA_DATABASE_URL=file:./.vela/runtime/vela.db
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_WORKTREE_ROOT=.vela-worktrees

VELA_OPENCODE_BIN=opencode
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.opencode/vela
VELA_OPENCODE_PROVIDER=your-provider-id
VELA_OPENCODE_MODEL=your-provider-id/your-model-id
VELA_LITELLM_BASE_URL=http://127.0.0.1:4000/v1
VELA_LITELLM_API_KEY=

VELA_GITHUB_PR_PROVIDER=gh
VELA_GITHUB_BASE_BRANCH=main
```

说明：

- `VELA_SANDBOX_REPO_PATH` 指向目标 Conduit 仓库。
- `VELA_WORKTREE_ROOT` 是 Vela 创建 task worktree 的位置。
- `VELA_OPENCODE_PROFILE_ROOT` 是 Vela-managed OpenCode profile，不使用用户全局 OpenCode profile。
- `VELA_OPENCODE_MODEL` 使用 `provider/model` 格式。
- `VELA_GITHUB_PR_PROVIDER=gh` 表示使用本机 GitHub CLI OAuth。
- 使用 token provider 时，通过本地环境变量注入 `VELA_GITHUB_TOKEN`，不要提交密钥。

## OpenCode Profile 初始化

```bash
pnpm run opencode:sync-env
pnpm run opencode:doctor
```

`opencode:sync-env` 会把 Vela workflow 所需的 agent、plugin、skill 写入 Vela-owned OpenCode profile。

`opencode:doctor` 用于检查：

- profile 路径。
- OpenCode config 是否存在。
- provider / model 是否配置。
- Vela agent 是否存在。
- workflow plugin 是否存在。
- 当前 dev runtime 是否使用预期 profile。

## 启动

推荐：

```bash
pnpm dev
```

该命令启动：

- Vela API。
- Vela Web。
- Vela-managed OpenCode server。
- vendored OpenCode app shell。

默认端口：

```txt
Vela Web:       5173
Vela API:       8787
OpenCode Shell: 5174
OpenCode API:   4096
```

如果端口冲突：

```bash
pnpm run dev:runtime -- \
  --repo ../conduit-realworld-example-app \
  --opencode http://127.0.0.1:4096 \
  --port 8792 \
  --web \
  --web-port 5175 \
  --opencode-app-port 5176
```

## Runtime 状态检查

打开：

```txt
http://127.0.0.1:5173/api/runtime/status
```

期望：

```json
{
  "mode": "full_runtime"
}
```

常见状态：

| 状态 | 含义 | 处理 |
| --- | --- | --- |
| `full_runtime` | 可创建真实执行任务 | 正常 |
| `chat_only` | Web 连到非 runtime API 或缺 runtime adapter | 用 `pnpm dev` 重启，检查代理目标 |
| `misconfigured` | 缺少关键环境变量 | 检查 `.env`、Conduit 路径、OpenCode 配置 |
| 404 | Web 代理没有指向 Vela API | 重启 Web，检查 `VELA_API_PROXY_TARGET` |

## 创建任务后的正常现象

1. 首页创建 task。
2. 进入 task console。
3. API 创建 Conduit worktree。
4. OpenCode primary session 绑定到 task。
5. Pilot 进入规划阶段。
6. 需要产品决策时出现 question。
7. 计划 ready 后出现执行批准选项。
8. 执行过程中可能出现 permission。
9. 执行完成后出现 diff、verify、PR handoff。
10. gate ready 后出现 Create PR。

## Live Run

运行：

```bash
pnpm run live
```

查看状态：

```bash
pnpm run live:status
```

停止：

```bash
pnpm run live:stop
```

清理旧运行：

```bash
pnpm run live:prune
```

产物目录：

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

Live run 用于演示和验收，不应把 `.vela-live-runs/` 提交到仓库。

## 质量门槛

基础门槛：

```bash
pnpm run build
pnpm run test
```

涉及类型或 workspace 边界：

```bash
pnpm run typecheck
```

涉及前端交互：

```bash
pnpm run e2e:browser
```

涉及 OpenCode profile：

```bash
pnpm run opencode:doctor
```

涉及完整 PM-to-PR 链路：

```bash
pnpm run live
```

## 常见问题

### 创建 task 后卡住

检查：

```txt
/api/runtime/status
```

如果不是 `full_runtime`，说明当前不是完整 runtime 模式。用 `pnpm dev` 或 `pnpm run dev:runtime -- --web` 启动。

### OpenCode 使用了错误 profile

运行：

```bash
pnpm run opencode:doctor
```

如果提示 running dev runtime 使用 stale profile，停止 dev runtime 后重新启动。

### Web 能打开但 task 没有 runtime binding

通常是 Web 连到了 chat-only API，或 API 启动时缺 `VELA_SANDBOX_REPO_PATH` / `VELA_OPENCODE_SERVER_URL`。

处理：

```bash
pnpm run live:stop
pnpm dev
```

然后重新创建 task。

### PR 按钮不出现

查看 task snapshot 里的 `prReadyGate.reasons`。常见原因：

- `.vela/plan.md` 没有 ready marker。
- `.vela/pr.md` 缺失。
- 没有本地 commit。
- handoff commitSha 和 HEAD 不一致。
- 验证失败。
- 行为变更没有测试证据。
- 仍有 pending question。
- 仍有 pending permission。

修复方式：点击 repair 或继续 steer 当前 task，让 Pilot 在同一个 OpenCode session 中补齐缺口。

### GitHub PR 创建失败

检查：

```bash
gh auth status
```

或检查 token provider 环境变量：

```txt
VELA_GITHUB_PR_PROVIDER
VELA_GITHUB_TOKEN
VELA_GITHUB_REPOSITORY
VELA_GITHUB_OWNER
VELA_GITHUB_REPO
VELA_GITHUB_BASE_BRANCH
```

前端不保存 GitHub token。

### Worktree 路径异常

确认：

- `VELA_SANDBOX_REPO_PATH` 指向真实 Conduit repo。
- `VELA_WORKTREE_ROOT` 不在 Conduit repo 内。
- `VELA_WORKTREE_ROOT` 不与 sandbox repo 重叠。
- 当前用户有读写权限。

## 提交前检查

```bash
pnpm run build
pnpm run test
pnpm run opencode:doctor
```

涉及完整链路时再跑：

```bash
pnpm run live
```
