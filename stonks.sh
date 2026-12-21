#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js v22.6+ was not found on PATH." >&2
  echo "Install Node.js LTS from https://nodejs.org/ and try again." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js v22+ is required (found $(node -v))." >&2
  exit 1
fi

if [ "${1:-}" = "--auto" ]; then
  exec node check_alerts.ts
fi

nohup node gui.ts --open >> stonks.log 2>&1 &
echo "Stonks started (PID $!). Logs: $SCRIPT_DIR/stonks.log"
