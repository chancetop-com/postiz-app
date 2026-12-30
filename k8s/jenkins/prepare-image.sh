#!/usr/bin/env bash
# Run in the Jenkins source checkout after build.sh, before db-migration.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
cd "$repo"
mkdir -p -- "${1:?expected an image context directory}"
context=$(cd "$1" && pwd -P)
if [[ "$context" == "$repo" || "$context" == "$repo/"* || -n "$(ls -A "$context")" ]]; then
  echo "Expected an empty image context outside the checkout" >&2
  exit 2
fi

# The hoisted install can be relinked during pruning. Save generated files
# outside node_modules and restore them for both the image and prisma-db-push.
export PATH="${WORKSPACE:?}/postiz-tools/node_modules/.bin:$PATH"
export CI=true npm_config_offline=true npm_config_store_dir="$WORKSPACE/postiz-pnpm-store"
prisma=$(mktemp "$WORKSPACE/prisma.XXXXXXXX")
trap 'rm -f "$prisma"' EXIT
tar -cf "$prisma" node_modules/.prisma node_modules/@prisma/engines
pnpm prune --prod --ignore-scripts
# Unlink before restoring to avoid overwriting hard links to the pnpm store.
tar -Uxf "$prisma"

# ADD unpacks this layer without sending pnpm's workspace-specific shims or
# requiring Azure CLI to traverse hundreds of thousands of dependency files.
tar --exclude='.bin' --exclude='.cache' --exclude='.modules.yaml' \
    --exclude='node_modules/.pnpm*' -cf "$context/node_modules.tar" node_modules

# Include only tracked runtime files. The entrypoint fetches each deployment's
# configured tracking scripts before Next indexes its public directory.
git archive HEAD -- package.json apps/frontend/next.config.js apps/frontend/package.json \
    apps/frontend/public apps/frontend/scripts/{fetch-gtm,fetch-pixels}.mjs \
    var/docker/{entrypoint.sh,nginx.conf,ecosystem.config.cjs} \
    ':(glob,exclude)apps/frontend/public/[gfxl].js' \
    ':(glob,exclude)apps/frontend/public/**/.*' ':(glob,exclude)**/*.map' \
    ':(glob,exclude)**/*.pem' ':(glob,exclude)**/*.key' ':(glob,exclude)**/*.crt' \
    ':(glob,exclude)**/*.p8' ':(glob,exclude)**/*.p12' | tar -xf - -C "$context"
tar --exclude='apps/frontend/.next/cache' --exclude='apps/frontend/.next/*.map' \
    -cf - apps/backend/dist apps/orchestrator/dist apps/frontend/.next | tar -xf - -C "$context"
cp k8s/jenkins/Dockerfile "$context/Dockerfile"
