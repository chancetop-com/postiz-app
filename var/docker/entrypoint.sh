#!/bin/sh
# Jenkins synchronizes the candidate schema before release. Restarts only
# prepare runtime assets and launch the configured command.
set -eu

if [ "$#" -eq 0 ]; then
  echo "entrypoint: refusing to start without an application command" >&2
  echo "usage: $0 <command> [args...]" >&2
  exit 2
fi

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
APP_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
cd "$APP_DIR"

# Prepare the same-origin GTM script before Next indexes its public directory.
if [ -n "${NEXT_PUBLIC_GTM_ID:-}" ] || [ -f apps/frontend/public/g.js ]; then
  node apps/frontend/scripts/fetch-gtm.mjs --runtime
fi

node apps/frontend/scripts/fetch-pixels.mjs --runtime

exec "$@"
