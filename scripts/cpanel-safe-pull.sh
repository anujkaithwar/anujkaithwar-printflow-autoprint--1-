#!/usr/bin/env bash
set -euo pipefail

# Safe GitHub -> cPanel update script (zero rebuild, preserves data/ and .env)
BRANCH="${1:-main}"

mkdir -p data/uploads tmp

if [ -f data/store.json ]; then
  cp -f data/store.json "data/store.pre-update.json" || true
fi
if [ -f data/printflow.sqlite ]; then
  cp -f data/printflow.sqlite "data/printflow.pre-update.sqlite" || true
fi

# Discard accidental local modifications on tracked build files (e.g. CRLF diffs)
# Untracked/gitignored runtime files (data/, .env, node_modules/) remain completely untouched.
git fetch origin "$BRANCH"
git reset --hard "origin/$BRANCH"

mkdir -p data/uploads tmp
chmod 755 api data data/uploads || true

# Signal restart if Passenger is also used; PHP Shared Hosting picks up changes immediately
touch tmp/restart.txt
echo "Updated from origin/$BRANCH (PHP API + dist/ ready, data/ preserved, zero rebuild needed)."
