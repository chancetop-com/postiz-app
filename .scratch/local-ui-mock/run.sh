#!/bin/zsh
# Local UI preview only. See README.md for first setup and daily use.
set -euo pipefail
cd "${0:A:h}/../.."
export DATABASE_URL="postgresql://postiz-local:postiz-local-pwd@127.0.0.1:5432/postiz_ui_mock"
export REDIS_URL="redis://127.0.0.1:6379"
export JWT_SECRET="local-ui-mock-jwt-secret"
export FRONTEND_URL="http://localhost:4200"
export NEXT_PUBLIC_BACKEND_URL="http://localhost:3000"
export BACKEND_INTERNAL_URL="http://localhost:3000"
export PORT="3000"
export TEMPORAL_ADDRESS="127.0.0.1:7233"
export STORAGE_PROVIDER="local"
export UPLOAD_DIRECTORY="$PWD/tmp/ui-mock-uploads"
export IS_GENERAL="true"
export DIRECT_MESSAGES_ENABLED="1"
export DIRECT_MESSAGES_MEDIA_RETENTION_DAYS="0"
export DIRECT_MESSAGES_WEBHOOKS_ONLY="0"
export DIRECT_MESSAGES_HUMAN_AGENT_ENABLED="true"
export TIKTOK_BUSINESS_CLIENT_ID="mock-tiktok-app-id"
export AUTOMATIONS_VERIFY_TOKEN="mock-verify-token"
export EMAIL_PROVIDER=""
mkdir -p tmp/ui-mock-logs
export UI_MOCK_PLATFORMS=1
export DIRECT_MESSAGES_TEMPLATES_ENABLED="${DIRECT_MESSAGES_TEMPLATES_ENABLED:-false}"
mock_dir="$PWD/.scratch/local-ui-mock"

check_services() {
  docker exec postiz-postgres pg_isready -U postiz-local -d postiz-db-local
  docker exec postiz-redis redis-cli ping | grep -Fx PONG
  docker exec temporal temporal operator cluster health --address temporal:7233
}

mock_psql() {
  docker exec -i postiz-postgres psql -X -v ON_ERROR_STOP=1 -U postiz-local "$@"
}

add_fixtures() {
  node "$mock_dir/generate-media.cjs"
  node "$mock_dir/generate-carousel-clips.cjs"
  node "$mock_dir/carousel-fixtures.cjs"
  node "$mock_dir/dm-preview.cjs" seed
}

case "${1:-all}" in
  setup)
    command -v ffmpeg >/dev/null || { echo 'Install ffmpeg with libx264 first.' >&2; exit 1; }
    check_services
    # Never reset an existing database or agree to destructive schema changes.
    exists=$(mock_psql -d postiz-db-local -Atc "SELECT 1 FROM pg_database WHERE datname='postiz_ui_mock'")
    if [[ "$exists" != 1 ]]; then
      docker exec postiz-postgres createdb -U postiz-local postiz_ui_mock
    fi
    node "$mock_dir/seed.mjs" check-target
    pnpm run prisma-db-push
    node "$mock_dir/seed.mjs"
    add_fixtures
    node "$mock_dir/smoke.cjs"
    ;;
  fixtures) add_fixtures ;;
  check)
    check_services
    node "$mock_dir/smoke.cjs"
    mock_psql -d postiz_ui_mock <<'SQL'
SELECT i."providerIdentifier" AS platform, i."refreshNeeded" AS reconnect,
       (SELECT count(*) FROM "DirectConversation" c WHERE c."integrationId"=i.id) AS threads,
       (SELECT count(*) FROM "Post" p WHERE p."integrationId"=i.id) AS posts
FROM "Integration" i
WHERE i."organizationId"='11111111-1111-4111-8111-111111111111'
ORDER BY 1;
SQL
    ;;
  panel) exec node "$mock_dir/dm-preview.cjs" serve ;;
  dm-seed) exec node "$mock_dir/dm-preview.cjs" seed ;;
  backend|orchestrator|frontend|all)
    # Only these dev processes should receive the platform simulation.
    export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=\"$mock_dir/platform-api.cjs\""
    if [[ "${1:-all}" == all ]]; then
      exec pnpm --filter ./apps/orchestrator --filter ./apps/backend --filter ./apps/frontend --parallel run dev
    fi
    exec pnpm --filter "./apps/$1" run dev
    ;;
  *)
    echo "Usage: run.sh [setup|check|fixtures|all|backend|frontend|orchestrator|panel|dm-seed]" >&2
    exit 2
    ;;
esac
