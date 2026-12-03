#!/usr/bin/env bash
set -euo pipefail

# Keeps cPanel root .htaccess safe for Node.js (Phusion Passenger -> app.cjs)
# by preventing Apache/LiteSpeed from serving the raw Vite root index.html,
# while preserving cPanel's CLOUDLINUX PASSENGER CONFIGURATION and custom directives.

HTACCESS_FILE="${1:-.htaccess}"
TMP_CLEAN="$(mktemp "${TMPDIR:-/tmp}/pf-htaccess.XXXXXX")"
trap 'rm -f "$TMP_CLEAN"' EXIT

if [ -f "$HTACCESS_FILE" ]; then
  awk '
    BEGIN { in_pf=0; in_old_hdr=0 }
    /^[[:space:]]*# BEGIN PRINTFLOW NODEJS ROOT/ { in_pf=1; next }
    /^[[:space:]]*# END PRINTFLOW NODEJS ROOT/ { in_pf=0; next }
    in_pf { next }
    /^[[:space:]]*DirectoryIndex[[:space:]]+index\.html/ { next }
    /^[[:space:]]*Options[[:space:]]+-Indexes/ { next }
    /^[[:space:]]*# Preserve Authorization Bearer header on cPanel/ { next }
    /^[[:space:]]*# Block direct web access to sensitive internal/ { next }
    /^[[:space:]]*# Support \/admin and \/admin\/ trailing-slash/ { next }
    /^[[:space:]]*# Serve existing static files/ { next }
    /^[[:space:]]*# Never return index\.html for missing/ { next }
    /^[[:space:]]*# SPA fallback for React frontend/ { next }
    /^[[:space:]]*RewriteCond[[:space:]]+%\{HTTP:Authorization\}/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\.\*[[:space:]]+-[[:space:]]+\[E=HTTP_AUTHORIZATION/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\^admin\// { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\^admin\/\?\$/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\^[[:space:]]+index\.html/ { next }
    /index\.html[[:space:]]+\[L\]/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\\\.\(js\|mjs\|css/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\^\(config\|storage\|data\|dist-server/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\^\(\\\.env\|\\\.npmrc\|store\\\.json/ { next }
    /^[[:space:]]*RewriteCond[[:space:]]+%\{REQUEST_FILENAME\}[[:space:]]+-f/ { next }
    /^[[:space:]]*RewriteCond[[:space:]]+%\{REQUEST_FILENAME\}[[:space:]]+-d/ { next }
    /^[[:space:]]*RewriteRule[[:space:]]+\^[[:space:]]+-[[:space:]]+\[L\]/ { next }
    { lines[++n]=$0 }
    END {
      # Drop empty <IfModule ...> </IfModule> shells left after stripping legacy public/.htaccess lines
      for (i=1; i<=n; i++) {
        if (lines[i] ~ /^[[:space:]]*<IfModule[[:space:]]+mod_rewrite\.c>/ && i+1<=n && lines[i+1] ~ /^[[:space:]]*RewriteEngine[[:space:]]+On/ && i+2<=n && lines[i+2] ~ /^[[:space:]]*<\/IfModule>/) {
          i += 2; continue
        }
        if (lines[i] ~ /^[[:space:]]*<IfModule[^>]*>/ && i+1<=n && lines[i+1] ~ /^[[:space:]]*<\/IfModule>/) {
          i += 1; continue
        }
        out[++m] = lines[i]
      }
      last=m
      while (last > 0 && out[last] ~ /^[[:space:]]*$/) last--
      for (i=1; i<=last; i++) print out[i]
      if (last > 0) print ""
    }
  ' "$HTACCESS_FILE" > "$TMP_CLEAN"
fi

cat <<'EOF' >> "$TMP_CLEAN"
# BEGIN PRINTFLOW NODEJS ROOT
Options -Indexes
<IfModule mod_dir.c>
  DirectoryIndex disabled
</IfModule>
<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteCond %{HTTP:Authorization} .
  RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]
  RewriteCond %{REQUEST_URI} !/src/assets/
  RewriteRule ^(src|data|config|scripts|windows-client|android-client|node_modules)/ - [F,L]
  RewriteRule ^(\.env|\.npmrc|store\.json|composer\.json|package\.json|package-lock\.json|bun\.lock|app\.cjs|server\.ts|tsconfig\.json|vite\.config\.ts) - [F,L]
  RewriteCond %{THE_REQUEST} \s/.*index\.html[\s?]
  RewriteCond %{REQUEST_URI} ^(.*/)index\.html$
  RewriteRule ^index\.html$ %1 [R=302,L]
</IfModule>
# END PRINTFLOW NODEJS ROOT
EOF

cp "$TMP_CLEAN" "$HTACCESS_FILE"
