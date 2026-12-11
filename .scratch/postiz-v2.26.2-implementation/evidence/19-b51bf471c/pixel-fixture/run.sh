#!/bin/sh
set -eu
export PATH="/fixture/bin:$PATH"
export NODE_OPTIONS=--import=/fixture/offline.mjs
export FRONTEND_URL=http://127.0.0.1:4516
export NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:4516/api
export NEXT_TELEMETRY_DISABLED=1
for PIXEL_CASE in configured failed disabled; do
  export PIXEL_CASE
  export NEXT_PUBLIC_FACEBOOK_PIXEL=local-f NEXT_PUBLIC_X_PIXEL=local-x NEXT_PUBLIC_LINKEDIN_PIXEL=local-l
  if [ "$PIXEL_CASE" = disabled ]; then
    unset NEXT_PUBLIC_FACEBOOK_PIXEL NEXT_PUBLIC_X_PIXEL NEXT_PUBLIC_LINKEDIN_PIXEL
  fi
  for asset in f.js x.js l.js; do echo old-runtime-script > "/app/apps/frontend/public/$asset"; done
  echo NEXT_PUBLIC_FACEBOOK_PIXEL=build-only > /app/.env
  /app/var/docker/entrypoint.sh node /fixture/next-check.cjs
done
node -e 'const sdk = require("@azure/storage-blob"); for (const key of ["BlobServiceClient","BlockBlobClient","BlobSASPermissions"]) {if(typeof sdk[key]!=="function") throw Error(key); console.log(key)};require("@prisma/client").PrismaClient || process.exit(1)'
CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 /app/node_modules/.bin/prisma --version
