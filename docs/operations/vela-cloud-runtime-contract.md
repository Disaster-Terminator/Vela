# Vela 云运行时合同

日期：2026-06-10

## 目标

Vela 不只是一个 Web 应用。它需要协调任务状态、目标仓库工作树、OpenCode 会话、工具调用、提问、权限、产物、验证和 PR 交付。把 Vela 部署到云上时，必须把这些运行时依赖显式化，不能继续依赖本机默认路径、个人 OpenCode 配置或运维侧脚本里的第二份逻辑。

本文是公开仓库内的产品/运行时合同。不要在本文中写入私人域名、私人路径、令牌、部署日志、个人模型选择或私有仓库名。

## 推荐形态

第一阶段采用单租户运行时：

```text
已认证用户
  -> Vela 公共入口
      -> Vela API
      -> Vela Web
      -> OpenCode server/app
      -> 持久化卷
          - Vela SQLite 数据库
          - 任务产物
          - OpenCode 隔离 profile
          - 任务工作树
```

暂不引入多租户权限、分布式 runner、对象存储或云数据库，除非本地 PR 交付闭环已经稳定且单租户形态不够用。

## 运行模式

云端运行必须显式设置：

```text
VELA_RUNTIME_MODE=cloud-single-tenant
```

云端模式下，缺少公共 URL、允许来源、存储根、目标仓库或 OpenCode 配置时，Vela 应失败关闭，而不是静默回退到本地默认值。

## 公共 URL 与 CORS

云端入口需要显式配置：

```text
VELA_API_PUBLIC_URL
VELA_WEB_PUBLIC_URL
VELA_OPENCODE_PUBLIC_URL
VELA_ALLOWED_ORIGINS
```

要求：

- API 链接和 OpenCode shell 链接使用公共 URL，不使用 loopback 地址。
- 云端 CORS 只允许 `VELA_ALLOWED_ORIGINS`。
- 本地开发可以保留 localhost-only CORS。
- 云端不允许 wildcard CORS。
- 缺失或非法 origin 必须在 readiness 中可见。

## 持久化根

运行时需要显式配置并验证：

```text
VELA_DATABASE_PATH
VELA_SANDBOX_REPO_PATH
VELA_WORKTREE_ROOT
VELA_TASK_ARTIFACT_ROOT
VELA_OPENCODE_PROFILE_ROOT
VELA_LIVE_RUN_ROOT
```

要求：

- 数据库路径可写。
- sandbox repo 存在。
- worktree root 可写，且不与 sandbox repo 重叠。
- artifact root 可写。
- OpenCode profile root 可写。
- live run root 如启用则必须可写。
- readiness 只能报告路径和低基数原因，不能输出密钥、cookie、认证 header 或带密钥的 remote URL。

第一阶段可以使用 SQLite，但必须放在持久化卷上，并由运维侧负责备份策略。

## Readiness / Preflight

`GET /api/runtime/status` 是云端预检端点。云端模式下应报告：

```json
{
  "mode": "cloud-single-tenant",
  "ready": false,
  "checks": {
    "database": { "ok": true },
    "sandboxRepo": { "ok": true },
    "worktreeRoot": { "ok": true },
    "artifactRoot": { "ok": true },
    "opencodeProfileRoot": { "ok": true },
    "opencodeServer": { "ok": false, "reason": "unreachable" },
    "prProvider": { "ok": true, "mode": "token" },
    "publicUrls": { "ok": true },
    "allowedOrigins": { "ok": true }
  },
  "missing": ["VELA_OPENCODE_SERVER_URL"]
}
```

规则：

- 云端模式未 ready 时，创建需要 runtime binding 的任务应失败关闭。
- 预检输出不能包含完整环境变量、令牌、cookie、认证 header 或 secret-bearing remote。
- reason 应适合监控系统采集，例如 `missing`、`misconfigured`、`unreachable`、`disabled`。

## OpenCode Profile 唯一事实

Vela 使用隔离 OpenCode profile，默认位置由 `VELA_OPENCODE_PROFILE_ROOT` 控制。

公开仓库内唯一的 profile 生成入口是：

```bash
pnpm run opencode:sync-env
```

该命令等价于：

```bash
node scripts/sync-opencode-profile.mjs --from-env
```

它读取以下显式配置：

```text
VELA_OPENCODE_PROVIDER
VELA_LITELLM_BASE_URL
VELA_LITELLM_API_KEY
VELA_OPENCODE_MODEL
VELA_OPENCODE_MODELS
VELA_OPENCODE_PROFILE_ROOT
```

生成内容：

- `opencode.json`：provider/model 元数据，以及 Vela workflow agents/plugins/skills。
- profile 内本地 key file：`opencode.json` 只保存 `{file:...}` 引用，不保存明文 key。
- workflow prompt、plugin、skill 文件：来自 `packages/opencode-runner`。

fresh clone 后如果 `packages/*/dist` 不存在，脚本会先执行最小构建，再生成 profile。云端 entrypoint 必须调用这个脚本，不能手写第二份 `opencode.json` 模板。

## OpenCode 进程边界

边界如下：

- OpenCode 拥有 session、tool、question、permission、shell 和 terminal 行为。
- Vela 拥有任务状态、runtime binding、profile 生成、产物同步、readiness 和产品 API。
- 云端支持不能新增第二套 Vela 自研 agent 控制层来替代 OpenCode 会话语义。

## GitHub / PR Provider

云端不能依赖宿主机 `~/.config/gh`。云端 PR provider 使用：

```text
VELA_GITHUB_PR_PROVIDER=token | disabled
VELA_GITHUB_TOKEN
VELA_GITHUB_REPOSITORY
VELA_GITHUB_OWNER
VELA_GITHUB_REPO
VELA_GITHUB_BASE_BRANCH
```

要求：

- `token` 模式使用 `VELA_GITHUB_TOKEN` 调 GitHub API，并保证任务工作树的 `origin` 可 push。
- `disabled` 模式明确表示只产出 handoff，不创建 PR。
- readiness 只报告 provider 是否配置完整，不输出 token。
- PR 失败不能泄露 token 或 token-auth remote。

## 云端启动入口

Vela 仓库维护云端 wrapper：

```text
deploy/cloud/Dockerfile
deploy/cloud/Dockerfile.hotfix
deploy/cloud/build-context.sh
deploy/cloud/start-vela-cloud.sh
deploy/cloud/vela-cloud-proxy.mjs
```

构建上下文命令：

```bash
pnpm run cloud:build-context -- <vela-repo> <target-dir> <sandbox-repo>
```

约束：

- `target-dir` 不能位于 Vela 仓库或 sandbox repo 内。
- 构建上下文不能包含 `.git`、`.env*`、`.opencode`、`.beads`、`.vela*`、`node_modules`。
- sandbox repo 的原始 `.git` 不进入镜像。
- 容器启动时如 sandbox repo 没有 Git 仓库，可初始化一个本地 seed commit。
- 如配置了 `VELA_GITHUB_TOKEN` 和 `VELA_GITHUB_REPOSITORY`，entrypoint 可在运行时配置 token-auth `origin`；该 token 只能存在于运行时环境或临时 `.git/config`，不能进入镜像层或 tracked 文件。

## 本地恢复入口

fresh clone 后的最低恢复路径：

```bash
pnpm install --frozen-lockfile
pnpm run opencode:sync-env
pnpm run opencode:doctor
pnpm run dev:runtime -- --repo <sandbox-repo> --web --fixed
```

`opencode:doctor` 应能看到：

- `configExists: yes`
- `configModel` 与 `VELA_OPENCODE_MODEL` 一致
- provider model map 包含默认模型
- key file 存在，但只输出指纹，不输出明文

## 非目标

- 多租户授权模型。
- 分布式 runner 调度。
- 云数据库迁移。
- 对象存储产物系统。
- 替换 OpenCode 的 session/tool/question/permission 语义。
- 把私人部署资源名、私人路径、个人模型选择或密钥写入公开仓库。
