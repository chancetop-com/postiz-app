#!/usr/bin/env bash
# Offline release rehearsal. Run from a clean disposable Postiz tree with
# prepared dependencies, cached images and no deployment configuration.
set -euo pipefail
case ${1:-all} in
  all|comments|regressions) group=${1:-all} ;;
  *) echo "Usage: bash $0 [all|comments|regressions]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../.."
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
# Pin the pre-feature schema to the main commit retained by the squash.
before=1af0ed203eabc324d7a0f9222ea72bc2539a9e9b
git cat-file -e "$before:$schema" || {
  echo "Missing the pre-feature schema at $before. Include the release parent in the checkout." >&2
  exit 1
}
: "${CHROME_PATH:?point CHROME_PATH at a local Chromium executable}"
test -x "$CHROME_PATH"
for config in .env .env.local .env.test .env.test.local prisma/.env "$(dirname "$schema")/.env"; do
  if [[ -e "$config" ]]; then echo 'Use a clean tree without env files' >&2; exit 1; fi
done
export COREPACK_ENABLE_NETWORK=0 NPM_CONFIG_USERCONFIG=/dev/null CHECKPOINT_DISABLE=1 PRISMA_GENERATE_SKIP_AUTOINSTALL=1
unset NEXT_PUBLIC_GTM_ID NEXT_PUBLIC_FACEBOOK_PIXEL NEXT_PUBLIC_X_PIXEL NEXT_PUBLIC_LINKEDIN_PIXEL
git rev-parse HEAD
node --version
corepack pnpm --version

work=$(mktemp -d)
fixture() { docker --config "$work" -H unix:///var/run/docker.sock "$@"; }
pg= redis= temporal=
cleanup() {
  for id in "$temporal" "$redis" "$pg"; do
    if [[ -n "$id" ]]; then fixture stop -t 2 "$id" >/dev/null || true; fi
  done
  rm -f "$work"/*.ok "$work"/*.log "$work"/before.prisma "$work"/pnpm
  rmdir "$work"
}
trap cleanup EXIT
pg=$(fixture run --pull=never -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=baseline postgres:17-alpine)
redis=$(fixture run --pull=never -d --rm -p 127.0.0.1::6379 redis:7-alpine)
temporal=$(fixture run --pull=never -d --rm -p 127.0.0.1::7233 --entrypoint temporal \
  temporalio/admin-tools:1.28.1-tctl-1.18.4-cli-1.4.1 server start-dev --headless --ip 0.0.0.0)
pgaddr=$(fixture port "$pg" 5432/tcp)
export REDIS_URL="redis://$(fixture port "$redis" 6379/tcp)"
export DIRECT_MESSAGES_TEST_TEMPORAL="$(fixture port "$temporal" 7233/tcp)"
[[ "$pgaddr" == 127.0.0.1:* && "$REDIS_URL" == redis://127.0.0.1:* && "$DIRECT_MESSAGES_TEST_TEMPORAL" == 127.0.0.1:* ]]
ready() {
  fixture exec "$pg" pg_isready -h 127.0.0.1 -U postgres -d baseline &&
    fixture exec "$redis" redis-cli ping | grep -q PONG &&
    fixture exec "$temporal" temporal operator cluster health
}
for i in {1..60}; do ready >/dev/null 2>&1 && break; sleep 1; done
ready
sql() { fixture exec -i "$pg" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d "$1"; }
target() { export DATABASE_URL="postgresql://${2:-postgres}:fixture@$pgaddr/$1?connection_limit=4"; }
target baseline
git show "$before:$schema" > "$work/before.prisma"
corepack pnpm exec prisma db push --skip-generate --schema "$work/before.prisma"
sql baseline <<'SQL'
INSERT INTO "Organization"(id,name,"updatedAt") VALUES ('org','Sample',now());
INSERT INTO "Integration"(id,"internalId","organizationId",name,"providerIdentifier",type,token)
  VALUES ('channel','111','org','Sample','facebook','social','fixture');
INSERT INTO "Post"(id,state,"publishDate","organizationId","integrationId",content,"group","updatedAt","releaseId")
  VALUES ('post','PUBLISHED',now(),'org','channel','Old post','group',now(),'receipt');
INSERT INTO "Comments"(id,"organizationId","postId",content,"updatedAt")
  VALUES ('annotation','org','post','Review',now());
INSERT INTO "Automation"(id,"organizationId",name,platform,data,"updatedAt")
  VALUES ('rule','org','Greeting','facebook','{}',now());
INSERT INTO "AutomationRun"(id,"organizationId","automationId","integrationId",platform,"accountId","releaseId","eventId","senderId",text,status,"replyId","updatedAt")
  VALUES ('run','org','rule','channel','facebook','111','receipt','comment','222','Question','SENT','reply',now());
INSERT INTO "DirectConversation"(id,"organizationId","integrationId","archiveGeneration",platform,"accountId","correspondentId","unreadCount","lastActivityAt","lastMessageId","syncSeq")
  VALUES ('thread','org','channel','binding','facebook','111','222',1,now(),'msg',1);
INSERT INTO "DirectMessage"(id,"conversationId","integrationId","organizationId",direction,type,"senderId","occurredAt","syncSeq",text)
  VALUES ('msg','thread','channel','org','inbound','text','222',now(),1,'Hello');
SQL
# Compare every original column, including read progress and delivery receipts.
projection=$(sql baseline <<'SQL'
SELECT string_agg(format('SELECT row_to_json(t) FROM (SELECT %s FROM %I) t;',
  cols,table_name), E'\n' ORDER BY table_name)
FROM (SELECT table_name,string_agg(quote_ident(column_name),',' ORDER BY ordinal_position) cols
  FROM information_schema.columns WHERE table_schema='public' AND table_name IN
  ('Organization','Integration','Post','Comments','Automation','AutomationRun','DirectConversation','DirectMessage')
  GROUP BY table_name) old;
SQL
)
snapshot() { echo "$projection" | sql "$1"; }
sql baseline < k8s/social-comment-preflight.sql
rows=$(snapshot baseline)
[[ $(echo "$rows" | wc -l) -eq 8 ]]
sql postgres <<'SQL'
CREATE DATABASE upgraded TEMPLATE baseline;
CREATE DATABASE denied TEMPLATE baseline;
CREATE DATABASE fresh;
CREATE ROLE viewer LOGIN PASSWORD 'fixture';
SQL
sql denied <<'SQL'
GRANT CONNECT ON DATABASE denied TO viewer;
GRANT USAGE ON SCHEMA public TO viewer;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO viewer;
SQL

# Rehearse the same root database task separately from startup. These are
# loopback fixture databases. Jenkins also checks the selected cluster target.
synchronize() {
  corepack pnpm run prisma-db-push </dev/null > "$work/$1.log" 2>&1
}
started() {
  sh var/docker/entrypoint.sh touch "$work/$1.ok" </dev/null
  test -e "$work/$1.ok"
}
converged() {
  corepack pnpm exec prisma migrate diff --from-schema-datasource "$schema" \
    --to-schema-datamodel "$schema" --exit-code
}
target fresh
synchronize fresh
started fresh
converged
target upgraded
synchronize upgraded
started upgraded
converged
[[ "$(snapshot upgraded)" == "$rows" ]]
target denied viewer
if synchronize denied; then echo 'Unexpected synchronization success' >&2; exit 1; else echo "Denied exit $?"; fi
test ! -e "$work/denied.ok"
grep -im1 -E 'permission denied|must be owner' "$work/denied.log"
[[ "$(snapshot denied)" == "$rows" ]]
diagnosis=$(sql denied <<'SQL'
SET ROLE viewer;
SELECT current_database(),current_user,has_schema_privilege('public','USAGE'),
       has_schema_privilege('public','CREATE'),tableowner
FROM pg_tables WHERE schemaname='public' AND tablename='AutomationRun';
SQL
)
echo "$diagnosis"
{ echo 'SET ROLE viewer;'; cat k8s/social-comment-preflight.sql; } | sql denied
[[ "$diagnosis" == 'denied|viewer|t|f|postgres' ]]
target denied
if converged; then echo 'Expected outstanding DDL' >&2; exit 1; else [[ $? -eq 2 ]]; fi
synchronize repaired
started repaired
converged
synchronize repeated
started repeated
grep -i 'already in sync' "$work/repeated.log"
converged
for db in upgraded denied; do
  sql "$db" < k8s/social-comment-preflight.sql
  [[ "$(snapshot "$db")" == "$rows" ]]
  [[ "$(echo 'SELECT count(*) FROM "AutomationRun" WHERE "replyState" IS NULL AND "messageState" IS NULL' | sql "$db")" == 1 ]]
  echo "$db preserved all eight old rows and left legacy outcomes unset"
done

# Keep separate provider fixtures, worker queues and legacy regression tests
# on independent copies of the populated, recovered database.
suite() {
  local db=$1
  shift
  echo "CREATE DATABASE $db TEMPLATE denied;" | sql postgres
  if [[ $db == worker ]]; then
    # tests/social-comment-release.test.ts stubs only graph.instagram.com; keep the legacy 'fixture' Facebook row out of socialCommentSubscriptionWorkflow dispatch.
    sql "$db" <<'SQL'
UPDATE "Integration" SET "refreshNeeded" = true WHERE id = 'channel';
SQL
  fi
  target "$db"
  export DIRECT_MESSAGES_TEST_DATABASE_URL="$DATABASE_URL"
  export BROWSER_CHANNEL_TEST_DATABASE_URL="$DATABASE_URL"
  corepack pnpm exec vitest run --maxWorkers=1 --testTimeout=60000 --hookTimeout=60000 "$@"
}
if [[ $group != regressions ]]; then
  SOCIAL_COMMENTS_TEST_TEMPORAL="$DIRECT_MESSAGES_TEST_TEMPORAL" suite worker tests/social-comment-release.test.ts
  suite comments --exclude tests/social-comment-release.test.ts tests/social-comment-*.test.ts* tests/social-mentions*.test.ts* tests/i18n-locales-union.test.ts
fi
if [[ $group != comments ]]; then
  suite messages tests/direct-message-*.test.ts*
  suite continuity tests/analytics-*.test.ts* tests/*preview*.test.ts* tests/automation-*.test.ts* \
    tests/meta-automation*.test.ts* tests/{startup-sync,schema-upgrade-contract,custom-upgrade-continuity,channel-authorization-upgrade,channel-authorization-storage,recurring-maintenance-workers,merchant-posting-access,publish-options-public-api,published-post-reschedule,facebook-story-release,tiktok-azure-publish}.test.ts \
    tests/browser-publishing-editor.test.tsx
fi
bash k8s/tests/runtime-contract.test.sh
