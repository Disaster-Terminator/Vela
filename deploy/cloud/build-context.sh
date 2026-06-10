#!/usr/bin/env bash
set -euo pipefail

if [ "${1:-}" = "--" ]; then
  shift
fi

root="${1:-$(pwd)}"
target="${2:-/tmp/vela-cloud-context}"
repo="${3:-}"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root_real="$(realpath -m "$root")"
target_real="$(realpath -m "$target")"

if [ -z "$repo" ]; then
  echo "usage: $0 <vela-repo> <target-dir> <sandbox-repo>" >&2
  echo "missing sandbox repo path" >&2
  exit 2
fi

repo_real="$(realpath -m "$repo")"

if [ "$target_real" = "$root_real" ] || [[ "$target_real" == "$root_real/"* ]]; then
  echo "refusing to write build context inside Vela repo: target=$target_real root=$root_real" >&2
  exit 2
fi

if [ "$target_real" = "$repo_real" ] || [[ "$target_real" == "$repo_real/"* ]]; then
  echo "refusing to write build context inside sandbox repo: target=$target_real repo=$repo_real" >&2
  exit 2
fi

rm -rf "$target_real"
mkdir -p "$target_real"

rsync -a --delete \
  --exclude '.git' \
  --exclude '.beads' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'node_modules' \
  --exclude '.opencode' \
  --exclude '.vela' \
  --exclude '.vela-worktrees' \
  --exclude '.vela-live-runs' \
  --exclude 'apps/opencode-shell/vendor/opencode/node_modules' \
  "$root_real/" "$target_real/"

mkdir -p "$target_real/deploy/cloud"

rsync -a --delete \
  --exclude '.git' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'node_modules' \
  "$repo_real/" "$target_real/conduit-realworld-example-app/"

rsync -a --delete \
  "$script_dir/" \
  "$target_real/deploy/cloud/"

echo "$target_real"
