#!/usr/bin/env bash
# Populated-database upgrade & dual-path rollback rehearsal for Postiz v2.31.0 (DELIVERY_SHA).
set -euo pipefail
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../.."
root=$PWD
delivery=$(git rev-parse "${DELIVERY_SHA:?set DELIVERY_SHA to the two-parent delivery commit}^{commit}")
[[ $(git show -s --format=%P "$delivery" | wc -w) -eq 2 ]]
mode=${1:?use prepare, upgrade, verify, failure, rollback, or startup}
out=${2:?supply an evidence directory}
mkdir -p "$out"
out=$(cd "$out" && pwd)
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
pg=${PG_CONTAINER:-postiz-v2310-13-pg}
port=${PG_PORT:-55431}
db=${PG_DB:-upgrade13}
db_empty=${PG_DB_EMPTY:-upgrade13_path_a}
dburl="postgresql://postiz:synthetic-local@127.0.0.1:${port}/${db}"
dburl_empty="postgresql://postiz:synthetic-local@127.0.0.1:${port}/${db_empty}"
old=.scratch/postiz-v2.26.1-implementation/rehearsals/02

docker_local() { docker "$@"; }
psql_on() {
  local target_db=$1
  shift
  docker_local exec -i "$pg" psql -X -q -v ON_ERROR_STOP=1 -U postiz -d "$target_db" "$@"
}
psql_local() { psql_on "$db" "$@"; }
tsv() { psql_local -At -F $'\t' -P null=NULL "$@"; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
node_bin="/Users/chancetio/Library/Application Support/orca/agy-sessions/eef93ac82122d07181a4b5fec332f07c/brain/c43fc1a1-e812-48d2-9d29-ea87c47f7d69/scratch/bin:/opt/homebrew/opt/node@22/bin"
clean() {
  env -i HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" PATH="$node_bin:/usr/bin:/bin:/usr/local/bin" CI=1 \
    DATABASE_URL="$dburl" CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 \
    DO_NOT_TRACK=1 MASTRA_TELEMETRY_DISABLED=true NO_COLOR=1 "$@"
}
capture() {
  local file=$1 status
  shift
  if "$@" < /dev/null > "$out/$file.log" 2>&1; then status=0; else status=$?; fi
  printf '%s\n' "$status" > "$out/$file.exit"
  return "$status"
}
dump_columns() {
  local target_db=$1 dest=$2
  psql_on "$target_db" -At -F $'\t' -P null=NULL -c "
    SELECT table_name,column_name,ordinal_position,data_type,is_nullable,column_default,udt_name,
      character_maximum_length, numeric_precision, numeric_scale, datetime_precision
    FROM information_schema.columns WHERE table_schema='public'" | sort > "$dest"
}
dump_columns_no_pos() {
  local target_db=$1 dest=$2
  psql_on "$target_db" -At -F $'\t' -P null=NULL -c "
    SELECT table_name,column_name,data_type,is_nullable,column_default,udt_name,
      character_maximum_length, numeric_precision, numeric_scale, datetime_precision
    FROM information_schema.columns WHERE table_schema='public'" | sort > "$dest"
}
dump_org_post_columns() {
  local target_db=$1 dest=$2
  psql_on "$target_db" -At -F $'\t' -P null=NULL -c "
    SELECT table_name,column_name,data_type,is_nullable,column_default,udt_name,
      character_maximum_length, numeric_precision, numeric_scale, datetime_precision
    FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('Organization','Post')" | sort > "$dest"
}
snapshot() {
  local label=$1
  tsv < "$out/original-columns.sql" > "$out/$label-rows.tsv"
  tsv < "$here/catalog.sql" > "$out/$label-catalog.tsv"
  dump_columns "$db" "$out/$label-columns.tsv"
  dump_columns_no_pos "$db" "$out/$label-columns-no-pos.tsv"
  dump_org_post_columns "$db" "$out/$label-org-post-columns.tsv"
  psql_local < "$old/inventory.sql" > "$out/$label-merchant-inventory.tsv"
}
require_same_product() {
  git diff --exit-code "$delivery" -- apps libraries var/docker package.json pnpm-lock.yaml tests/schema-upgrade-contract.test.ts > /dev/null
  [[ ! -e .env ]] || { echo 'Use an isolated checkout without a .env file' >&2; exit 1; }
}
require_same_product

case "$mode" in
prepare)
  [[ ! -f "$out/pre.dump" && $(tsv -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]]
  {
    git show --no-patch --format='delivery=%H%nparents=%P' "$delivery"
    printf 'checkout=%s\n' "$(git rev-parse HEAD)"
    printf 'pnpm=%s\n' "$(clean pnpm --version)"
    printf 'node=%s\n' "$(clean node --version)"
    tsv -c 'SELECT version()'
    docker_local inspect --format 'container={{.Name}} image={{.Image}} port={{json .NetworkSettings.Ports}}' "$pg"
  } > "$out/provenance.txt"
  git show "$delivery^1:$schema" > "$work/first-parent.prisma"
  shasum -a 256 "$work/first-parent.prisma" "$schema" | sed "s|$work/||" >> "$out/provenance.txt"

  # Stage 1 (Path A): empty DB created directly with candidate schema
  docker_local exec "$pg" createdb -U postiz "$db_empty"
  capture path-a-push clean env DATABASE_URL="$dburl_empty" pnpm run prisma-db-push
  dump_columns_no_pos "$db_empty" "$out/path-a-columns-no-pos.tsv"
  dump_org_post_columns "$db_empty" "$out/path-a-org-post-columns.tsv"
  psql_on "$db_empty" -At -F $'\t' -P null=NULL < "$here/catalog.sql" > "$out/path-a-catalog.tsv"

  # Stage 2 prep (Path B): baseline 658818611 schema + populated rows including DM/comments/mentions/User
  capture initialize clean pnpm exec prisma db push --schema "$work/first-parent.prisma" --skip-generate
  psql_local -a < "$old/seed-old.sql" > "$out/seed-base.log" 2>&1
  psql_local -a < "$here/seed.sql" > "$out/seed-extra.log" 2>&1
  docker_local exec "$pg" pg_dump -Fc -U postiz -d "$db" > "$out/pre.dump"
  tsv < "$here/legacy-projections.sql" > "$out/original-columns.sql"
  snapshot before
  if psql_local -v VERBOSITY=verbose < "$here/defaults.sql" > "$out/pre-defaults.log" 2>&1; then
    echo 'Expected the new v2.31.0 fields to be missing on the first parent' >&2; exit 1
  else status=$?; fi
  printf '%s\n' "$status" > "$out/pre-defaults.exit"
  grep -q 42703 "$out/pre-defaults.log"
  ;;
upgrade)
  [[ -s "$out/pre.dump" && ! -e "$out/first-push.exit" ]]
  capture first-push clean pnpm run prisma-db-push
  snapshot after
  psql_local -P null=NULL < "$here/defaults.sql" > "$out/after-defaults.log"
  capture migrate-diff clean pnpm exec prisma migrate diff --from-url "$dburl" --to-schema-datamodel "$schema" --exit-code
  capture offline-defaults clean pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/schema-upgrade-contract.test.ts
  ;;
verify)
  [[ $(cat "$out/first-push.exit") == 0 && $(cat "$out/migrate-diff.exit") == 0 && $(cat "$out/offline-defaults.exit") == 0 && ! -e "$out/second-push.exit" ]]
  for part in rows catalog; do cmp "$out/before-$part.tsv" "$out/after-$part.tsv"; done
  for stage in before after; do
    sed -E '/^digest\.table\.(organizations|posts)[[:space:]]/d' "$out/$stage-merchant-inventory.tsv" > "$work/$stage"
  done
  cmp "$work/before" "$work/after"
  # Compare column sets ignoring ordinal_position shift (since autoLinkPreview & note are appended at end of existing tables).
  comm -23 "$out/before-columns-no-pos.tsv" "$out/after-columns-no-pos.tsv" > "$out/removed-or-changed-columns.tsv"
  comm -13 "$out/before-columns-no-pos.tsv" "$out/after-columns-no-pos.tsv" > "$out/added-columns.tsv"
  [[ ! -s "$out/removed-or-changed-columns.tsv" && $(wc -l < "$out/added-columns.tsv") -eq 2 ]]

  # Dual-path catalog & column-definition parity (Path A empty DB vs Path B upgraded DB)
  diff -u "$out/path-a-columns-no-pos.tsv" "$out/after-columns-no-pos.tsv" > "$out/path-a-vs-b-columns.diff"
  diff -u "$out/path-a-org-post-columns.tsv" "$out/after-org-post-columns.tsv" > "$out/path-a-vs-b-org-post-columns.diff"
  diff -u "$out/path-a-catalog.tsv" "$out/after-catalog.tsv" > "$out/path-a-vs-b-catalog.diff"
  [[ ! -s "$out/path-a-vs-b-columns.diff" && ! -s "$out/path-a-vs-b-org-post-columns.diff" && ! -s "$out/path-a-vs-b-catalog.diff" ]]

  # Stage 3: idempotent second push
  capture second-push clean pnpm run prisma-db-push
  grep -q 'The database is already in sync with the Prisma schema\.' "$out/second-push.log"
  snapshot repeated
  for part in rows catalog merchant-inventory columns columns-no-pos org-post-columns; do
    cmp "$out/after-$part.tsv" "$out/repeated-$part.tsv"
  done
  psql_local -P null=NULL < "$here/defaults.sql" > "$out/repeated-defaults.log"
  cmp "$out/after-defaults.log" "$out/repeated-defaults.log"
  # Also dump upgraded DB for rollback copies
  docker_local exec "$pg" pg_dump -Fc -U postiz -d "$db" > "$work/post.dump"
  cp "$work/post.dump" "$out/post.dump"
  ;;
failure)
  [[ -s "$out/pre.dump" && ! -e "$out/failed-startup.exit" ]]
  db=upgrade13_fail
  docker_local exec "$pg" createdb -U postiz "$db"
  docker_local exec -i "$pg" pg_restore --exit-on-error -U postiz -d "$db" < "$out/pre.dump"
  tsv < "$out/original-columns.sql" > "$out/failure-before-rows.tsv"
  cmp "$out/before-rows.tsv" "$out/failure-before-rows.tsv"
  dump_columns "$db" "$out/failure-before-columns.tsv"
  psql_local <<'SQL'
CREATE ROLE upgrade_reader LOGIN PASSWORD 'synthetic-reader';
GRANT USAGE ON SCHEMA public TO upgrade_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO upgrade_reader;
SQL
  dburl="postgresql://upgrade_reader:synthetic-reader@127.0.0.1:${port}/upgrade13_fail"
  marker=$work/started
  if capture failed-startup clean env PORT=52934 var/docker/entrypoint.sh \
      sh -c 'touch "$1"; exec node --experimental-require-module apps/backend/dist/apps/backend/src/main.js' sh "$marker"; then
    echo 'Expected the read-only upgrade to fail' >&2; exit 1
  fi
  [[ ! -e "$marker" ]]
  grep -q 'schema sync FAILED' "$out/failed-startup.log"
  grep -Eiq '(must be owner|permission denied)' "$out/failed-startup.log"
  if curl --noproxy '*' -sS --connect-timeout 2 http://127.0.0.1:52934/ > "$out/failed-http.log" 2>&1; then exit 1; else status=$?; fi
  [[ $status == 7 ]]
  printf 'backend handoff marker absent\nport 52934 connection failed with curl exit %s\n' "$status" >> "$out/failed-http.log"
  tsv < "$out/original-columns.sql" > "$out/failure-after-rows.tsv"
  cmp "$out/failure-before-rows.tsv" "$out/failure-after-rows.tsv"
  dump_columns "$db" "$out/failure-after-columns.tsv"
  comm -13 "$out/failure-before-columns.tsv" "$out/failure-after-columns.tsv" > "$out/failure-added-columns.tsv"
  [[ ! -s "$out/failure-added-columns.tsv" ]]
  ;;
rollback)
  [[ -s "$out/post.dump" ]]
  git show "$delivery^1:$schema" > "$work/first-parent.prisma"
  # Copy a minimal baseline-entrypoint workdir to simulate old container startup (runs prisma db push with 658818611 schema, no --accept-data-loss)
  mkdir -p "$work/old-app/var/docker" "$work/old-app/libraries/nestjs-libraries/src/database/prisma"
  cp "$work/first-parent.prisma" "$work/old-app/libraries/nestjs-libraries/src/database/prisma/schema.prisma"
  cat > "$work/old-app/package.json" <<JSON
{
  "name": "postiz-rollback-sim",
  "scripts": {
    "prisma-db-push": "prisma db push --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma --skip-generate"
  }
}
JSON
  ln -s "$root/node_modules" "$work/old-app/node_modules"
  cp var/docker/entrypoint.sh "$work/old-app/var/docker/entrypoint.sh"
  chmod +x "$work/old-app/var/docker/entrypoint.sh"

  # Path (a): all default/NULL values
  db_a=upgrade13_rb_default
  url_a="postgresql://postiz:synthetic-local@127.0.0.1:${port}/${db_a}"
  docker_local exec "$pg" createdb -U postiz "$db_a"
  docker_local exec -i "$pg" pg_restore --exit-on-error -U postiz -d "$db_a" < "$out/post.dump"
  dump_org_post_columns "$db_a" "$out/rollback-default-before-columns.tsv"
  capture rollback-default-push clean env DATABASE_URL="$url_a" pnpm exec prisma db push --schema "$work/first-parent.prisma" --skip-generate || true
  dump_org_post_columns "$db_a" "$out/rollback-default-after-columns.tsv"
  diff -u "$out/rollback-default-before-columns.tsv" "$out/rollback-default-after-columns.tsv" > "$out/rollback-default-columns.diff" || true
  marker_a="$work/rb-default-started"
  capture rollback-default-entrypoint clean env DATABASE_URL="$url_a" "$work/old-app/var/docker/entrypoint.sh" sh -c 'touch "$1"; echo OLD_BACKEND_STARTED' sh "$marker_a" || true
  if [[ -e "$marker_a" ]]; then echo "started=true" > "$out/rollback-default-started.txt"; else echo "started=false" > "$out/rollback-default-started.txt"; fi

  # Path (b): populated autoLinkPreview=true and non-null Post.note
  db_b=upgrade13_rb_populated
  url_b="postgresql://postiz:synthetic-local@127.0.0.1:${port}/${db_b}"
  docker_local exec "$pg" createdb -U postiz "$db_b"
  docker_local exec -i "$pg" pg_restore --exit-on-error -U postiz -d "$db_b" < "$out/post.dump"
  psql_on "$db_b" -c "
    UPDATE \"Organization\" SET \"autoLinkPreview\" = true WHERE id = '11111111-1111-4111-8111-111111111111';
    UPDATE \"Post\" SET note = 'Reddit media post note' WHERE id = 'ffffffff-0000-4000-8000-000000000001';
  "
  dump_org_post_columns "$db_b" "$out/rollback-populated-before-columns.tsv"
  psql_on "$db_b" -At -F $'\t' -P null=NULL -c "
    SELECT 'org', id, \"autoLinkPreview\" FROM \"Organization\" ORDER BY id;
    SELECT 'post', id, note FROM \"Post\" WHERE note IS NOT NULL ORDER BY id;
  " > "$out/rollback-populated-before-values.tsv"
  capture rollback-populated-push clean env DATABASE_URL="$url_b" pnpm exec prisma db push --schema "$work/first-parent.prisma" --skip-generate || true
  dump_org_post_columns "$db_b" "$out/rollback-populated-after-columns.tsv"
  diff -u "$out/rollback-populated-before-columns.tsv" "$out/rollback-populated-after-columns.tsv" > "$out/rollback-populated-columns.diff" || true
  psql_on "$db_b" -At -F $'\t' -P null=NULL -c "
    SELECT 'org', id, \"autoLinkPreview\" FROM \"Organization\" ORDER BY id;
    SELECT 'post', id, note FROM \"Post\" WHERE note IS NOT NULL ORDER BY id;
  " > "$out/rollback-populated-after-values.tsv" 2>&1 || true
  marker_b="$work/rb-populated-started"
  capture rollback-populated-entrypoint clean env DATABASE_URL="$url_b" "$work/old-app/var/docker/entrypoint.sh" sh -c 'touch "$1"; echo OLD_BACKEND_STARTED' sh "$marker_b" || true
  if [[ -e "$marker_b" ]]; then echo "started=true" > "$out/rollback-populated-started.txt"; else echo "started=false" > "$out/rollback-populated-started.txt"; fi

  rm -f "$work/old-app/node_modules"
  ;;
startup)
  [[ -s "$out/second-push.exit" && -f apps/backend/dist/apps/backend/src/main.js ]]
  [[ ! -e "$out/http.log" ]]
  guard="$root/.scratch/postiz-v2.26.2-implementation/evidence/16/loopback.cjs"
  base=http://127.0.0.1:52930
  env -i HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" PATH="$node_bin:/usr/bin:/bin:/usr/local/bin" CI=1 DATABASE_URL="$dburl" \
    REDIS_URL="redis://127.0.0.1:${REDIS_PORT:-56331}" TEMPORAL_ADDRESS="127.0.0.1:${TEMPORAL_PORT:-57231}" TEMPORAL_NAMESPACE=default \
    PORT=52930 JWT_SECRET=synthetic-upgrade13 MAIN_URL="$base" FRONTEND_URL="$base" \
    NEXT_PUBLIC_BACKEND_URL="$base" BACKEND_INTERNAL_URL="$base" STORAGE_PROVIDER=local \
    UPLOAD_DIRECTORY="$work/uploads" NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY=/uploads IS_GENERAL=true NOT_SECURED=true \
    CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 DO_NOT_TRACK=1 MASTRA_TELEMETRY_DISABLED=true \
    NODE_OPTIONS="--require=$guard --require=$here/listen-local.cjs" var/docker/entrypoint.sh node --experimental-require-module \
    apps/backend/dist/apps/backend/src/main.js > "$out/startup.log" 2>&1 &
  app_pid=$!
  trap 'kill "$app_pid" 2>/dev/null || :; wait "$app_pid" 2>/dev/null || :; rm -rf "$work"' EXIT
  for i in $(seq 1 100); do
    curl --noproxy '*' --fail --silent "$base/" >/dev/null && break
    kill -0 "$app_pid"; sleep 1
  done
  SMOKE_BASE_URL="$base" SMOKE_API_PREFIX="" python3 "$here/http-check.py" > "$out/http.log"
  grep -q 'database schema is in sync; starting:' "$out/startup.log"
  ;;
*) exit 2 ;;
esac
echo "$mode passed"
