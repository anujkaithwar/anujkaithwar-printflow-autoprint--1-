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
# Untracked/gitignored runtime files (data/, uploads/, .env, node_modules/) remain untouched.
git fetch origin "$BRANCH"
git reset --hard "origin/$BRANCH"

# Clean any leftover root-extracted ZIP artifacts so root .htaccess serves tracked dist/
rm -f index.html sw.js registerSW.js workbox-*.js CPANEL-README.txt || true
rm -rf assets || true

mkdir -p data/uploads tmp
chmod 755 api data data/uploads || true
chmod 644 .htaccess api/index.php || true

# Signal restart if Passenger is used; Shared PHP Hosting picks up dist/ & api/ immediately
touch tmp/restart.txt
echo "Updated from origin/$BRANCH (PHP API + dist/ ready, data/ preserved, zero extract needed)."
