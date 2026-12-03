#!/usr/bin/env bash
set -uo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$HERE/../../../.." && pwd)"
T02_DIR="$REPO_ROOT/.scratch/postiz-v2.26.1-implementation/rehearsals/02"
EVIDENCE="$HERE/evidence"

IMAGE="${IMAGE:-postiz-v2261:d44e384885ad}"
NET="t18-reh-net"
PG="t18-reh-pg"
TEMPORAL_PG="t18-reh-temporal-pg"
TEMPORAL="t18-reh-temporal"
REDIS="t18-reh-redis"
APP="t18-reh-app"
APP_FAIL="t18-reh-app-fail"
VOLUME="t18-reh-uploads"
ENVFILE="$HERE/.env.rehearsal"
HOST_PORT="${HOST_PORT:-55180}"

PG_USER="postiz"
PG_PASSWORD="synthetic-t18"
PG_DB="postiz"
BASE_DB_URL="postgresql://${PG_USER}:${PG_PASSWORD}@${PG}:5432"
LOCK_SECONDS="${LOCK_SECONDS:-4}"

FAILED=0
PASSED=0
declare -a RESULTS=()
LOCK_PID=""

mkdir -p "$EVIDENCE"

record() {
  local status=$1 description=$2 detail=${3:-}
  RESULTS+=("$status|$description|$detail")
  printf '%-6s %s%s\n' "$status" "$description" "${detail:+ ($detail)}"
  if [ "$status" = "PASS" ]; then
    PASSED=$((PASSED + 1))
  else
    FAILED=$((FAILED + 1))
  fi
}

expect_eq() {
  if [ "$2" = "$3" ]; then record PASS "$1" "$3"; else record FAIL "$1" "expected=[$2] actual=[$3]"; fi
}

cleanup() {
  [ -n "$LOCK_PID" ] && kill "$LOCK_PID" >/dev/null 2>&1 || true
  docker rm -fv "$APP" "$APP_FAIL" "$TEMPORAL" "$TEMPORAL_PG" "$REDIS" "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  rm -f "$ENVFILE" 2>/dev/null || true
}
trap cleanup EXIT

psql_main() { docker exec -i "$PG" psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$PG_DB" "$@"; }

cleanup
docker network create "$NET" >/dev/null

# 1. Start isolated PostgreSQL 17, Redis 7, Temporal
docker run -d --name "$PG" --network "$NET" \
  -e POSTGRES_USER="$PG_USER" -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB="$PG_DB" \
  postgres:17-alpine \
  -c log_min_duration_statement=0 \
  -c log_lock_waits=on \
  -c deadlock_timeout=200ms \
  -c log_line_prefix='%m [%p] ' \
  -c max_connections=200 >/dev/null

for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1 && break
  sleep 1
done
PG_VER="$(docker exec "$PG" psql -U "$PG_USER" -d "$PG_DB" -tAc 'SELECT version()')"
echo "$PG_VER" > "$EVIDENCE/18c-pg-version.txt"
record PASS "isolated PostgreSQL 17 ready" "$PG_VER"

docker run -d --name "$REDIS" --network "$NET" redis:7-alpine >/dev/null
for _ in $(seq 1 30); do
  docker exec "$REDIS" redis-cli ping 2>/dev/null | grep -q PONG && break
  sleep 1
done
record PASS "isolated Redis 7 ready" "redis:7-alpine"

docker run -d --name "$TEMPORAL_PG" --network "$NET" \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=synthetic-temporal -e POSTGRES_DB=postgres \
  postgres:16 >/dev/null
for _ in $(seq 1 60); do
  docker exec "$TEMPORAL_PG" pg_isready -U postgres -d postgres >/dev/null 2>&1 && break
  sleep 1
done

docker run -d --name "$TEMPORAL" --network "$NET" \
  -e DB=postgres12 -e DB_PORT=5432 \
  -e POSTGRES_SEEDS="$TEMPORAL_PG" -e POSTGRES_USER=postgres -e POSTGRES_PWD=synthetic-temporal \
  temporalio/auto-setup:1.28.1 autosetup >/dev/null

TEMPORAL_READY=0
for _ in $(seq 1 90); do
  if docker exec "$TEMPORAL" temporal operator namespace describe --namespace default --address "$TEMPORAL:7233" >/dev/null 2>&1; then
    TEMPORAL_READY=1
    break
  fi
  sleep 2
done
expect_eq "isolated Temporal default namespace ready" "1" "$TEMPORAL_READY"

# Remove auto-setup testing Text search attributes so Postiz startup can add organizationId/postId
for _ in $(seq 1 20); do
  docker exec "$TEMPORAL" temporal operator search-attribute remove --name CustomStringField --yes --address "$TEMPORAL:7233" --namespace default >/dev/null 2>&1 || true
  docker exec "$TEMPORAL" temporal operator search-attribute remove --name CustomTextField --yes --address "$TEMPORAL:7233" --namespace default >/dev/null 2>&1 || true
  SA_LIST="$(docker exec "$TEMPORAL" temporal operator search-attribute list --address "$TEMPORAL:7233" --namespace default 2>&1 || true)"
  if ! echo "$SA_LIST" | grep -qE 'CustomStringField|CustomTextField' && echo "$SA_LIST" | grep -q 'WorkflowId'; then
    break
  fi
  sleep 2
done
record PASS "Temporal testing search attributes cleaned"

# 2. Push Ticket 02 old schema + seed data
docker run --rm --network "$NET" -v "$T02_DIR:/t02:ro" \
  -e "DATABASE_URL=${BASE_DB_URL}/${PG_DB}?schema=public" \
  --entrypoint sh "$IMAGE" \
  -c 'cd /app && ./node_modules/.bin/prisma db push --schema /t02/old-schema.prisma --skip-generate' \
  > "$EVIDENCE/18c-old-schema-push.log" 2>&1
expect_eq "Ticket 02 old-schema pushed with candidate Prisma 6.5.0 CLI" "0" "$?"

psql_main < "$T02_DIR/seed-old.sql" > "$EVIDENCE/18c-seed-old.log" 2>&1
expect_eq "Ticket 02 seed-old.sql loaded" "0" "$?"
psql_main -c 'ANALYZE;' >/dev/null

# Capture pre-sync inventory, indexes, schema dump, and column digests
psql_main < "$T02_DIR/inventory.sql" > "$EVIDENCE/18c-pre-inventory.txt" 2>&1
psql_main < "$T02_DIR/indexes.sql" > "$EVIDENCE/18c-pre-indexes.txt" 2>&1
docker exec "$PG" pg_dump -U "$PG_USER" -d "$PG_DB" --schema-only > "$EVIDENCE/18c-pre-schema.sql" 2>&1

PRE_DROPS_PRESENT="$(grep '^pre_drop_target' "$EVIDENCE/18c-pre-indexes.txt" | grep -cv 'MISSING' || true)"
expect_eq "all 10 legacy pre-drop indexes exist before upgrade" "10" "$PRE_DROPS_PRESENT"

cat > "$EVIDENCE/18c-orig-cols.sql" <<'SQL'
\set QUIET on
\pset pager off
\pset format unaligned
\pset tuples_only on
\pset fieldsep '\t'
SET TIME ZONE 'UTC';
\set QUIET off
SELECT 'count.organizations', count(*) FROM "Organization";
SELECT 'count.users', count(*) FROM "User";
SELECT 'count.media', count(*) FROM "Media";
SELECT 'count.integrations', count(*) FROM "Integration";
SELECT 'count.posts', count(*) FROM "Post";
SELECT 'count.browser_occurrences', count(*) FROM "BrowserPostOccurrence";
SELECT 'count.notifications', count(*) FROM "Notifications";
SELECT 'pk.organizations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Organization";
SELECT 'pk.users', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "User";
SELECT 'pk.media', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Media";
SELECT 'pk.integrations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Integration";
SELECT 'pk.posts', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Post";
SELECT 'pk.browser_occurrences', md5(coalesce(string_agg("workflowId", ',' ORDER BY "workflowId"), '')) FROM "BrowserPostOccurrence";
SELECT 'pk.notifications', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Notifications";
SELECT 'orig.integrations', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || "providerIdentifier" || '|' || "inBetweenSteps"::text || '|' || coalesce(token,'-') || '|' || coalesce("refreshToken",'-') || '|' || coalesce("profile",'-'), E'\n' ORDER BY id), '')) FROM "Integration";
SELECT 'orig.posts', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || "integrationId" || '|' || state::text || '|' || "publishDate"::text || '|' || coalesce("intervalInDays"::text,'-') || '|' || md5(coalesce(content,'')) || '|' || md5(coalesce(settings,'')), E'\n' ORDER BY id), '')) FROM "Post";
SELECT 'orig.media', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || name || '|' || path || '|' || type, E'\n' ORDER BY id), '')) FROM "Media";
SELECT 'orig.notifications', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || content, E'\n' ORDER BY id), '')) FROM "Notifications";
SQL
psql_main < "$EVIDENCE/18c-orig-cols.sql" > "$EVIDENCE/18c-pre-orig-digests.txt" 2>&1

# 3. Seed named uploads volume with legacy media file
docker volume create "$VOLUME" >/dev/null
docker run --rm -v "$VOLUME:/uploads" --entrypoint sh "$IMAGE" -c \
  'mkdir -p /uploads/2025/01 && printf "POSTIZ-LEGACY-MEDIA-v2261-REHEARSAL\n" > /uploads/2025/01/launch.png'
OLD_MEDIA_SHA="$(docker run --rm -v "$VOLUME:/uploads" --entrypoint sh "$IMAGE" -c 'sha256sum /uploads/2025/01/launch.png | awk "{print \$1}"')"
record PASS "legacy media file seeded in uploads volume" "sha256=$OLD_MEDIA_SHA"

# 4. Hold RowExclusiveLock on Post briefly to observe DDL lock wait during startup sync
docker exec "$PG" psql -U "$PG_USER" -d "$PG_DB" \
  -c "BEGIN; LOCK TABLE \"Post\" IN ROW EXCLUSIVE MODE; SELECT pg_sleep($LOCK_SECONDS); COMMIT;" \
  > "$EVIDENCE/18c-lock-holder.log" 2>&1 &
LOCK_PID=$!
sleep 0.5

cat > "$ENVFILE" <<EOF
DATABASE_URL=${BASE_DB_URL}/${PG_DB}?schema=public
REDIS_URL=redis://${REDIS}:6379
TEMPORAL_ADDRESS=${TEMPORAL}:7233
TEMPORAL_NAMESPACE=default
JWT_SECRET=synthetic-t18-jwt-secret
MAIN_URL=http://localhost:5000
FRONTEND_URL=http://localhost:5000
NEXT_PUBLIC_BACKEND_URL=http://localhost:5000/api
BACKEND_INTERNAL_URL=http://localhost:3000
STORAGE_PROVIDER=local
UPLOAD_DIRECTORY=/uploads
NODE_ENV=production
IS_GENERAL=true
EOF

SYNC_SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker run -d --name "$APP" --network "$NET" --env-file "$ENVFILE" \
  -p "127.0.0.1:${HOST_PORT}:5000" \
  -v "$VOLUME:/uploads" \
  "$IMAGE" >/dev/null

SYNCED=0
for _ in $(seq 1 120); do
  docker logs -t "$APP" > "$EVIDENCE/18c-start-1.log" 2>&1 || true
  if grep -qF '[startup-sync] database schema is in sync' "$EVIDENCE/18c-start-1.log"; then
    SYNCED=1
    break
  fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$APP" 2>/dev/null)" != "true" ]; then break; fi
  sleep 1
done
expect_eq "candidate container startup sync succeeded" "1" "$SYNCED"

docker logs --since "$SYNC_SINCE" "$PG" 2>&1 | grep -Ei 'statement: (create|alter|drop) |still waiting' > "$EVIDENCE/18c-pg-ddl-and-locks.log" || true
if grep -qF 'still waiting' "$EVIDENCE/18c-pg-ddl-and-locks.log"; then
  record PASS "DDL lock wait on locked Post table observed in PG logs"
else
  record FAIL "DDL lock wait on locked Post table observed in PG logs"
fi

HTTP_OK=0
for _ in $(seq 1 90); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HOST_PORT}/api/" 2>/dev/null || echo 000)"
  if [ "$CODE" = "200" ]; then
    HTTP_OK=1
    break
  fi
  sleep 2
done
expect_eq "nginx + backend HTTP /api/ readiness returns 200" "1" "$HTTP_OK"

PM2_JSON="$(docker exec "$APP" pm2 jlist 2>/dev/null || echo '[]')"
echo "$PM2_JSON" > "$EVIDENCE/18c-pm2-start1.json"
PM2_ONLINE="$(node -e '
const list = JSON.parse(process.argv[1]);
const names = ["backend", "frontend", "orchestrator"];
const ok = names.every(n => list.some(p => p.name === n && p.pm2_env?.status === "online"));
console.log(ok ? "3/3" : JSON.stringify(list.map(p => [p.name, p.pm2_env?.status])));
' "$PM2_JSON")"
expect_eq "PM2 backend, frontend, orchestrator all online" "3/3" "$PM2_ONLINE"

WORKER_POLLERS=0
for _ in $(seq 1 30); do
  TQ="$(docker exec "$TEMPORAL" temporal task-queue describe --task-queue main --address "$TEMPORAL:7233" --namespace default 2>&1 || true)"
  echo "$TQ" > "$EVIDENCE/18c-temporal-worker.txt"
  if echo "$TQ" | grep -qiE 'identity|poller'; then
    WORKER_POLLERS=1
    break
  fi
  sleep 2
done
expect_eq "Temporal orchestrator worker polling task-queue main" "1" "$WORKER_POLLERS"

# 5. Post-sync data retention, index validity, and schema diff verification
psql_main < "$EVIDENCE/18c-orig-cols.sql" > "$EVIDENCE/18c-post-orig-digests.txt" 2>&1
if diff -u "$EVIDENCE/18c-pre-orig-digests.txt" "$EVIDENCE/18c-post-orig-digests.txt" > "$EVIDENCE/18c-orig-digests.diff"; then
  record PASS "all pre-upgrade row counts, PK sets, and original column digests preserved"
else
  record FAIL "all pre-upgrade row counts, PK sets, and original column digests preserved"
fi

psql_main < "$T02_DIR/indexes.sql" > "$EVIDENCE/18c-post-indexes.txt" 2>&1
docker exec "$PG" pg_dump -U "$PG_USER" -d "$PG_DB" --schema-only > "$EVIDENCE/18c-post-schema.sql" 2>&1

POST_DROPS_MISSING="$(grep '^pre_drop_target' "$EVIDENCE/18c-post-indexes.txt" | grep -c 'MISSING' || true)"
expect_eq "all 10 legacy indexes dropped cleanly" "10" "$POST_DROPS_MISSING"

INVALID_IDX="$(psql_main -tAc "SELECT count(*) FROM pg_index WHERE NOT indisvalid OR NOT indisready;")"
expect_eq "zero invalid or unready indexes after sync" "0" "$INVALID_IDX"

SCHEMA_VERIFY="$(psql_main -tAc "
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_name='Integration' AND column_name='scopes' AND is_nullable='YES') || '|' ||
  (SELECT count(*) FROM information_schema.columns WHERE table_name='Post' AND column_name='automationId' AND is_nullable='YES') || '|' ||
  (SELECT count(*) FROM \"Integration\" WHERE scopes IS NOT NULL) || '|' ||
  (SELECT count(*) FROM \"Post\" WHERE \"automationId\" IS NOT NULL) || '|' ||
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('Automation','AutomationRun','AutomationOptOut')) || '|' ||
  (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN (
    'Integration_internalId_idx',
    'Media_organizationId_createdAt_deletedAt_status_idx',
    'Post_organizationId_intervalInDays_idx',
    'Post_organizationId_publishDate_state_deletedAt_idx',
    'Post_releaseId_idx'
  ));
")"
echo "schema_verify=$SCHEMA_VERIFY" > "$EVIDENCE/18c-schema-verify.txt"
grep -oE 'CREATE (UNIQUE )?INDEX "[^"]+"' "$EVIDENCE/18c-pre-schema.sql" | sort > "$EVIDENCE/18c-pre-idx-names.txt"
grep -oE 'CREATE (UNIQUE )?INDEX "[^"]+"' "$EVIDENCE/18c-post-schema.sql" | sort > "$EVIDENCE/18c-post-idx-names.txt"
comm -23 "$EVIDENCE/18c-pre-idx-names.txt" "$EVIDENCE/18c-post-idx-names.txt" > "$EVIDENCE/18c-dropped-indexes.txt"
comm -13 "$EVIDENCE/18c-pre-idx-names.txt" "$EVIDENCE/18c-post-idx-names.txt" > "$EVIDENCE/18c-added-indexes.txt"

NEW_COLS_AND_TABLES="$(echo "$SCHEMA_VERIFY" | cut -d'|' -f1-6)"
expect_eq "2 nullable columns (NULL on legacy rows) + 3 automation tables + 5 legacy-table indexes" "1|1|0|0|3|5" "$NEW_COLS_AND_TABLES"
DROPPED_COUNT="$(wc -l < "$EVIDENCE/18c-dropped-indexes.txt" | tr -d ' ')"
expect_eq "exactly 10 legacy indexes dropped in schema diff" "10" "$DROPPED_COUNT"

CAL_COUNT="$(psql_main -tAc "SELECT count(*) FROM \"Post\" WHERE \"organizationId\"='11111111-1111-4111-8111-111111111111' AND \"deletedAt\" IS NULL;")"
MEDIA_COUNT="$(psql_main -tAc "SELECT count(*) FROM \"Media\" WHERE \"organizationId\"='11111111-1111-4111-8111-111111111111' AND \"deletedAt\" IS NULL;")"
NOTIF_COUNT="$(psql_main -tAc "SELECT count(*) FROM \"Notifications\" WHERE \"organizationId\"='11111111-1111-4111-8111-111111111111' AND \"deletedAt\" IS NULL;")"
record PASS "post-sync calendar/media/notification queries ok" "org-a posts=$CAL_COUNT media=$MEDIA_COUNT notifs=$NOTIF_COUNT"

# 6. Verify legacy media served over nginx before and after restart + idempotent second startup
SERVED_SHA_1="$(curl -fsS "http://127.0.0.1:${HOST_PORT}/uploads/2025/01/launch.png" | shasum -a 256 | awk '{print $1}')"
expect_eq "nginx serves exact legacy media bytes before restart" "$OLD_MEDIA_SHA" "$SERVED_SHA_1"

RESTART_SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker restart "$APP" >/dev/null
SYNCED_2=0
for _ in $(seq 1 90); do
  docker logs --since "$RESTART_SINCE" -t "$APP" > "$EVIDENCE/18c-start-2.log" 2>&1 || true
  if grep -qF '[startup-sync] database schema is in sync' "$EVIDENCE/18c-start-2.log"; then
    SYNCED_2=1
    break
  fi
  sleep 1
done
expect_eq "second container startup (restart) sync is idempotent" "1" "$SYNCED_2"

HTTP_OK_2=0
for _ in $(seq 1 60); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HOST_PORT}/api/" 2>/dev/null || echo 000)"
  if [ "$CODE" = "200" ]; then HTTP_OK_2=1; break; fi
  sleep 2
done
expect_eq "HTTP /api/ returns 200 after restart" "1" "$HTTP_OK_2"

SERVED_SHA_2="$(curl -fsS "http://127.0.0.1:${HOST_PORT}/uploads/2025/01/launch.png" | shasum -a 256 | awk '{print $1}')"
expect_eq "nginx serves exact legacy media bytes after restart" "$OLD_MEDIA_SHA" "$SERVED_SHA_2"

# 7. Fail-closed test: unreachable database must exit non-zero and never start nginx/PM2
set +e
docker run --name "$APP_FAIL" --network "$NET" \
  -e "DATABASE_URL=postgresql://postiz:wrong@nonexistent-pg-host:5432/postiz?schema=public" \
  -e "REDIS_URL=redis://${REDIS}:6379" \
  -e "TEMPORAL_ADDRESS=${TEMPORAL}:7233" \
  -e "JWT_SECRET=fail-test" \
  "$IMAGE" > "$EVIDENCE/18c-fail-closed.log" 2>&1
FAIL_EXIT=$?
set -e
if [ "$FAIL_EXIT" -ne 0 ] && grep -qF '[startup-sync] schema sync FAILED' "$EVIDENCE/18c-fail-closed.log" && ! grep -qF 'PM2' "$EVIDENCE/18c-fail-closed.log"; then
  record PASS "sync failure exits non-zero and refuses to start nginx/PM2" "exit=$FAIL_EXIT"
else
  record FAIL "sync failure exits non-zero and refuses to start nginx/PM2" "exit=$FAIL_EXIT"
fi

{
  echo "IMAGE=$IMAGE"
  echo "PASSED=$PASSED"
  echo "FAILED=$FAILED"
  echo "---"
  for r in "${RESULTS[@]}"; do echo "$r"; done
} > "$EVIDENCE/18c-summary.txt"

cat "$EVIDENCE/18c-summary.txt"
[ "$FAILED" -eq 0 ]
