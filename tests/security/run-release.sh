#!/usr/bin/env bash
# Usage: bash tests/security/run-release.sh PRODUCT_REVISION LOG_DIRECTORY [NODE_MODULES]
set -euo pipefail
if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo 'Usage: run-release.sh PRODUCT_REVISION LOG_DIRECTORY [NODE_MODULES]' >&2
  exit 2
fi
harness=$(cd "$(dirname "$0")/../.." && pwd -P)
product=$(git -C "$harness" rev-parse --verify "$1^{commit}")
mkdir -p "$2"
logs=$(cd "$2" && pwd -P)
dependencies=$(cd "${3:-$harness/node_modules}" && pwd -P)
if [[ -e "$logs/summary.txt" ]]; then
  echo 'Choose an empty evidence directory to preserve the prior run.' >&2
  exit 2
fi
snapshot=$(mktemp -d "${TMPDIR:-/tmp}/postiz-security.XXXXXXXX")
trap 'rm -rf -- "$snapshot"' EXIT
git -C "$harness" archive "$product" | tar -xf - -C "$snapshot"
mkdir -p "$snapshot/tests/security" "$snapshot/node_modules"
cd "$harness"
overlays=(tests/fixtures/dashboard-harness.ts tests/security/*.test.ts tests/security-psa-v2261.test.ts tests/security-psa-v2261-ui.test.tsx)
if [[ -f "$snapshot/tests/security/run-release.sh" ]]; then
  test_source=product
else
  test_source=backported-fixtures
  for file in "${overlays[@]}"; do cp "$file" "$snapshot/$file"; done
  cp -R tests/fixtures/playback "$snapshot/tests/fixtures/"
fi
# The hoisted packages and Prisma client are read-only inputs. Vite's caches
# belong to this snapshot, including when multiple commits run concurrently.
node - "$dependencies" "$snapshot/node_modules" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const [source, target] = process.argv.slice(2);
for (const name of fs.readdirSync(source)) {
  if (!name.startsWith('.') || ['.bin', '.prisma'].includes(name)) {
    fs.symlinkSync(path.join(source, name), path.join(target, name));
  }
}
JS
cd "$snapshot"
fixtures=(tests/security/*.ts tests/fixtures/dashboard-harness.ts tests/security-psa-v2261*)
if [[ -d tests/fixtures/playback ]]; then fixtures+=(tests/fixtures/playback/*); fi
shasum -a 256 "${fixtures[@]}" > "$logs/test-files.sha256"
{
  echo "product=$product"
  echo "test_source=$test_source"
  echo "test_branch=$(git -C "$harness" rev-parse HEAD)"
  echo "dependencies=$dependencies"
  node --version
  pnpm --version
} > "$logs/summary.txt"
failed=0
run_batch() {
  local label=$1
  shift
  local result=0
  env -i HOME="$HOME" PATH="$PATH" CI=1 NO_COLOR=1 NOT_SECURED= JWT_SECRET=local-security-fixture \
    FRONTEND_URL=http://127.0.0.1 CHROME_PATH="${CHROME_PATH:-}" \
    pnpm exec vitest run --maxWorkers=1 --reporter=verbose "$@" > "$logs/$label.log" 2>&1 || result=$?
  echo "$label=$result" | tee -a "$logs/summary.txt"
  if (( result != 0 )); then failed=1; fi
}
run_batch v2262 tests/security/policies.test.ts tests/security/channel-authorization.test.ts
run_batch legacy tests/security-psa-v2261.test.ts tests/security-psa-v2261-ui.test.tsx
run_batch browser tests/security/browser.test.ts
exit "$failed"
