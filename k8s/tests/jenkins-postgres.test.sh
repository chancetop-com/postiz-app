#!/usr/bin/env bash
# Local PostgreSQL fixture. Requires cached postgres:17-alpine and the
# candidate's installed Node, pnpm and Prisma. Never uses a default DB URL.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
export WORKSPACE=$(mktemp -d)
export HOME="$WORKSPACE/home" TMPDIR="$WORKSPACE/tmp"
export COREPACK_ENABLE_NETWORK=0 npm_config_offline=true CHECKPOINT_DISABLE=1
mkdir "$HOME" "$TMPDIR" "$WORKSPACE/docker"
unset DATABASE_URL DOCKER_CONTEXT DOCKER_HOST
fixture() { docker --host unix:///var/run/docker.sock --config "$WORKSPACE/docker" "$@"; }
pg=''
cleanup() {
  if [[ -n $pg ]]; then fixture stop -t 2 "$pg" >/dev/null; fi
  rm -rf "$WORKSPACE"
}
trap cleanup EXIT
pg=$(fixture run --pull=never -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_USER=postiz -e POSTGRES_DB=postiz -e POSTGRES_PASSWORD=fixture postgres:17-alpine)
address=$(fixture port "$pg" 5432/tcp)
[[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]]
for i in {1..45}; do
  fixture exec "$pg" pg_isready -h 127.0.0.1 -U postiz -d postiz >/dev/null && break
  sleep 1
done
sql() { fixture exec -i "$pg" psql -XAtq -v ON_ERROR_STOP=1 -U postiz -d postiz; }
# Use private copies so the real Prisma generator never writes shared modules.
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
mkdir -p "$WORKSPACE/source/$(dirname "$schema")" "$WORKSPACE/source/node_modules/.bin"
cd "$WORKSPACE/source"
cp "$repo/$schema" "$schema"
cp "$repo/package.json" .
cp -RH "$repo/node_modules/prisma" "$repo/node_modules/@prisma" node_modules/
ln -s ../prisma/build/index.js node_modules/.bin/prisma
export DATABASE_URL="postgresql://postiz:fixture@$address/postiz"

pnpm run prisma-db-push </dev/null
sql <<'SQL'
INSERT INTO "Organization"(id, name, "updatedAt") VALUES ('fixture', 'kept', now());
SQL
echo 'PASS: initialized an existing empty database'

pnpm run prisma-db-push </dev/null
test "$(echo "SELECT name FROM \"Organization\" WHERE id='fixture'" | sql)" = kept
echo 'PASS: another release preserves existing workspaces'

sql <<'SQL'
ALTER TABLE "Organization" ADD COLUMN "obsolete" text;
UPDATE "Organization" SET "obsolete"='must survive';
SQL
if pnpm run prisma-db-push </dev/null; then
  echo 'A destructive change was automatically accepted' >&2; exit 1
fi
test "$(echo "SELECT \"obsolete\" FROM \"Organization\" WHERE id='fixture'" | sql)" = 'must survive'
echo 'PASS: data-loss warning stops synchronization without dropping existing values'
