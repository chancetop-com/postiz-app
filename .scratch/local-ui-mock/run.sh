#!/bin/zsh
# Local UI preview only. See README.md for first setup and daily use.
set -euo pipefail
cd "${0:A:h}/../.."
export DATABASE_URL="postgresql://postiz-local:postiz-local-pwd@127.0.0.1:5432/postiz_ui_mock"
export REDIS_URL="redis://127.0.0.1:6379"
export JWT_SECRET="local-ui-mock-jwt-secret"
export FRONTEND_URL="http://localhost:4200"
export MAIN_URL="$FRONTEND_URL"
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
export TIKTOK_BUSINESS_CLIENT_SECRET="local-preview-only"
export META_WEBHOOK_VERIFY_TOKEN="mock-verify-token"
export EMAIL_PROVIDER=""
# Use the in-process TikTok fixture for on-demand reads. No public webhook is needed.
export FACEBOOK_APP_ID="mock-meta-app"
export FACEBOOK_APP_SECRET="local-preview-only"
export META_COMMENTS_ENABLED="${META_COMMENTS_ENABLED:-true}"
export INSTAGRAM_COMMENT_LIKES_ENABLED="${INSTAGRAM_COMMENT_LIKES_ENABLED:-true}"
export TIKTOK_COMMENTS_ENABLED="${TIKTOK_COMMENTS_ENABLED:-true}"
export TIKTOK_MENTIONS_ENABLED="${TIKTOK_MENTIONS_ENABLED:-true}"
export TIKTOK_COMMENT_TO_MESSAGE_ENABLED="${TIKTOK_COMMENT_TO_MESSAGE_ENABLED:-true}"
export COMMENT_INBOX_ALERTS_ENABLED="${COMMENT_INBOX_ALERTS_ENABLED:-true}"
mkdir -p tmp/ui-mock-logs
export UI_MOCK_PLATFORMS=1
export DIRECT_MESSAGES_TEMPLATES_ENABLED="${DIRECT_MESSAGES_TEMPLATES_ENABLED:-true}"
mock_dir="$PWD/.scratch/local-ui-mock"

check_services() {
  docker exec postiz-postgres pg_isready -U postiz-local -d postiz-db-local
  docker exec postiz-redis redis-cli ping | grep -Fx PONG
  if [[ "$(docker inspect -f '{{.State.Running}}' postiz-ui-mock-temporal 2>/dev/null || true)" == true ]]; then
    docker exec postiz-ui-mock-temporal temporal operator cluster health
  else
    docker exec temporal temporal operator cluster health --address temporal:7233
  fi
}

mock_psql() {
  docker exec -i postiz-postgres psql -X -v ON_ERROR_STOP=1 -U postiz-local "$@"
}

add_fixtures() {
  node "$mock_dir/generate-media.cjs"
  node "$mock_dir/generate-carousel-clips.cjs"
  node "$mock_dir/carousel-fixtures.cjs"
  node "$mock_dir/dm-preview.cjs" seed
  node "$mock_dir/comment-seed.cjs"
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
       (SELECT count(*) FROM "Post" p WHERE p."integrationId"=i.id) AS posts,
       (SELECT count(*) FROM "SocialCommentPost" p WHERE p."integrationId"=i.id) AS inbox_posts,
       (SELECT count(*) FROM "SocialComment" c WHERE c."integrationId"=i.id) AS comments,
       (SELECT count(*) FROM "SocialMention" m JOIN "SocialCommentArchive" a
          ON m.generation=a.generation WHERE a."integrationId"=i.id) AS mentions
FROM "Integration" i
WHERE i."organizationId"='11111111-1111-4111-8111-111111111111'
ORDER BY 1;
SQL
    ;;
  panel) exec node "$mock_dir/dm-preview.cjs" serve ;;
  comments-seed) exec node "$mock_dir/comment-seed.cjs" ;;
  dm-seed) exec node "$mock_dir/dm-preview.cjs" seed ;;
  preview-backend|preview-frontend)
    # Run only the UI and API with this launcher's settings, without the root dotenv wrapper.
    export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=\"$mock_dir/platform-api.cjs\""
    if [[ "$1" == preview-frontend ]]; then
      cd apps/frontend
      exec pnpm exec next dev -H 127.0.0.1 -p 4200
    fi
    export UI_MOCK_LOOPBACK=1
    cd apps/backend
    exec pnpm exec nest start --entryFile=./apps/backend/src/main
    ;;
  backend|orchestrator|frontend|all)
    # Only these dev processes should receive the platform simulation.
    export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=\"$mock_dir/platform-api.cjs\""
    if [[ "${1:-all}" == all ]]; then
      exec pnpm --filter ./apps/orchestrator --filter ./apps/backend --filter ./apps/frontend --parallel run dev
    fi
    exec pnpm --filter "./apps/$1" run dev
    ;;
  *)
    echo "Usage: run.sh [setup|check|fixtures|all|backend|frontend|orchestrator|panel|dm-seed|comments-seed|preview-backend|preview-frontend]" >&2
    exit 2
    ;;
esac
