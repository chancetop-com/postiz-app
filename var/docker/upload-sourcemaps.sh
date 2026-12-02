#!/bin/sh
# Run in the compiler image, where the JavaScript and its maps were generated.
set -eu
if [ "$#" -eq 1 ]; then
  SENTRY_AUTH_TOKEN="$(cat "$1")"
  export SENTRY_AUTH_TOKEN
fi
: "${SENTRY_AUTH_TOKEN:?missing Sentry token}" "${SENTRY_RELEASE:?missing release}"
cd /app/apps/frontend
cli=/app/node_modules/.bin/sentry-cli
if [ -z "$(find .next/static -type f -name '*.js.map' -print -quit)" ]; then
  echo "No frontend JavaScript sourcemaps found for $SENTRY_RELEASE" >&2
  exit 1
fi
# Preserve the Next.js integration's best-effort upload policy.
if "$cli" releases new "$SENTRY_RELEASE" && \
   "$cli" sourcemaps upload --release "$SENTRY_RELEASE" --strict \
     --ignore '**/node_modules/**' --ignore '**/*hot-update*' \
     --ignore '**/_buildManifest.js' --ignore '**/_ssgManifest.js' \
     --ignore '**/*.test.js' --ignore '**/*.spec.js' \
     --ignore '**/page_client-reference-manifest.js' --ignore '**/route_client-reference-manifest.js' \
     --ignore '**/server-reference-manifest.js' --ignore '**/next-font-manifest.js' \
     --ignore '**/middleware-build-manifest.js' --ignore '**/middleware-react-loadable-manifest.js' \
     --ignore '**/interception-route-rewrite-manifest.js' \
     .next/static .next/server && \
   "$cli" releases finalize "$SENTRY_RELEASE"; then
  exit 0
fi
echo "Warning: Sentry sourcemap upload or release finalization failed for $SENTRY_RELEASE. Continuing image build." >&2
