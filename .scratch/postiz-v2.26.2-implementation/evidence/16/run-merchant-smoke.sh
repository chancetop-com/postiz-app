#!/bin/sh
# From the repository root after compiling apps/backend. Supply a fresh output
# directory and start the three isolated services described in issue 16 first.
set -eu
out=${1:?supply a new evidence directory}
mkdir "$out"
out=$(cd "$out" && pwd)
fixture=$(cd "$(dirname "$0")" && pwd)

mkdir "$out/bin"
printf '%s\n' '#!/bin/sh' 'exec corepack pnpm "$@"' > "$out/bin/pnpm"
chmod +x "$out/bin/pnpm"
env -i HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" PATH="$out/bin:$PATH" \
  DATABASE_URL=postgresql://postiz:local-only@127.0.0.1:55416/startup16 \
  REDIS_URL=redis://127.0.0.1:56316 TEMPORAL_ADDRESS=127.0.0.1:57216 \
  TEMPORAL_NAMESPACE=default PORT=52916 JWT_SECRET=ticket16-local-synthetic-secret \
  MAIN_URL=http://127.0.0.1:52916 FRONTEND_URL=http://127.0.0.1:52916 \
  NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:52916 BACKEND_INTERNAL_URL=http://127.0.0.1:52916 \
  STORAGE_PROVIDER=local UPLOAD_DIRECTORY="$out/uploads" NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY=/uploads \
  IS_GENERAL=true NOT_SECURED=true CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 \
  DO_NOT_TRACK=1 MASTRA_TELEMETRY_DISABLED=true NODE_OPTIONS="--require=$fixture/loopback.cjs" \
  sh -eu -c '
    fixture=$1
    out=$2
    var/docker/entrypoint.sh node --require "$fixture/mcp-failure.cjs" \
      --experimental-require-module apps/backend/dist/apps/backend/src/main.js > "$out/backend-startup.log" 2>&1 &
    app_pid=$!
    trap "kill $app_pid 2>/dev/null || true; wait $app_pid 2>/dev/null || true" EXIT
    for i in $(seq 1 100); do
      if curl --silent --fail http://127.0.0.1:52916/ >/dev/null; then break; fi
      kill -0 "$app_pid"
      sleep 1
    done
    node "$fixture/merchant-http.cjs" > "$out/merchant-http.log" 2>&1
    grep -q "synthetic local MCP transport failure" "$out/backend-startup.log"
    "$TMPDIR/temporal-sdk-typescript-1.15.0" workflow list --address 127.0.0.1:57216 \
      --namespace default > "$out/temporal.log"
  ' sh "$fixture" "$out"
