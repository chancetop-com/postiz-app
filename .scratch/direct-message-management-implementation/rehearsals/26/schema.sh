#!/usr/bin/env bash
# Run from a clean candidate checkout, passing a prepared baseline checkout.
set -euo pipefail
baseline=$(cd "${1:?expected baseline checkout}" && pwd -P)
candidate=$(pwd -P)
[[ $(git -C "$baseline" rev-parse --short=9 HEAD) == 03bb74383 ]]
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
for root in "$baseline" "$candidate"; do
  [[ -f "$root/$schema" && -d "$root/node_modules/.prisma/client" ]]
  for dir in "$root" "$root/prisma" "$root/${schema%/*}"; do
    [[ ! -e "$dir/.env" && ! -L "$dir/.env" ]]
  done
done
clean() {
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" COREPACK_ENABLE_NETWORK=0 \
    CHECKPOINT_DISABLE=1 PRISMA_GENERATE_SKIP_AUTOINSTALL=1 "$@"
}
socket=${HOME}/.docker/run/docker.sock
if [[ ! -S "$socket" ]]; then socket=/var/run/docker.sock; fi
[[ -S "$socket" ]]
container() { clean docker --host "unix://$socket" "$@"; }
out=$(mktemp -d)
echo "Local logs in $out"
pg=$(container run -d --pull=never --rm --tmpfs /var/lib/postgresql/data:rw,size=512m \
  -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=local postgres:17-alpine)
trap 'container stop -t 5 "$pg" >/dev/null' EXIT
address=$(container port "$pg" 5432/tcp)
[[ $address =~ ^127\.0\.0\.1:[1-9][0-9]{0,4}$ ]]
for i in {1..60}; do
  if container exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
sql() {
  local db=$1
  shift
  container exec -i "$pg" psql -qXAt -v ON_ERROR_STOP=1 -U postgres -d "$db" "$@"
}
sync() {
  local name=$1 db=$2 role=${3:-postgres}
  clean DATABASE_URL="postgresql://$role:local@$address/$db" \
    sh var/docker/entrypoint.sh touch "$out/$name.ok" </dev/null >"$out/$name.log" 2>&1 || return $?
  [[ -f "$out/$name.ok" ]]
}
failed() {
  [[ ! -f "$out/$1.ok" ]]
  grep -F '[startup-sync] schema sync FAILED' "$out/$1.log"
}
inspect_db() {
  local db=$1 tag=$2
  sql "$db" < .scratch/postiz-v2.26.4-implementation/rehearsals/12/catalog.sql >"$out/$tag.catalog"
  sql "$db" >>"$out/$tag.catalog" <<'SQL'
SELECT 'column',table_name,column_name,udt_name,is_nullable,column_default,datetime_precision
  FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,column_name;
SELECT 'enum',typname,array_agg(enumlabel ORDER BY enumsortorder)
  FROM pg_type JOIN pg_enum ON enumtypid=pg_type.oid GROUP BY typname ORDER BY typname;
SQL
  LC_ALL=C sort -o "$out/$tag.catalog" "$out/$tag.catalog"
  sql "$db" <"$out/data.sql" >"$out/$tag.rows"
}
sql postgres <<'SQL'
CREATE DATABASE baseline;
CREATE DATABASE fresh;
CREATE ROLE reader LOGIN PASSWORD 'local';
SQL
(cd "$baseline" && sync baseline baseline)
sql baseline < .scratch/postiz-v2.26.1-implementation/rehearsals/02/seed-old.sql
sql baseline < .scratch/postiz-v2.26.4-implementation/rehearsals/12/seed.sql
sql baseline <<'SQL'
INSERT INTO "AutomationOptOut"(id,platform,"accountId","senderId") VALUES ('local','facebook','account','visitor');
SQL
sql baseline >"$out/data.sql" <<'SQL'
SELECT format('SELECT %L,count(*),md5(coalesce(string_agg(r,'''' ORDER BY r),'''')) FROM (SELECT to_jsonb(t)::text AS r FROM (SELECT %s FROM %I) t) a;',
  table_name, string_agg(quote_ident(column_name),',' ORDER BY ordinal_position),table_name)
FROM information_schema.columns WHERE table_schema='public' GROUP BY table_name ORDER BY table_name;
SQL
inspect_db baseline before
sql postgres <<'SQL'
CREATE DATABASE upgraded TEMPLATE baseline;
CREATE DATABASE denied TEMPLATE baseline;
CREATE DATABASE interrupted TEMPLATE baseline;
SQL
sync fresh fresh
inspect_db fresh fresh
sync upgraded upgraded
inspect_db upgraded after
LC_ALL=C comm -23 "$out/before.catalog" "$out/after.catalog" >"$out/removals"
[[ ! -s "$out/removals" ]]
LC_ALL=C comm -13 "$out/before.catalog" "$out/after.catalog" >"$out/additions"
cut -d'|' -f1 "$out/additions" | uniq -c
awk -F'|' '{sum+=$2} END {print "original rows",sum}' "$out/before.rows"
cmp "$out/before.rows" "$out/after.rows"
cmp "$out/fresh.catalog" "$out/after.catalog"
[[ $(sql upgraded -c 'SELECT count(*) FROM "Integration" WHERE "directMessageCleanup" OR "directMessageUnlinkedAt" IS NOT NULL') == 0 ]]
[[ $(sql upgraded -c 'SELECT count(*) FROM "AutomationRun" WHERE "messageRuleName" IS NOT NULL') == 0 ]]
sync again upgraded
grep 'already in sync' "$out/again.log"
inspect_db upgraded again
cmp "$out/again.catalog" "$out/after.catalog"
cmp "$out/again.rows" "$out/before.rows"
if sync denied denied reader; then exit 1; fi
failed denied
grep -Ei 'must be owner|permission denied|denied access' "$out/denied.log"
inspect_db denied denied
cmp "$out/denied.catalog" "$out/before.catalog"
cmp "$out/denied.rows" "$out/before.rows"

# Let additive DDL start. Cancel only the new database's blocked ALTER statement.
sql interrupted -c 'BEGIN; LOCK "Integration" IN ACCESS SHARE MODE; SELECT pg_sleep(75); COMMIT;' >"$out/lock.log" &
holder=$!
sync cancel interrupted &
attempt=$!
for i in {1..45}; do
  cancelled=$(sql interrupted -c "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname='interrupted' AND wait_event_type='Lock' AND query ILIKE '%ALTER TABLE%'")
  [[ $cancelled == t ]] && break
  sleep 1
done
[[ $cancelled == t ]]
if wait "$attempt"; then exit 1; fi
failed cancel
grep 'canceling statement' "$out/cancel.log"
sql interrupted -c "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname='interrupted' AND wait_event='PgSleep'"
wait "$holder" || true
inspect_db interrupted partial
cmp "$out/partial.rows" "$out/before.rows"
echo "Entries added before interruption"
LC_ALL=C comm -13 "$out/before.catalog" "$out/partial.catalog" | cut -d'|' -f1 | uniq -c
sync recover interrupted
inspect_db interrupted recovered
cmp "$out/recovered.catalog" "$out/after.catalog"
cmp "$out/recovered.rows" "$out/before.rows"

# Force a loss warning on an isolated clone. A read-only account cannot apply drops.
sql postgres -c 'CREATE DATABASE rollback TEMPLATE upgraded'
sql rollback <<'SQL'
INSERT INTO "DirectMessageLabel"(id,"organizationId",name) SELECT 'fixture',id,'Fixture' FROM "Organization" LIMIT 1;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO reader;
SQL
(
  cd "$baseline"
  url="postgresql://reader:local@$address/rollback"
  clean DATABASE_URL="$url" pnpm exec prisma migrate diff --from-url "$url" --to-schema-datamodel "$schema" --script >"$out/reverse.sql"
  grep -c '^DROP TABLE' "$out/reverse.sql"
  clean DATABASE_URL="$url" node -e '
    const client=new (require("@prisma/client").PrismaClient)();
    Promise.all([client.integration.findMany(), client.post.findMany(),client.automationOptOut.findMany()]).then(groups=>{
      if(groups.some(x=>!x.length)) throw Error("missing rows");
      console.log("Baseline reads",groups.map(x=>x.length));
    }).finally(()=>client.$disconnect())'
  if sync reverse rollback reader; then exit 1; fi
  failed reverse
  grep -E 'data loss|must be owner|permission denied|drop the' "$out/reverse.log"
)
inspect_db rollback reverse
cmp "$out/reverse.catalog" "$out/after.catalog"
cmp "$out/reverse.rows" "$out/before.rows"
[[ $(sql rollback -c 'SELECT count(*) FROM "DirectMessageLabel"') == 1 ]]
echo "Schema rehearsal completed"
