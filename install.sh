#!/usr/bin/env bash
set -euo pipefail
command -v node >/dev/null || { echo "Run from the OmniRoute environment with Node.js available." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -f "$tmp/grevcaching.cjs"; rmdir "$tmp"' EXIT
curl -fsSL 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.0/grevcaching.cjs' -o "$tmp/grevcaching.cjs"
printf '%s  %s\n' '805b97ee9118c0197f4cf0c54673cdcabbb9265766b364d1a1d5deeeedc2f544' "$tmp/grevcaching.cjs" | sha256sum -c -
node "$tmp/grevcaching.cjs" "$@"
