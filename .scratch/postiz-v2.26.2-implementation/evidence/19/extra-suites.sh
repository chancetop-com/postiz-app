#!/usr/bin/env bash
set -u
d=.scratch/postiz-v2.26.2-implementation
gate="$OUT19/gate.sh"
for spec in 07/session 08/team-access 13/media; do
  ticket=${spec%%/*}
  db="$DATABASE_URL"
  if [[ "$ticket" == 13 ]]; then db='postgresql://postiz:local-only@127.0.0.1:55432/postiz_v2262_13'; fi
  DATABASE_URL="$db" NODE_ENV=test bash "$gate" "rehearsal-$ticket" pnpm exec vitest run --maxWorkers=1 --reporter=verbose --config "$d/rehearsals/$ticket/vitest.config.mts" "$d/rehearsals/$spec.spec.ts"
done
bash "$gate" digest-live node "$d/evidence/14/live-upgrade.mjs"
env -u REDIS_URL DATABASE_URL='postgresql://postiz:local-only@127.0.0.1:55414/digest14' JWT_SECRET=local-digest-fixture TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","emitDecoratorMetadata":false}' bash "$gate" digest-review node -r ts-node/register/transpile-only -r tsconfig-paths/register "$d/evidence/14/review-action.cjs"
