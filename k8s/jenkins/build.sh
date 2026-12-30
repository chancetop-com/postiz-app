#!/usr/bin/env bash
# Jenkins checks out Postiz under its job workspace, alongside the pnpm store.
set -euo pipefail
unset DATABASE_URL SENTRY_AUTH_TOKEN "${!NEXT_PUBLIC_@}"
export CI=true NEXT_TELEMETRY_DISABLED=1
source k8s/lib/build-cache.sh
node_version=$(build_cache_node_version .)
pnpm_version=$(build_cache_pnpm_version .)
tools="${WORKSPACE:?}/postiz-tools"
mkdir -p "$tools"
if [[ ! -x "$tools/node_modules/.bin/node" || ! -x "$tools/node_modules/.bin/pnpm" ]] ||
   [[ $("$tools/node_modules/.bin/node" --version) != "v$node_version" ||
      $(PATH="$tools/node_modules/.bin:$PATH" "$tools/node_modules/.bin/pnpm" --version) != "$pnpm_version" ]]; then
  (
    cd "$tools"
    printf '%s\n' '{"private":true,"pnpm":{"onlyBuiltDependencies":["node"]}}' > package.json
    pnpm add --save-exact --ignore-workspace "node@$node_version" "pnpm@$pnpm_version"
  )
fi
export PATH="$tools/node_modules/.bin:$PATH"
build_cache_check_node_tools
# The root postinstall generates the Prisma client, including on warm installs.
pnpm install --frozen-lockfile --ignore-scripts=false --store-dir "${WORKSPACE:?}/postiz-pnpm-store"
rm -rf apps/frontend/.next apps/backend/dist apps/orchestrator/dist
NODE_ENV=production NODE_OPTIONS=--max-old-space-size=4096 pnpm run build
