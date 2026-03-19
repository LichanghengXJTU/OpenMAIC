#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if git -C "$ROOT_DIR" remote get-url origin >/dev/null 2>&1; then
  echo "origin already configured:"
  git -C "$ROOT_DIR" remote -v
  exit 0
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "GitHub CLI is not authenticated on this machine."
  echo "Run 'gh auth login' first, then rerun 'pnpm fork:setup'."
  exit 1
fi

gh repo fork THU-MAIC/OpenMAIC --clone=false --remote --remote-name origin

echo "Configured remotes:"
git -C "$ROOT_DIR" remote -v
