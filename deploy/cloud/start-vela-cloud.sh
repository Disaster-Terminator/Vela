#!/usr/bin/env bash
set -euo pipefail

: "${VELA_LITELLM_API_KEY:?VELA_LITELLM_API_KEY is required}"
: "${VELA_LITELLM_BASE_URL:?VELA_LITELLM_BASE_URL is required}"
: "${VELA_OPENCODE_MODEL:?VELA_OPENCODE_MODEL is required}"
: "${VELA_API_PUBLIC_URL:?VELA_API_PUBLIC_URL is required}"
: "${VELA_WEB_PUBLIC_URL:?VELA_WEB_PUBLIC_URL is required}"
: "${VELA_OPENCODE_PUBLIC_URL:?VELA_OPENCODE_PUBLIC_URL is required}"
: "${VELA_ALLOWED_ORIGINS:?VELA_ALLOWED_ORIGINS is required}"

export VELA_RUNTIME_MODE="${VELA_RUNTIME_MODE:-cloud-single-tenant}"
export VELA_PROJECT_ROOT="${VELA_PROJECT_ROOT:-/app}"
export VELA_RUNTIME_ROOT="${VELA_RUNTIME_ROOT:-/data/runtime}"
export VELA_DATABASE_PATH="${VELA_DATABASE_PATH:-/data/runtime/vela.db}"
export VELA_SANDBOX_REPO_PATH="${VELA_SANDBOX_REPO_PATH:-/app/repos/conduit-realworld-example-app}"
export VELA_GITHUB_BASE_BRANCH="${VELA_GITHUB_BASE_BRANCH:-main}"
export VELA_WORKTREE_REFRESH_BASE="${VELA_WORKTREE_REFRESH_BASE:-0}"
export VELA_WORKTREE_ROOT="${VELA_WORKTREE_ROOT:-/data/worktrees}"
export VELA_TASK_ARTIFACT_ROOT="${VELA_TASK_ARTIFACT_ROOT:-/data/artifacts}"
export VELA_OPENCODE_PROFILE_ROOT="${VELA_OPENCODE_PROFILE_ROOT:-/data/opencode-profile}"
export VELA_LIVE_RUN_ROOT="${VELA_LIVE_RUN_ROOT:-/data/live-runs}"
export VELA_API_PORT="${VELA_API_PORT:-8787}"
export VELA_WEB_PORT="${VELA_WEB_PORT:-5173}"
export VELA_OPENCODE_PORT_START="${VELA_OPENCODE_PORT_START:-4096}"
export VELA_OPENCODE_APP_PORT="${VELA_OPENCODE_APP_PORT:-5174}"
export VELA_OPENCODE_SERVER_URL="${VELA_OPENCODE_SERVER_URL:-http://127.0.0.1:4096}"
export VELA_OPENCODE_SERVER_PUBLIC_URL="${VELA_OPENCODE_SERVER_PUBLIC_URL:-${VELA_API_PUBLIC_URL%/}/opencode-server}"
export VELA_OPENCODE_PROVIDER="${VELA_OPENCODE_PROVIDER:-${VELA_OPENCODE_MODEL%%/*}}"
export VELA_OPENCODE_MODELS="${VELA_OPENCODE_MODELS:-${VELA_OPENCODE_MODEL#*/}}"
export VELA_GITHUB_PR_PROVIDER="${VELA_GITHUB_PR_PROVIDER:-${VELA_GITHUB_TOKEN:+token}}"
export VELA_GITHUB_PR_PROVIDER="${VELA_GITHUB_PR_PROVIDER:-disabled}"
export VELA_OPENCODE_APP_URL="${VELA_OPENCODE_APP_URL:-$VELA_OPENCODE_PUBLIC_URL}"
export VELA_EXPOSE_OPENCODE_SHELL="${VELA_EXPOSE_OPENCODE_SHELL:-1}"
export OPENCODE_DISABLE_PROJECT_CONFIG="${OPENCODE_DISABLE_PROJECT_CONFIG:-true}"
export OPENCODE_DISABLE_CLAUDE_CODE_PROMPT="${OPENCODE_DISABLE_CLAUDE_CODE_PROMPT:-true}"
export OPENCODE_DISABLE_EXTERNAL_SKILLS="${OPENCODE_DISABLE_EXTERNAL_SKILLS:-true}"
export OPENCODE_ENABLE_QUESTION_TOOL="${OPENCODE_ENABLE_QUESTION_TOOL:-true}"

mkdir -p \
  "$VELA_RUNTIME_ROOT" \
  "$(dirname "$VELA_DATABASE_PATH")" \
  "$VELA_WORKTREE_ROOT" \
  "$VELA_TASK_ARTIFACT_ROOT" \
  "$VELA_OPENCODE_PROFILE_ROOT" \
  "$VELA_LIVE_RUN_ROOT"

prepare_sandbox_repo() {
  if [ ! -d "$VELA_SANDBOX_REPO_PATH" ]; then
    echo "Vela sandbox repo not found: $VELA_SANDBOX_REPO_PATH" >&2
    return 1
  fi

  if [ ! -d "$VELA_SANDBOX_REPO_PATH/.git" ]; then
    git -C "$VELA_SANDBOX_REPO_PATH" init -b "$VELA_GITHUB_BASE_BRANCH" >/dev/null
    git -C "$VELA_SANDBOX_REPO_PATH" config user.email "${VELA_GIT_USER_EMAIL:-vela-cloud@example.invalid}"
    git -C "$VELA_SANDBOX_REPO_PATH" config user.name "Vela Cloud"
    git -C "$VELA_SANDBOX_REPO_PATH" add -A
    git -C "$VELA_SANDBOX_REPO_PATH" commit -m "chore: seed vela cloud sandbox" >/dev/null
  fi

  if [ -n "${VELA_GITHUB_TOKEN:-}" ] && [ -n "${VELA_GITHUB_REPOSITORY:-}" ]; then
    git -C "$VELA_SANDBOX_REPO_PATH" remote remove origin >/dev/null 2>&1 || true
    git -C "$VELA_SANDBOX_REPO_PATH" remote add origin "https://x-access-token:${VELA_GITHUB_TOKEN}@github.com/${VELA_GITHUB_REPOSITORY}.git"
  elif [ -n "${VELA_GITHUB_REPOSITORY:-}" ]; then
    git -C "$VELA_SANDBOX_REPO_PATH" remote remove origin >/dev/null 2>&1 || true
    git -C "$VELA_SANDBOX_REPO_PATH" remote add origin "https://github.com/${VELA_GITHUB_REPOSITORY}.git"
  fi
}

prepare_sandbox_repo

node /app/scripts/sync-opencode-profile.mjs \
  --from-env \
  --target-profile-root "$VELA_OPENCODE_PROFILE_ROOT" \
  --env "$VELA_RUNTIME_ROOT/opencode.env" \
  --normalize-remote-http-base-url

pnpm run dev:runtime -- \
  --repo "$VELA_SANDBOX_REPO_PATH" \
  --web \
  --fixed \
  --port "$VELA_API_PORT" \
  --web-port "$VELA_WEB_PORT" \
  --opencode-app-port "$VELA_OPENCODE_APP_PORT" &
runtime_pid=$!

sleep 3
node /usr/local/bin/vela-cloud-proxy.mjs &
proxy_pid=$!

term() {
  kill "$runtime_pid" "$proxy_pid" 2>/dev/null || true
}
trap term INT TERM

wait -n "$runtime_pid" "$proxy_pid"
status=$?
term
wait "$runtime_pid" "$proxy_pid" 2>/dev/null || true
exit "$status"
