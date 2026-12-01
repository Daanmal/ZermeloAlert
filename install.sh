#!/usr/bin/env bash
# Run this file to install and start Zermelo Alert:  bash install.sh
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Zermelo Alert needs Node.js 20.11 or newer, but 'node' was not found."
  echo "Install Node.js from https://nodejs.org/en/download or from your distribution,"
  echo "then run this file again."
  exit 1
fi

if ! node -e 'var v = process.versions.node.split(".").map(Number); process.exit(v[0] > 20 || (v[0] === 20 && v[1] >= 11) ? 0 : 2)' 2>/dev/null; then
  echo "Zermelo Alert needs Node.js 20.11 or newer."
  echo "This computer has an older version, or Node.js is not working."
  echo "Install the current LTS version from https://nodejs.org/en/download"
  echo "or from your distribution, then run this file again."
  exit 1
fi

exec node installer/install.mjs
