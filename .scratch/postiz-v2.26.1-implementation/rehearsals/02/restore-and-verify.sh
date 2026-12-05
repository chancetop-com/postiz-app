#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$DIR/../../../.." && pwd)"
EVIDENCE_DIR="$DIR/evidence"
mkdir -p "$EVIDENCE_DIR"

PG_CONTAINER="${PG_CONTAINER:-postiz-t02-pg}"
PG_PORT="${PG_PORT:-55432}"
PG_IMAGE="${PG_IMAGE:-postgres:17-alpine}"
PG_USER="postgres"
PG_PASS="postgres"
PG_DB="postiz_t02"
PG_RESTORE_DB="postiz_t02_restore"

cleanup() {
  docker rm -f -v "$PG_CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT

cleanup

echo "[t02] Starting isolated PostgreSQL container $PG_CONTAINER on port $PG_PORT ($PG_IMAGE)..."
docker run -d --rm \
  --name "$PG_CONTAINER" \
  -e POSTGRES_USER="$PG_USER" \
  -e POSTGRES_PASSWORD="$PG_PASS" \
  -e POSTGRES_DB="$PG_DB" \
  -p "127.0.0.1:${PG_PORT}:5432" \
  "$PG_IMAGE" >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$PG_CONTAINER" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! docker exec "$PG_CONTAINER" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then
  echo "[t02] ERROR: PostgreSQL failed to become ready" >&2
  exit 1
fi

echo "[t02] Pushing pre-upgrade old-schema.prisma via Prisma..."
(
  cd "$REPO_ROOT"
  DATABASE_URL="postgresql://${PG_USER}:${PG_PASS}@127.0.0.1:${PG_PORT}/${PG_DB}" \
    ./node_modules/.bin/prisma db push --skip-generate --schema "$DIR/old-schema.prisma" \
    > "$EVIDENCE_DIR/prisma-db-push.log" 2>&1
)

echo "[t02] Seeding synthetic pre-upgrade data (seed-old.sql)..."
docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 \
  < "$DIR/seed-old.sql" > "$EVIDENCE_DIR/seed.log" 2>&1

echo "[t02] Taking pg_dump and performing trial restore into $PG_RESTORE_DB..."
docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-privileges \
  > "$EVIDENCE_DIR/pre-upgrade-dump.sql"
docker exec "$PG_CONTAINER" createdb -U "$PG_USER" "$PG_RESTORE_DB"
docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_RESTORE_DB" -v ON_ERROR_STOP=1 \
  < "$EVIDENCE_DIR/pre-upgrade-dump.sql" > "$EVIDENCE_DIR/restore.log" 2>&1

echo "[t02] Running inventory.sql and indexes.sql against restored database..."
docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_RESTORE_DB" -v ON_ERROR_STOP=1 \
  < "$DIR/inventory.sql" > "$EVIDENCE_DIR/inventory.txt"
docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_RESTORE_DB" -v ON_ERROR_STOP=1 \
  < "$DIR/indexes.sql" > "$EVIDENCE_DIR/indexes.txt"

echo "[t02] Verifying historical state of task post_aaaaaaaa-1111-4111-8111-000000000011..."
docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_RESTORE_DB" -v ON_ERROR_STOP=1 -t -A -F $'\t' <<'SQL' > "$EVIDENCE_DIR/task-state-check.txt"
SELECT
  p.id,
  p.state,
  p."organizationId",
  p."integrationId",
  i."providerIdentifier",
  p."browserWorkflowId",
  p."browserLocked",
  o.status,
  o."revocationPending",
  o."reviewReason",
  e.id AS error_id,
  n.id AS notification_id
FROM "Post" p
JOIN "Integration" i ON i.id = p."integrationId"
JOIN "BrowserPostOccurrence" o ON o."workflowId" = p."browserWorkflowId"
LEFT JOIN "Errors" e ON e."postId" = p.id
LEFT JOIN "Notifications" n ON n."organizationId" = p."organizationId" AND n.content LIKE '%requires review%'
WHERE p.id = 'ffffffff-0000-4000-8000-000000000011';
SQL

echo "[t02] Asserting fixture invariants..."
node - "$DIR" "$EVIDENCE_DIR" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2];
const evDir = process.argv[3];

const inv = fs.readFileSync(path.join(evDir, 'inventory.txt'), 'utf8');
const idx = fs.readFileSync(path.join(evDir, 'indexes.txt'), 'utf8');
const task = fs.readFileSync(path.join(evDir, 'task-state-check.txt'), 'utf8').trim();
const inflight = JSON.parse(fs.readFileSync(path.join(dir, 'inflight-tasks.json'), 'utf8'));

const assert = (cond, msg) => {
  if (!cond) {
    console.error('ASSERTION FAILED:', msg);
    process.exit(1);
  }
};

const kv = new Map();
for (const line of inv.split('\n')) {
  const parts = line.split('\t');
  if (parts.length === 2) kv.set(parts[0], parts[1]);
}

assert(kv.get('count.organizations') === '2', `expected 2 orgs, got ${kv.get('count.organizations')}`);
assert(kv.get('count.integrations') === '9', `expected 9 integrations, got ${kv.get('count.integrations')}`);
assert(kv.get('count.media') === '5', `expected 5 media, got ${kv.get('count.media')}`);
assert(kv.get('count.posts') === '14', `expected 14 posts, got ${kv.get('count.posts')}`);
assert(kv.get('count.browser_occurrences') === '5', `expected 5 browser_occurrences, got ${kv.get('count.browser_occurrences')}`);
assert(kv.get('count.notifications') === '4', `expected 4 notifications, got ${kv.get('count.notifications')}`);

assert(!idx.includes('\tMISSING'), 'all 10 pre-upgrade drop-target indexes must be present before upgrade');
assert(inv.includes('narrated-slides.mp4'), 'inventory must include narrated-slides.mp4');
assert(inv.includes('youtube\ttrue'), 'inventory must include YouTube pending-selection row');

const taskFields = task.split('\t');
const expectedReview = inflight.scenarios.find((s) => s.id === 'sau-needs-review');
assert(expectedReview, 'sau-needs-review scenario missing from inflight-tasks.json');
assert(taskFields[0] === expectedReview.postId, `postId mismatch: ${taskFields[0]}`);
assert(taskFields[1] === 'ERROR', `expected ERROR state, got ${taskFields[1]}`);
assert(taskFields[4] === 'browser-instagram', 'review must belong to a browser Instagram channel');
assert(taskFields[5] === expectedReview.workflowId, `workflowId mismatch: ${taskFields[5]}`);
assert(taskFields[6] === 't', `expected browserLocked=t, got ${taskFields[6]}`);
assert(taskFields[7] === 'needs_review', `expected occurrence status=needs_review, got ${taskFields[7]}`);
assert(taskFields[10] === expectedReview.errorId, `errorId mismatch: ${taskFields[10]}`);
assert(taskFields[11] === expectedReview.notificationId, `notificationId mismatch: ${taskFields[11]}`);

const summary = [
  'Ticket 02 — Pre-upgrade DB & In-flight Task Fixtures Verification',
  `pg.version: ${kv.get('pg.version')}`,
  `count.organizations: ${kv.get('count.organizations')}`,
  `count.users: ${kv.get('count.users')}`,
  `count.integrations: ${kv.get('count.integrations')}`,
  `count.media: ${kv.get('count.media')}`,
  `count.posts: ${kv.get('count.posts')}`,
  `count.browser_occurrences: ${kv.get('count.browser_occurrences')}`,
  `count.notifications: ${kv.get('count.notifications')}`,
  `task-state-check (sau-needs-review): PASS (${taskFields[5]} / ${taskFields[7]})`,
  'pre-upgrade drop-target indexes (10/10): PASS',
  'trial pg_dump + restore: PASS',
].join('\n');

fs.writeFileSync(path.join(evDir, 'summary.txt'), summary + '\n');
console.log(summary);
NODE
