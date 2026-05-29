# OpenCode App Vendor Record

Source checkout: `/home/raystorm/projects/opencode`
Upstream repository: `https://github.com/anomalyco/opencode`
Fork source used locally: `https://github.com/Disaster-Terminator/opencode`
Upstream commit: `2e3e8b6d04d39660ec7d70cc0bfcdb44eccbfabe`
License: MIT, copied to `apps/opencode-shell/LICENSE-opencode`

## Copied Source

- `packages/app/src` -> `apps/opencode-shell/src`
- `packages/app/public` -> `apps/opencode-shell/public`
- `packages/app/index.html` -> `apps/opencode-shell/index.html`
- `packages/app/vite.config.ts` -> `apps/opencode-shell/vite.config.ts`
- `packages/app/vite.js` -> `apps/opencode-shell/vite.js`
- `packages/ui` -> `apps/opencode-shell/vendor/opencode/packages/ui`
- `packages/core/src/util` -> `apps/opencode-shell/vendor/opencode/packages/core/src/util`

The vendored `@opencode-ai/core` package is intentionally narrowed to the real
OpenCode frontend utilities imported by app/ui. Do not replace it with stubs;
expand it from upstream source when the app imports more core modules.

## Local Packaging Changes

- `packages/app/package.json` was rewritten as private `@vela/opencode-shell`.
- OpenCode `catalog:` dependencies were pinned to concrete versions compatible
  with this pnpm workspace.
- Unpublished `@opencode-ai/ui` and the narrowed `@opencode-ai/core` are local
  workspace packages under `apps/opencode-shell/vendor/opencode/packages`.
- OpenCode public symlinked assets were copied as regular files so the package
  remains portable outside the upstream monorepo layout.
- `vite.config.ts` adds Solid JSX esbuild options required by pnpm/Vite when
  transforming `virtua/solid`.
- `tsconfig.json` excludes upstream Bun test files from the shell package
  typecheck. Vela can wire those tests separately if it chooses to run upstream
  app tests.
- `patches/virtua@0.49.1.patch` is copied from upstream OpenCode and registered
  in `pnpm-workspace.yaml`.

## Refresh Procedure

1. Sync `/home/raystorm/projects/opencode` to the desired upstream commit.
2. Copy the source paths above into `apps/opencode-shell`.
3. Re-apply the package metadata changes and keep dependency versions aligned
   with the upstream root catalog.
4. Copy any upstream patches used by the app, especially package patches.
5. Run:
   - `pnpm install`
   - `pnpm --filter @vela/opencode-shell typecheck`
   - `pnpm --filter @vela/opencode-shell build`
   - `pnpm run build`
