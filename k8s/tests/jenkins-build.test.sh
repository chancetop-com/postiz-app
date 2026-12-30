#!/usr/bin/env bash
# Exercise the Jenkins checkout with the real root build command and local-only packages.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
source "$repo/k8s/tests/lib/fixture.sh"
export WORKSPACE=$(mktemp -d)
trap 'rm -rf "$WORKSPACE"' EXIT
export COREPACK_ENABLE_NETWORK=0 npm_config_offline=true CI=true
setup_jenkins_fixture "$repo"
mkdir -p apps/frontend/public vendor/{prisma,compiler}
echo logo > apps/frontend/public/logo.svg
echo '{"name":"compiler","version":"1.0.0"}' > vendor/compiler/package.json
cp "$repo/pnpm-workspace.yaml" .
# Use an offline stand-in for the external Prisma CLI. The actual pnpm runner
# selects and schedules the apps. Each compiler must have exclusive access.
echo 'node-linker=hoisted' > .npmrc
echo '{"name":"prisma","version":"6.5.0","bin":{"prisma":"cli.sh"}}' > vendor/prisma/package.json
cat > vendor/prisma/cli.sh <<'SH'
#!/bin/sh
set -eu
if test "$1" = db && test "$2" = push; then
  test -s "$4"
  echo "$RUN" > "$WORKSPACE/push"
  exit 0
fi
test "$1" = generate && test "$2" = --schema && test -s "$3" || exit 1
mkdir -p node_modules/.prisma/client node_modules/@prisma/engines
echo "module.exports = '$RUN'" > node_modules/.prisma/client/index.js
echo "$RUN" > node_modules/@prisma/engines/schema-engine-test
echo "$RUN" >> "$WORKSPACE/generations"
SH
chmod +x vendor/prisma/cli.sh
node - "$repo/package.json" <<'JS'
const fs = require('node:fs');
const {scripts} = require(process.argv[2]);
const pkg = require('./package.json');
pkg.scripts = Object.fromEntries(['build', 'postinstall', 'prisma-generate', 'prisma-db-push'].map(k => [k, scripts[k]]));
pkg.pnpm = {overrides: {prisma: 'file:vendor/prisma'}};
pkg.devDependencies = {compiler: 'file:vendor/compiler'};
fs.writeFileSync('package.json', JSON.stringify(pkg));
for (const app of fs.readdirSync('apps')) {
  fs.writeFileSync('apps/' + app + '/package.json', JSON.stringify({name: app, scripts: {build: 'bash ../../compile.sh'}}));
}
JS
cat > compile.sh <<'SH'
#!/usr/bin/env bash
set -eu
test "$(node -p "require('../../node_modules/.prisma/client')")" = "$RUN"
test -d ../../node_modules/compiler
mkdir "$WORKSPACE/compiling"
trap 'rmdir "$WORKSPACE/compiling"' EXIT
case "$PWD" in
  */frontend) out=.next/BUILD_ID ;;
  */backend|*/orchestrator) out="dist/apps/$(basename "$PWD")/src/main.js" ;;
  *) echo 'Unexpected app build' >&2; exit 1 ;;
esac
if test -e "${out%%/*}"; then echo "stale outputs in $PWD" >&2; exit 1; fi
mkdir -p "$(dirname "$out")"
echo "$RUN" > "$out"
if [[ $out == .next/* ]]; then
  mkdir -p .next/static .next/cache
  touch .next/cache/old .next/static/app.js.map
  echo "$RUN" > .next/static/app.js
fi
SH
pnpm install --offline --lockfile-only --ignore-scripts >/dev/null
git add -A
git commit -qm 'fixture toolchain and workspace'
build() {
  export RUN="$1"
  bash k8s/jenkins/build.sh
  for f in apps/frontend/.next/BUILD_ID apps/backend/dist/apps/backend/src/main.js apps/orchestrator/dist/apps/orchestrator/src/main.js; do
    test "$(cat "$f")" = "$RUN"
  done
  test "$(grep -cx "$RUN" "$WORKSPACE/generations")" = 1
  test -d "$WORKSPACE/postiz-pnpm-store"
  echo "PASS: $RUN produced all three applications"
}
# Model the Jenkins image with a different Node patch and old pnpm.
# Bootstrap may only install the candidate versions outside the checkout.
export REAL_NODE=$(command -v node) REAL_PNPM=$(command -v pnpm)
mkdir "$WORKSPACE/bin"
cat > "$WORKSPACE/bin/node" <<'SH'
#!/bin/sh
if test "$1" = --version; then echo v22.0.0; else exec "$REAL_NODE" "$@"; fi
SH
cat > "$WORKSPACE/bin/pnpm" <<'SH'
#!/bin/sh
set -eu
case "$1" in
  --version) echo 9.0.0 ;;
  add)
    test "$PWD" = "$WORKSPACE/postiz-tools"
    case " $* " in *" node@22.24.0 pnpm@10.6.1 "*) ;; *) exit 1 ;; esac
    mkdir -p node_modules/.bin
    ln -s "$REAL_NODE" node_modules/.bin/node
    ln -s "$REAL_PNPM" node_modules/.bin/pnpm
    ;;
  *) echo "wrong version of pnpm invoked" >&2; exit 1 ;;
esac
SH
chmod +x "$WORKSPACE/bin/"*
export PATH="$WORKSPACE/bin:$PATH"
build cold
echo cached > "$WORKSPACE/postiz-pnpm-store/marker"
build warm
echo changed > apps/frontend/index.js
git add apps/frontend/index.js
git commit -qm 'frontend-only change'
build frontend-only
test "$(cat "$WORKSPACE/postiz-pnpm-store/marker")" = cached

# The migration still runs in the checkout after staging production modules.
export PATH="$WORKSPACE/postiz-tools/node_modules/.bin:$PATH"
context="$WORKSPACE/image"
bash k8s/jenkins/prepare-image.sh "$context"
cmp k8s/jenkins/Dockerfile "$context/Dockerfile"
pnpm run prisma-db-push
test "$(cat "$WORKSPACE/push")" = frontend-only
echo 'PASS: schema synchronization can use the same checkout after packaging'

# Resolve the runtime packages from the extracted dependency layer.
cd "$context"
tar -xf node_modules.tar
test "$(node -p "require('./node_modules/.prisma/client')")" = frontend-only
test "$(cat node_modules/@prisma/engines/schema-engine-test)" = frontend-only
for app in backend orchestrator; do
  test "$(cat "apps/$app/dist/apps/$app/src/main.js")" = frontend-only
done
test "$(cat apps/frontend/.next/static/app.js)" = frontend-only
test "$(cat apps/frontend/public/logo.svg)" = logo
for f in node_modules/compiler node_modules/.bin .git .npmrc apps/frontend/.next/cache \
         apps/frontend/.next/static/app.js.map apps/frontend/index.js; do
  test ! -e "$f"
done
echo 'PASS: portable runtime includes applications, static files and generated Prisma without build tools'
