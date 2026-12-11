#!/usr/bin/env bash
set -eu
export DATABASE_URL='postgresql://postiz:local-only@127.0.0.1:55432/postiz_v2262_19_r3_review'
export TICKET03_DATABASE_URL="$DATABASE_URL" TICKET05_DATABASE_URL="$DATABASE_URL" TICKET11_DATABASE_URL="$DATABASE_URL"
export CALENDAR_SEARCH_TEST_DATABASE_URL="$DATABASE_URL" CREDIT_USAGE_TEST_DATABASE_URL="$DATABASE_URL" AZURE_CONFIRM_TEST_DATABASE_URL="$DATABASE_URL"
export REDIS_URL='redis://127.0.0.1:56379/1'
bash "$OUT19/gate.sh" review-db pnpm exec prisma db push --skip-generate --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma
bash "$OUT19/gate.sh" review-regressions pnpm exec vitest run --maxWorkers=1 --reporter=verbose \
  tests/calendar-thread-search.test.ts tests/designer-azure-credits.test.ts tests/digest-review-invitations.test.ts \
  tests/first-payment-attribution.test.ts tests/checkout-pixels.test.tsx tests/channel-authorization-storage.test.ts \
  tests/channel-public-connect-link.test.ts tests/channel-credentials.test.ts tests/channel-multistep-selection.test.tsx tests/channel-connect-callback.test.tsx
bash "$OUT19/gate.sh" review-connect-link pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/connect-link-page-batch.test.ts
bash "$OUT19/gate.sh" review-credit-usage pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/organization-credit-usage.test.ts
