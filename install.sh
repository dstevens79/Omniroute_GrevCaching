#!/usr/bin/env bash
set -euo pipefail
command -v node >/dev/null || { echo "Run from the OmniRoute environment with Node.js available." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -f "$tmp/grevcaching.cjs"; rmdir "$tmp"' EXIT
curl -fsSL 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.3/grevcaching.cjs' -o "$tmp/grevcaching.cjs"
printf '%s  %s\n' '54b5350e3f014a26618884cc25086005233b7aa34b19a97ceb30e46597639450' "$tmp/grevcaching.cjs" | sha256sum -c -
node "$tmp/grevcaching.cjs" "$@"
