#!/usr/bin/env bash
# ============================================================
# Tests for the layered source-image runtime contract (ADR-0001).
#
# Fast, static assertions focused strictly on runtime-image contracts:
# toolchain pinning, four-layer Dockerfile split, zero NEXT_PUBLIC_* build
# args, plain Next output, PM2 three-process layout, /api/ healthcheck,
# startup schema sync, and runtime-deps pruning contract.
#
# Never talks to a registry, a cluster or the Docker daemon.
#
# Usage: ./k8s/tests/runtime-contract.test.sh
# ============================================================
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
K8S_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd -- "$K8S_DIR/.." && pwd)"

# shellcheck source=lib/assert.sh
. "$SCRIPT_DIR/lib/assert.sh"

DOCKERFILE="$K8S_DIR/Dockerfile"
ECOSYSTEM="$REPO_ROOT/var/docker/ecosystem.config.cjs"
BUILD_LOCAL="$K8S_DIR/build-local.sh"
BUILD_POSTIZ="$K8S_DIR/build-postiz.sh"
PACKAGE_JSON="$REPO_ROOT/package.json"

EXPECTED_NODE="$(PACKAGE_JSON="$PACKAGE_JSON" node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.env.PACKAGE_JSON, "utf8")).engines.node)')"
EXPECTED_PNPM_SPEC="$(PACKAGE_JSON="$PACKAGE_JSON" node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.env.PACKAGE_JSON, "utf8")).packageManager)')"

# ------------------------------------------------------------
# Toolchain and stage relationships
# ------------------------------------------------------------
assert_contains "Node pin matches package.json" "$DOCKERFILE" "ARG NODE_VERSION=$EXPECTED_NODE"
assert_contains "pnpm pin matches package.json" "$DOCKERFILE" "$EXPECTED_PNPM_SPEC"
assert_contains "builder dependency stage uses full Node" "$DOCKERFILE" 'FROM node:${NODE_VERSION}-bookworm AS deps'
assert_contains "runtime base uses slim Node" "$DOCKERFILE" 'FROM node:${NODE_VERSION}-bookworm-slim AS base'
assert_contains "dependencies use the lockfile" "$DOCKERFILE" "pnpm install --frozen-lockfile"
assert_contains "pruning uses installed dependencies" "$DOCKERFILE" 'FROM ${DEPS_IMAGE} AS deps-prune'
assert_contains "pruning uses the local pnpm store" "$DOCKERFILE" 'CI=true npm_config_offline=true pnpm prune --prod'
assert_contains "app compilation shares the install" "$DOCKERFILE" 'FROM ${DEPS_IMAGE} AS builder'
assert_contains "runtime inherits the checked production dependencies" "$DOCKERFILE" 'FROM ${RUNTIME_DEPS_IMAGE} AS runtime'
for parent in BASE_IMAGE=base DEPS_IMAGE=deps RUNTIME_DEPS_IMAGE=runtime-deps; do
  assert_contains "cloud uses in-file parent $parent" "$DOCKERFILE" "ARG $parent"
done
assert_not_regex "Dockerfile runtime does not re-copy builder node_modules" "$DOCKERFILE" '^COPY[[:space:]]+--from=builder[[:space:]]+/app/node_modules'
assert_contains "Dockerfile builds workspace with pnpm run build" "$DOCKERFILE" "pnpm run build"
assert_contains "Dockerfile copies compiled backend dist" "$DOCKERFILE" "./apps/backend/dist"
assert_contains "Dockerfile copies compiled orchestrator dist" "$DOCKERFILE" "./apps/orchestrator/dist"
assert_contains "Dockerfile copies Prisma schema for startup sync" "$DOCKERFILE" "libraries/nestjs-libraries/src/database/prisma/schema.prisma"
assert_contains "Dockerfile copies startup entrypoint" "$DOCKERFILE" "var/docker/entrypoint.sh"
assert_contains "Dockerfile copies nginx config" "$DOCKERFILE" "var/docker/nginx.conf"
assert_contains "Dockerfile copies PM2 ecosystem config" "$DOCKERFILE" "var/docker/ecosystem.config.cjs"
assert_regex "Dockerfile exposes port 5000" "$DOCKERFILE" '^EXPOSE[[:space:]]+5000$'
assert_regex "Dockerfile uses startup schema-sync entrypoint" "$DOCKERFILE" '^ENTRYPOINT[[:space:]]+\["/app/var/docker/entrypoint\.sh"\]$'
assert_contains "Dockerfile starts nginx and pm2-runtime" "$DOCKERFILE" 'nginx && pm2-runtime ecosystem.config.cjs'

# The frontend postinstall and container entrypoint both execute this helper.
pixel_copies="$(grep -Fc 'COPY apps/frontend/scripts/fetch-pixels.mjs ./apps/frontend/scripts/fetch-pixels.mjs' "$DOCKERFILE")"
assert_eq "the install and runtime stages include the pixel downloader" "$pixel_copies" 2
assert_contains "the pruned runtime loads the Azure Blob SDK" "$DOCKERFILE" 'require("@azure/storage-blob")'

# ------------------------------------------------------------
# Healthcheck: the root route /api/ exists in the backend
# ------------------------------------------------------------
echo "healthcheck"
# Inspect the effective directive, ignoring comments and line wrapping.
healthcheck="$(awk '
  /^[[:space:]]*#/ {next}
  /^[[:space:]]*HEALTHCHECK[[:space:]]/ {active=1; cmd=""}
  active {cmd=cmd " " $0; if ($0 !~ /\\[[:space:]]*$/) active=0}
  END {print cmd}
' "$DOCKERFILE")"
if printf '%s\n' "$healthcheck" | grep -Eq "http://localhost:5000/api/([[:space:]\"']|$)"; then
  ok "HEALTHCHECK hits /api/"
else
  no "HEALTHCHECK hits /api/"
fi

# ------------------------------------------------------------
# No public build configuration; runtime context is the only channel
#
# `next build` must not inline environment values: that would bind the image
# to one environment and bypass the deployment's ConfigMap/Secret. Every
# public value is read at runtime by the server components and delivered to
# client code through VariableContext.
# ------------------------------------------------------------
echo "runtime configuration"

assert_not_contains "Dockerfile declares no NEXT_PUBLIC_* build args" "$DOCKERFILE" "ARG NEXT_PUBLIC_"
assert_not_contains "Dockerfile sets no NEXT_PUBLIC_* env values" "$DOCKERFILE" "ENV NEXT_PUBLIC_"
assert_not_contains "build-local.sh passes no NEXT_PUBLIC_* build args" "$BUILD_LOCAL" "--build-arg NEXT_PUBLIC_"
assert_not_contains "build-postiz.sh passes no NEXT_PUBLIC_* build args" "$BUILD_POSTIZ" "--build-arg NEXT_PUBLIC_"

# Every 'use client' module must take its public environment values from
# VariableContext, never from process.env: a client-side process.env lookup is
# not replaced at runtime and silently evaluates to undefined.
client_reads="$(
  for file in $(grep -rl "'use client'" "$REPO_ROOT/apps/frontend/src" "$REPO_ROOT/libraries" --include='*.ts' --include='*.tsx' 2>/dev/null); do
    grep -oE 'process\.env\.NEXT_PUBLIC_[A-Z0-9_]+' "$file" || true
  done | sed 's/^process\.env\.//' | LC_ALL=C sort -u
)"
assert_eq "client modules do not read NEXT_PUBLIC_* from process.env" "$client_reads" ""

# ------------------------------------------------------------
# Next output: plain `next start`, no standalone
# ------------------------------------------------------------
echo "next output"
assert_contains "Dockerfile keeps the complete .next output" "$DOCKERFILE" "./apps/frontend/.next"
assert_contains "release strips private maps from the whole Next output" "$DOCKERFILE" "find /app/apps/frontend/.next -type f -name '*.map' -delete"
assert_contains "Dockerfile keeps the frontend public directory" "$DOCKERFILE" "./apps/frontend/public"
assert_contains "Dockerfile keeps the frontend package.json" "$DOCKERFILE" "./apps/frontend/package.json"
assert_contains "Dockerfile keeps the frontend next.config.js" "$DOCKERFILE" "./apps/frontend/next.config.js"

# ------------------------------------------------------------
# PM2 process set: three processes, absolute hoisted entry points
# ------------------------------------------------------------
echo "pm2 process set"
if ECOSYSTEM="$ECOSYSTEM" node -e '
  const cfg = require(process.env.ECOSYSTEM);
  const apps = cfg.apps || [];
  const names = apps.map((a) => a.name).sort();
  const by = Object.fromEntries(apps.map((a) => [a.name, a]));
  const checks = [
    [JSON.stringify(names) === JSON.stringify(["backend", "frontend", "orchestrator"]), "three apps: backend, frontend, orchestrator"],
    [by.backend && by.backend.script === "/app/apps/backend/dist/apps/backend/src/main.js", "backend runs the real Nest output path"],
    [by.orchestrator && by.orchestrator.script === "/app/apps/orchestrator/dist/apps/orchestrator/src/main.js", "orchestrator runs the real Nest output path"],
    [by.frontend && by.frontend.cwd === "/app/apps/frontend", "frontend PM2 cwd is explicit"],
    [by.frontend && by.frontend.script === "/app/node_modules/next/dist/bin/next", "frontend runs the hoisted Next entry"],
    [by.frontend && String(by.frontend.args).includes("start -p 4200"), "frontend starts with next start on 4200"],
  ];
  for (const [pass, label] of checks) { console.log((pass ? "ok   " : "FAIL ") + label); }
  process.exit(checks.every(([p]) => p) ? 0 : 1);
'; then
  PASS=$((PASS + 6))
else
  FAIL=$((FAIL + 1))
  FAILED_NAMES+=("pm2 process set")
fi

report_and_exit "runtime-contract"
