#!/usr/bin/env bash
set -euo pipefail
command -v node >/dev/null || { echo "Run from the OmniRoute environment with Node.js available." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -f "$tmp/grevcaching.cjs"; rmdir "$tmp"' EXIT
curl -fsSL 'https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v1.0.2/grevcaching.cjs' -o "$tmp/grevcaching.cjs"
printf '%s  %s\n' '9f88f196d1fbb2cf7ccaaeeae99fd3bd97e4053544ea01513682b597b2f67aec' "$tmp/grevcaching.cjs" | sha256sum -c -
node "$tmp/grevcaching.cjs" "$@"
