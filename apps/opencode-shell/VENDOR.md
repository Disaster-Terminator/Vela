# OpenCode App Vendor 记录

来源：

- 上游仓库：`https://github.com/anomalyco/opencode`
- 本地参考 fork：`https://github.com/Disaster-Terminator/opencode`
- 当前上游 commit：`2e3e8b6d04d39660ec7d70cc0bfcdb44eccbfabe`
- License：MIT，副本位于 `apps/opencode-shell/LICENSE-opencode`

## 复制范围

```txt
packages/app/src         -> apps/opencode-shell/src
packages/app/public      -> apps/opencode-shell/public
packages/app/index.html  -> apps/opencode-shell/index.html
packages/app/vite.config.ts -> apps/opencode-shell/vite.config.ts
packages/app/vite.js     -> apps/opencode-shell/vite.js
packages/ui              -> apps/opencode-shell/vendor/opencode/packages/ui
packages/core/src/util   -> apps/opencode-shell/vendor/opencode/packages/core/src/util
```

`@opencode-ai/core` 只复制当前前端实际 import 的工具代码。后续如果 shell 引入更多 core 模块，应从上游补齐真实源码，不要写 stub。

## 本地改动

- `package.json` 改为私有包 `@vela/opencode-shell`。
- OpenCode `catalog:` 依赖固定为当前 workspace 可安装版本。
- 未发布的 `@opencode-ai/ui` 和裁剪后的 `@opencode-ai/core` 放在本包 vendor 目录。
- 上游 public symlink 资产复制为普通文件，避免依赖上游 monorepo 布局。
- `vite.config.ts` 保留 pnpm/Vite 转换 `virtua/solid` 所需的 Solid JSX 配置。
- `tsconfig.json` 排除上游 Bun 测试文件；Vela 不在 shell 包内直接跑上游 app 测试。
- `patches/virtua@0.49.1.patch` 来自上游，并注册在 `pnpm-workspace.yaml`。

## 更新流程

1. 将本地 OpenCode 源码切到目标上游 commit。
2. 按“复制范围”覆盖 `apps/opencode-shell`。
3. 重新应用“本地改动”。
4. 同步上游 app 依赖的 patch。
5. 运行：

```bash
pnpm install
pnpm --filter @vela/opencode-shell typecheck
pnpm --filter @vela/opencode-shell build
pnpm run build
```
