#!/usr/bin/env bash
# Starts the dev server from a non-interactive shell (e.g. `ssh host '~/projects_scripts/catan/scripts/dev.sh'`),
# where mise isn't activated and npm isn't on PATH. Binds to 127.0.0.1 only.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
exec mise exec node@22 -- npm run dev -- --port "${PORT:-5173}" --strictPort
