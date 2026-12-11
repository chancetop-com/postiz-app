#!/usr/bin/env bash
set -eu
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
for target in "$DATABASE_URL" "$BROWSER_CHANNEL_TEST_DATABASE_URL" 'postgresql://postiz:local-only@127.0.0.1:55432/postiz_v2262_13' 'postgresql://postiz:local-only@127.0.0.1:55414/digest14' 'postgresql://postiz:local-only@127.0.0.1:55416/startup16'; do
  DATABASE_URL="$target" pnpm exec prisma db push --skip-generate --schema "$schema"
done
