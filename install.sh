#!/usr/bin/env bash
set -euo pipefail
command -v node >/dev/null || { echo "Run from the OmniRoute environment with Node.js available." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -f "$tmp/grevcaching.cjs"; rmdir "$tmp"' EXIT
curl -fsSL 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.5/grevcaching.cjs' -o "$tmp/grevcaching.cjs"
printf '%s  %s\n' 'c24e0d1565777123e65359f8d99f0476e85dcae99871e2c09d42448f91b55b6a' "$tmp/grevcaching.cjs" | sha256sum -c -
node "$tmp/grevcaching.cjs" "$@"
