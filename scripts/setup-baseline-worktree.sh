#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BASELINE_COMMIT="${1:-${BASELINE_COMMIT:-d69fac4}}"
TARGET_RELATIVE_PATH="${2:-.worktrees/upstream-baseline}"
TARGET_PATH="$ROOT_DIR/$TARGET_RELATIVE_PATH"

git -C "$ROOT_DIR" rev-parse --verify "${BASELINE_COMMIT}^{commit}" >/dev/null

if [ -e "$TARGET_PATH" ]; then
  echo "Worktree path already exists: $TARGET_PATH"
  git -C "$ROOT_DIR" worktree list
  exit 0
fi

mkdir -p "$(dirname "$TARGET_PATH")"
git -C "$ROOT_DIR" worktree add --detach "$TARGET_PATH" "$BASELINE_COMMIT"

echo "Created baseline worktree:"
echo "  path:   $TARGET_PATH"
echo "  commit: $(git -C "$TARGET_PATH" rev-parse HEAD)"
echo
echo "Next steps:"
echo "  1. Copy server-providers.example.yml to server-providers.yml inside the worktree if needed."
echo "  2. Set DEFAULT_MODEL in .env.local or your shell environment."
echo "  3. Run 'pnpm install --frozen-lockfile' inside the worktree before capturing the baseline."
