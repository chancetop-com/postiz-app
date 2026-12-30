# Local builds can select cached stages. Jenkins uses k8s/jenkins/Dockerfile.
ARG NODE_VERSION=22.24.0
ARG BASE_IMAGE=base
ARG DEPS_IMAGE=deps
ARG RUNTIME_DEPS_IMAGE=runtime-deps
ARG COMPILED_IMAGE=builder

FROM node:${NODE_VERSION}-bookworm-slim AS base

RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx curl \
 && rm -rf /var/lib/apt/lists/*

# Use the same pinned pnpm as the builder and the root package manifest.
ARG PNPM_PACKAGE=pnpm@10.6.1
RUN npm --no-update-notifier --no-fund --global install "$PNPM_PACKAGE" pm2 \
 && npm cache clean --force

# The image runs as root: the deployment mounts the /uploads PVC and expects
# to write there. Preserve the existing root/volume permission model.
RUN addgroup --system www \
 && adduser --system --ingroup www --home /www --shell /usr/sbin/nologin www \
 && mkdir -p /www /uploads /app /var/log/nginx \
 && chown -R www:www /www /uploads /var/lib/nginx /var/log/nginx /app

WORKDIR /app

FROM node:${NODE_VERSION}-bookworm AS deps

WORKDIR /app

# Toolchain pinned to match root package.json engines.node and packageManager.
ARG PNPM_PACKAGE=pnpm@10.6.1
RUN npm install --no-update-notifier --no-fund --global "$PNPM_PACKAGE" \
 && npm cache clean --force

# Copy only dependency manifests, workspace configuration, frontend postinstall
# helper, and Prisma schema so business code edits never invalidate this layer.
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/commands/package.json ./apps/commands/package.json
COPY apps/extension/package.json ./apps/extension/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY apps/frontend/scripts/fetch-gtm.mjs ./apps/frontend/scripts/fetch-gtm.mjs
COPY apps/frontend/scripts/fetch-pixels.mjs ./apps/frontend/scripts/fetch-pixels.mjs
COPY apps/orchestrator/package.json ./apps/orchestrator/package.json
COPY apps/sdk/package.json ./apps/sdk/package.json
COPY libraries/nestjs-libraries/src/database/prisma/schema.prisma \
     ./libraries/nestjs-libraries/src/database/prisma/schema.prisma

# Frozen install generates the pinned Prisma client via root postinstall (local
# pinned CLI, no database connection). Explicitly ensure @prisma/engines
# binaries exist as well because root pnpm.onlyBuiltDependencies skips its
# postinstall script. The runtime dependency checks run offline.
RUN pnpm config set store-dir /pnpm-store \
 && pnpm install --frozen-lockfile \
 && node -e 'require("@prisma/engines").ensureBinariesExist().catch((err) => { console.error(err); process.exit(1); })'

FROM ${DEPS_IMAGE} AS deps-prune

WORKDIR /app

# Preserve generated Prisma client (.prisma) and downloaded Prisma engine
# binaries across `pnpm prune --prod`: with node-linker=hoisted, pnpm prune
# prompts interactively to relink node_modules and silently no-ops in non-TTY
# builds unless CI=true is set, and npm_config_offline=true reuses /pnpm-store
# without stalling on skipped cross-platform optional packages.
RUN set -eu \
 && test -d /app/node_modules/.prisma \
 && cp -a /app/node_modules/.prisma /tmp/.prisma \
 && mkdir -p /tmp/.prisma-engines \
 && find /app/node_modules/@prisma/engines -maxdepth 1 \
      \( -name 'libquery_engine-*' -o -name 'schema-engine-*' -o -name 'query-engine-*' \) \
      -exec cp -a {} /tmp/.prisma-engines/ \; \
 && test -n "$(find /tmp/.prisma-engines -maxdepth 1 -name 'schema-engine-*')" \
 && CI=true npm_config_offline=true pnpm prune --prod --ignore-scripts \
 && test ! -e /app/node_modules/eslint \
 && rm -rf /app/node_modules/.prisma \
 && mv /tmp/.prisma /app/node_modules/.prisma \
 && cp -a /tmp/.prisma-engines/. /app/node_modules/@prisma/engines/ \
 && rm -rf /tmp/.prisma-engines

# ===== Stage 2: slim runtime dependencies layer =====
FROM ${BASE_IMAGE} AS runtime-deps

WORKDIR /app

COPY --from=deps-prune /app/node_modules ./node_modules
COPY --from=deps-prune /app/package.json ./package.json

# Verify offline on the slim runtime base that:
#   1. the pinned local Prisma CLI executes without devDependencies or network
#   2. both Query Engine and Schema Engine resolve locally from @prisma/engines
#   3. the preserved Prisma client and the Azure Blob SDK load after pruning
RUN set -eu \
 && CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 \
    HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY= \
    /app/node_modules/.bin/prisma --version > /tmp/prisma-version.txt \
 && cat /tmp/prisma-version.txt \
 && test "$(awk '$1 == "prisma" && $2 == ":" {print $3}' /tmp/prisma-version.txt)" = "$(node -p 'require("./package.json").dependencies.prisma')" \
 && grep -Eq '^Query Engine \(Node-API\)[[:space:]]*:.*@prisma/engines/' /tmp/prisma-version.txt \
 && grep -Eq '^Schema Engine[[:space:]]*:.*@prisma/engines/' /tmp/prisma-version.txt \
 && rm -f /tmp/prisma-version.txt \
 && node -e 'const { PrismaClient } = require("@prisma/client"); if (typeof PrismaClient !== "function") process.exit(1);' \
 && node -e 'const { BlobServiceClient } = require("@azure/storage-blob"); if (typeof BlobServiceClient !== "function") process.exit(1);'

FROM ${DEPS_IMAGE} AS builder

WORKDIR /app

# Source inputs and TypeScript configs from the repository root.
# Dependency manifests, lockfile, hoisted node_modules, and generated Prisma
# client are inherited from ${DEPS_IMAGE}.
COPY tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY libraries ./libraries

# No NEXT_PUBLIC_* build arguments. `next build` would inline them into the
# browser bundle, which would bind the image to one environment and take the
# value away from the deployment's ConfigMap/Secret. Environment configuration
# (backend URL, upload directory, SSO parent origins, OAuth branding, tracking
# ids, Sentry DSN, version) is read at runtime by the server components and
# delivered to client code through VariableContext.

# The optional uploader reads the maps from this exact compiler image.
COPY var/docker/upload-sourcemaps.sh /app/var/docker/upload-sourcemaps.sh
ARG COMPILED_IMAGE
ARG SENTRY_BUILD_SOURCEMAPS=0
ARG SENTRY_RELEASE
ARG NODE_ENV=production
ENV NODE_ENV=$NODE_ENV

RUN if [ "$COMPILED_IMAGE" = builder ]; then \
      NODE_OPTIONS="--max-old-space-size=4096" pnpm run build && rm -rf apps/frontend/.next/cache; \
    fi

FROM ${COMPILED_IMAGE} AS release-files
ARG COMPILED_IMAGE
# The compiler keeps Turbopack's hashed map URLs for sentry-cli. Strip the
# trailing browser hints after upload unless the build uses subresource integrity.
RUN if [ "$COMPILED_IMAGE" != builder ] && [ ! -f /app/apps/frontend/.next/server/subresource-integrity-manifest.json ]; then \
      find /app/apps/frontend/.next/static -type f \( -name '*.js' -o -name '*.css' \) \
        -exec sed -i -e '$s|^//[#@] sourceMappingURL=.*$||' -e '$s|/\*[#@] sourceMappingURL=[^*]*\*/$||' {} +; \
    fi \
 && find /app/apps/frontend/.next -type f -name '*.map' -delete

FROM ${RUNTIME_DEPS_IMAGE} AS runtime

WORKDIR /app

# Build artifacts: real Nest output paths + the complete non-standalone Next
# output, its static assets, public directory, and the config/package files
# that `next start` loads from apps/frontend.
COPY --from=release-files /app/apps/backend/dist ./apps/backend/dist
COPY --from=release-files /app/apps/orchestrator/dist ./apps/orchestrator/dist
COPY --from=release-files /app/apps/frontend/.next ./apps/frontend/.next
COPY --from=release-files /app/apps/frontend/public ./apps/frontend/public
COPY apps/frontend/scripts/fetch-gtm.mjs ./apps/frontend/scripts/fetch-gtm.mjs
COPY apps/frontend/scripts/fetch-pixels.mjs ./apps/frontend/scripts/fetch-pixels.mjs
COPY --from=release-files /app/apps/frontend/package.json ./apps/frontend/package.json
COPY --from=release-files /app/apps/frontend/next.config.js ./apps/frontend/next.config.js
COPY --from=release-files /app/package.json ./

# Preserve the release schema alongside the generated Prisma client.
COPY libraries/nestjs-libraries/src/database/prisma/schema.prisma \
     ./libraries/nestjs-libraries/src/database/prisma/schema.prisma
COPY var/docker/entrypoint.sh ./var/docker/entrypoint.sh
RUN chmod +x ./var/docker/entrypoint.sh

# Copy nginx config
COPY var/docker/nginx.conf /etc/nginx/nginx.conf

# Copy PM2 config
COPY --chown=www:www var/docker/ecosystem.config.cjs ./ecosystem.config.cjs

# USER www  # Run as root for PVC write permissions

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=5 \
  CMD curl -f http://127.0.0.1:5000/health-check || exit 1

# Prepare runtime assets. Schema synchronization belongs to the Jenkins release.
ENTRYPOINT ["/app/var/docker/entrypoint.sh"]
CMD ["sh", "-c", "nginx && exec pm2-runtime ecosystem.config.cjs"]
