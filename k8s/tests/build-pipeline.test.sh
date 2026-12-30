#!/usr/bin/env bash
# ============================================================
# Offline fixture tests for the local four-layer Docker build.
#
# Runs entirely inside throwaway Git repositories with stubbed
# `docker`, `az`, and `kubectl` binaries ahead on PATH.
# Never talks to a real registry, cluster, or Docker daemon.
#
# Usage: ./k8s/tests/build-pipeline.test.sh
# ============================================================
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
K8S_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=lib/assert.sh
. "$SCRIPT_DIR/lib/assert.sh"
# shellcheck source=lib/fixture.sh
. "$SCRIPT_DIR/lib/fixture.sh"

# ------------------------------------------------------------
# Throwaway Git fixture repository & stateful CLI stubs
# ------------------------------------------------------------
WORK="$(mktemp -d "${TMPDIR:-/tmp}/postiz-pipeline-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

FIXTURE="$WORK/repo"
setup_test_fixture_repo "$FIXTURE" "pipeline test" "$K8S_DIR"

# Resolve physical fixture path (macOS /var -> /private/var)
FIXTURE_PHYS="$(git -C "$FIXTURE" rev-parse --show-toplevel)"
FIXTURE_K8S="$FIXTURE_PHYS/k8s"
HEAD_FULL="$(git -C "$FIXTURE_PHYS" rev-parse HEAD)"
HEAD_SHORT="$(git -C "$FIXTURE_PHYS" rev-parse --short=12 HEAD)"
BASE_TAG="$("$FIXTURE_K8S/lib/build-cache.sh" base-tag --repo "$FIXTURE_PHYS")"
DEPS_HASH="$("$FIXTURE_K8S/lib/build-cache.sh" deps-hash --repo "$FIXTURE_PHYS" --base-tag "$BASE_TAG")"

STUB="$WORK/stubs"
mkdir -p "$STUB"
CALLS="$WORK/calls.log"
LOCAL_IMAGES="$WORK/local-images.txt"
export STUB_LOCAL_IMAGES="$LOCAL_IMAGES"
unset SENTRY_AUTH_TOKEN SENTRY_ORG SENTRY_PROJECT DOCKER_DEFAULT_PLATFORM
touch "$LOCAL_IMAGES"
export STUB_CLI_IMPL="$SCRIPT_DIR/lib/build-cli.cjs"
for cli in docker az kubectl; do
  cat > "$STUB/$cli" <<'STUBEOF'
#!/usr/bin/env bash
exec node "$STUB_CLI_IMPL" "${0##*/}" "$@"
STUBEOF
done
chmod +x "$STUB/docker" "$STUB/az" "$STUB/kubectl"

# ------------------------------------------------------------
# k8s/build-local.sh
# ------------------------------------------------------------
echo ""
echo "build-local.sh: cold local 4-layer build"
: > "$CALLS"
: > "$LOCAL_IMAGES"
rm -f "$FIXTURE_K8S/BUILD_PROVENANCE.json"

STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" >"$WORK/local-cold.log" 2>&1
rc=$?
assert_eq "build-local cold build exits 0" "$rc" "0"
if [ "$rc" -ne 0 ]; then sed 's/^/       | /' "$WORK/local-cold.log"; fi

assert_contains "build-local directs releases through Jenkins" "$WORK/local-cold.log" 'Jenkins'
assert_not_regex "build-local never invokes az, kubectl, docker login/push/pull" "$CALLS" '^(az |kubectl |docker (login|push|pull) )'
assert_not_regex "build-local never passes NEXT_PUBLIC_* build args" "$CALLS" 'NEXT_PUBLIC_'
assert_not_regex "build-local normal cold build omits --no-cache" "$CALLS" '--no-cache'

# Verify exact ordered 4-layer docker build sequence from repo root
assert_eq "cold local build runs four stages" "$(grep -c '^docker build ' "$CALLS")" 4
assert_contains "runtime build uses resolved local base" "$CALLS" "--build-arg BASE_IMAGE=postiz-base:id-"
assert_contains "app uses resolved local deps" "$CALLS" "--build-arg DEPS_IMAGE=postiz-deps:id-"
assert_contains "app uses pinned runtime deps" "$CALLS" "--build-arg RUNTIME_DEPS_IMAGE=postiz-runtime-deps:id-"

assert_file "$FIXTURE_K8S/BUILD_PROVENANCE.json" "build-local writes k8s/BUILD_PROVENANCE.json"
if PROV="$FIXTURE_K8S/BUILD_PROVENANCE.json" HEAD_FULL="$HEAD_FULL" HEAD_SHORT="$HEAD_SHORT" BASE_TAG="$BASE_TAG" DEPS_HASH="$DEPS_HASH" node -e '
  const fs = require("node:fs");
  const p = JSON.parse(fs.readFileSync(process.env.PROV, "utf8"));
  const checks = [
    [p.imageTag === `postiz-candidate:${process.env.HEAD_SHORT}`, "imageTag matches default postiz-candidate:<short-sha>"],
    [p.published === false && p.registryDigest === null, "published=false and registryDigest=null"],
    [p.source?.commit === process.env.HEAD_FULL, "source.commit matches HEAD"],
    [p.source?.worktreeState === "clean", "source.worktreeState is clean"],
    [p.source?.worktreeDigest === null, "source.worktreeDigest is null when clean"],
    [p.source?.buildContext === ".", "source.buildContext is repo root"],
    [p.cacheLayers?.baseTag === process.env.BASE_TAG, "cacheLayers.baseTag recorded"],
    [p.cacheLayers?.depsHash === process.env.DEPS_HASH, "cacheLayers.depsHash recorded"],
    [p.cacheLayers?.base?.image === `postiz-base:${process.env.BASE_TAG}-linux-arm64` && p.cacheLayers?.base?.cacheStatus === "built", "cacheLayers.base recorded as built"],
    [p.cacheLayers?.deps?.image === `postiz-deps:${process.env.DEPS_HASH}-linux-arm64` && p.cacheLayers?.deps?.cacheStatus === "built", "cacheLayers.deps recorded as built"],
    [p.cacheLayers?.runtimeDeps?.image.startsWith(`postiz-runtime-deps:${process.env.DEPS_HASH}-`) && p.cacheLayers?.runtimeDeps?.cacheStatus === "built", "cacheLayers.runtimeDeps recorded as built"],
    [p.toolchain?.node === "22.24.0" && p.toolchain?.pnpm === "10.6.1" && p.toolchain?.prisma === "6.5.0", "toolchain versions recorded"],
    [typeof p.inputs?.lockfile?.sha256 === "string" && p.inputs.lockfile.sha256.length === 64, "inputs.lockfile sha256 recorded"],
    [/^[0-9a-f]{64}$/.test(p.inputs?.dockerfile?.sha256), "shared Dockerfile digest recorded"],
  ];
  let fail = 0;
  for (const [okFlag, msg] of checks) {
    if (!okFlag) { console.error("FAIL: " + msg); fail++; }
  }
  process.exit(fail === 0 ? 0 : 1);
'; then
  ok "BUILD_PROVENANCE.json is valid JSON with cache layers, source state, toolchain, and digests"
else
  no "BUILD_PROVENANCE.json is valid JSON with cache layers, source state, toolchain, and digests"
fi

echo ""
echo "build-local.sh: warm local cache hit"
: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" >"$WORK/local-warm.log" 2>&1
assert_eq "build-local warm build exits 0" "$?" "0"

warm_build_count="$(grep -c '^docker build ' "$CALLS" || true)"
assert_eq "build-local warm build runs only 1 docker build (app layer)" "$warm_build_count" "1"
assert_not_regex "build-local warm build skips --target base" "$CALLS" '--target base'
assert_not_regex "build-local warm build skips --target deps" "$CALLS" '--target deps'
assert_not_regex "build-local warm build skips --target runtime-deps" "$CALLS" '--target runtime-deps'
assert_not_regex "build-local warm build omits --no-cache" "$CALLS" '--no-cache'
if PROV="$FIXTURE_K8S/BUILD_PROVENANCE.json" node -e '
  const p = JSON.parse(require("node:fs").readFileSync(process.env.PROV, "utf8"));
  process.exit(
    p.cacheLayers?.base?.cacheStatus === "hit" &&
    p.cacheLayers?.deps?.cacheStatus === "hit" &&
    p.cacheLayers?.runtimeDeps?.cacheStatus === "hit" ? 0 : 1
  );
'; then
  ok "BUILD_PROVENANCE.json records all 3 cache layers as hit"
else
  no "BUILD_PROVENANCE.json records all 3 cache layers as hit"
fi

echo ""
echo "build-local.sh: partial cache miss (lockfile changed)"
printf '# lockfile bump\n' >> "$FIXTURE_PHYS/pnpm-lock.yaml"
git -C "$FIXTURE_PHYS" add pnpm-lock.yaml
git -C "$FIXTURE_PHYS" commit -q -m "bump lockfile"
NEW_HEAD_SHORT="$(git -C "$FIXTURE_PHYS" rev-parse --short=12 HEAD)"
NEW_DEPS_HASH="$("$FIXTURE_K8S/lib/build-cache.sh" deps-hash --repo "$FIXTURE_PHYS" --base-tag "$BASE_TAG")"
: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" >"$WORK/local-partial.log" 2>&1
assert_eq "build-local partial miss exits 0" "$?" "0"
partial_build_count="$(grep -c '^docker build ' "$CALLS" || true)"
assert_eq "build-local partial miss skips base and runs 3 docker builds (deps, runtime-deps, app)" "$partial_build_count" "3"
assert_not_regex "build-local partial miss skips --target base" "$CALLS" '--target base'
assert_not_regex "build-local partial miss omits --no-cache" "$CALLS" '--no-cache'
assert_regex "build-local partial miss builds new postiz-deps:<new-hash>" "$CALLS" "docker build .*--target deps.*--tag postiz-deps:${NEW_DEPS_HASH}"
assert_regex "build-local partial miss builds new postiz-runtime-deps:<new-hash>" "$CALLS" "docker build .*--target runtime-deps.*--tag postiz-runtime-deps:${NEW_DEPS_HASH}"

echo ""
echo "build-local.sh: --rebuild-cache forces all 3 cache layers with --no-cache"
: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" --rebuild-cache --tag custom:rebuilt >"$WORK/local-rebuild.log" 2>&1
assert_eq "build-local --rebuild-cache exits 0" "$?" "0"
assert_regex "build-local --tag overrides app image tag" "$CALLS" 'docker build .*--tag custom:rebuilt '
if CALLS_FILE="$CALLS" node -e '
  const fs = require("node:fs");
  const builds = fs.readFileSync(process.env.CALLS_FILE, "utf8").trim().split("\n").filter((l) => l.startsWith("docker build "));
  const checks = [
    [builds.length === 4, `expected 4 builds, got ${builds.length}`],
    [builds.every((cmd, i) => cmd.includes("--pull") === (i < 2)), "only the two public Node parents are pulled on refresh"],
    [builds[0]?.includes("--target base") && builds[0]?.includes("--no-cache"), "layer 1 (base) passes --no-cache under --rebuild-cache"],
    [builds[1]?.includes("--target deps") && builds[1]?.includes("--no-cache"), "layer 2 (deps) passes --no-cache under --rebuild-cache"],
    [builds[2]?.includes("--target runtime-deps") && builds[2]?.includes("--no-cache"), "layer 3 (runtime-deps) passes --no-cache under --rebuild-cache"],
    [builds[3]?.includes("/Dockerfile.app ") && !builds[3]?.includes("--no-cache"), "layer 4 (app) omits --no-cache"],
  ];
  let fail = 0;
  for (const [okFlag, msg] of checks) {
    if (!okFlag) { console.error("FAIL: " + msg + "\n  builds=" + JSON.stringify(builds, null, 2)); fail++; }
  }
  process.exit(fail === 0 ? 0 : 1);
'; then
  ok "build-local --rebuild-cache passes --no-cache to all 3 cache layers and omits it on app layer"
else
  no "build-local --rebuild-cache passes --no-cache to all 3 cache layers and omits it on app layer"
fi
if PROV="$FIXTURE_K8S/BUILD_PROVENANCE.json" node -e '
  const p = JSON.parse(require("node:fs").readFileSync(process.env.PROV, "utf8"));
  process.exit(
    p.imageTag === "custom:rebuilt" &&
    p.cacheLayers?.base?.cacheStatus === "rebuilt" &&
    p.cacheLayers?.deps?.cacheStatus === "rebuilt" &&
    p.cacheLayers?.runtimeDeps?.cacheStatus === "rebuilt" ? 0 : 1
  );
'; then
  ok "BUILD_PROVENANCE.json records custom tag and rebuilt cache statuses"
else
  no "BUILD_PROVENANCE.json records custom tag and rebuilt cache statuses"
fi

echo ""
echo "build-local.sh: dirty tree guard & --allow-dirty"
printf 'dirty\n' > "$FIXTURE_PHYS/untracked.txt"
: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" >"$WORK/local-dirty.log" 2>&1
assert_eq "build-local rejects dirty tree by default with exit 2" "$?" "2"
assert_not_regex "dirty tree never reaches docker" "$CALLS" '^docker '
assert_regex "dirty tree error guides operator to --allow-dirty" "$WORK/local-dirty.log" '--allow-dirty'

: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" --allow-dirty >"$WORK/local-allow-dirty.log" 2>&1
assert_eq "build-local --allow-dirty succeeds on dirty tree" "$?" "0"
assert_regex "build-local --allow-dirty appends -dirty suffix to postiz-candidate tag" "$CALLS" "docker build .*--tag postiz-candidate:${NEW_HEAD_SHORT}-dirty "
if PROV="$FIXTURE_K8S/BUILD_PROVENANCE.json" NEW_HEAD_SHORT="$NEW_HEAD_SHORT" node -e '
  const p = JSON.parse(require("node:fs").readFileSync(process.env.PROV, "utf8"));
  process.exit(
    p.imageTag === `postiz-candidate:${process.env.NEW_HEAD_SHORT}-dirty` &&
    p.source?.worktreeState === "dirty" &&
    typeof p.source?.worktreeDigest === "string" &&
    /^[0-9a-f]{64}$/.test(p.source.worktreeDigest) ? 0 : 1
  );
'; then
  ok "BUILD_PROVENANCE.json records postiz-candidate:<sha>-dirty, dirty worktreeState, and 64-hex worktreeDigest"
else
  no "BUILD_PROVENANCE.json records postiz-candidate:<sha>-dirty, dirty worktreeState, and 64-hex worktreeDigest"
fi
rm -f "$FIXTURE_PHYS/untracked.txt"

: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" --allow-dirty >"$WORK/local-allow-dirty-clean.log" 2>&1
assert_eq "build-local --allow-dirty on clean tree exits 0" "$?" "0"
assert_regex "build-local --allow-dirty on clean tree omits -dirty suffix" "$CALLS" "docker build .*--tag postiz-candidate:${NEW_HEAD_SHORT} "

echo ""
echo "build-local.sh: error handling"
mv "$FIXTURE_PHYS/tsconfig.json" "$WORK/tsconfig.json.bak"
git -C "$FIXTURE_PHYS" add -A && git -C "$FIXTURE_PHYS" commit -q -m "drop tsconfig"
: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" >/dev/null 2>&1
assert_eq "build-local exits 1 when a required input is missing" "$?" "1"
assert_not_regex "missing required input never reaches docker" "$CALLS" '^docker '
mv "$WORK/tsconfig.json.bak" "$FIXTURE_PHYS/tsconfig.json"
git -C "$FIXTURE_PHYS" add -A && git -C "$FIXTURE_PHYS" commit -q -m "restore tsconfig"

: > "$CALLS"
STUB_CALLS="$CALLS" STUB_LOCAL_IMAGES="$LOCAL_IMAGES" STUB_DOCKER_FAIL=1 PATH="$STUB:$PATH" \
  "$FIXTURE_K8S/build-local.sh" --tag stub:fail >/dev/null 2>&1
assert_eq "build-local propagates docker build failure" "$?" "1"
assert_not_regex "failed build-local still never invokes az, kubectl, login, or push" "$CALLS" '^(az |kubectl |docker (login|push) )'

export PATH="$STUB:$PATH" STUB_CALLS="$CALLS"
: > "$CALLS"
STUB_FAIL_LAYER=runtime-deps "$FIXTURE_K8S/build-local.sh" --rebuild-cache >/dev/null 2>&1
assert_eq "interrupted local refresh returns failure" "$?" 1
: > "$CALLS"
SENTRY_AUTH_TOKEN=test-only-sentry "$FIXTURE_K8S/build-local.sh" >/dev/null 2>&1
assert_eq "local build recovers interrupted refresh" "$?" 0
assert_regex "local retry builds runtime dependencies" "$CALLS" '^docker build .*--target runtime-deps'
assert_contains "local compiler receives its source revision" "$CALLS" "SENTRY_RELEASE=$(git -C "$FIXTURE_PHYS" rev-parse HEAD)"
assert_contains "classic compiler retains maps" "$CALLS" "--build-arg SENTRY_BUILD_SOURCEMAPS=1"
assert_contains "only the uploader receives the token by name" "$CALLS" "-e SENTRY_AUTH_TOKEN"
compiler_ref="$(awk '/^docker build / && /--target builder / { for (i=1;i<NF;i++) if ($i=="--tag") print $(i+1) }' "$CALLS")"
assert_contains "final app consumes the uploaded compilation" "$CALLS" "--build-arg COMPILED_IMAGE=$compiler_ref"
assert_not_contains "classic build has no secret mount" "$CALLS" "--secret"
: > "$CALLS"
SENTRY_AUTH_TOKEN=test-only-sentry STUB_UPLOADER_CONTAINER_FAIL=1 "$FIXTURE_K8S/build-local.sh" >"$WORK/upload-failed.log" 2>&1
assert_eq "failure to start the upload container fails the local build" "$?" 1
assert_not_contains "no candidate is built when the compiler container cannot start" "$CALLS" "--build-arg COMPILED_IMAGE="
assert_not_contains "local Docker argv excludes token value" "$CALLS" "test-only-sentry"

: > "$CALLS"
DOCKER_DEFAULT_PLATFORM=linux/amd64 "$FIXTURE_K8S/build-local.sh" >/dev/null 2>&1
assert_eq "amd64 can be built after arm64 on the same daemon" "$?" 0
assert_regex "amd64 gets its own base" "$CALLS" 'docker build --platform linux/amd64 .*--tag postiz-base:.*-linux-amd64'
assert_regex "amd64 gets its own builder deps" "$CALLS" 'docker build --platform linux/amd64 .*--tag postiz-deps:.*-linux-amd64'
assert_eq "candidate provenance records the target platform" \
  "$(node -p 'const t = require(process.argv[1]).target; t.os + "/" + t.architecture' "$FIXTURE_K8S/BUILD_PROVENANCE.json")" "linux/amd64"

# Source changes during a cold build must not enter a later layer.
source_path="$FIXTURE_PHYS/apps/backend/src/main.ts"
STUB_EDIT_SOURCE="$source_path" STUB_EXPECT_SOURCE='export const main = 1;' \
  "$FIXTURE_K8S/build-local.sh" --rebuild-cache >"$WORK/frozen.log" 2>&1
assert_eq "build-local builds all layers from the initial clean commit" "$?" 0
assert_contains "build-local fixture edited the live checkout" "$source_path" 'edited during build'
git -C "$FIXTURE_PHYS" restore apps/backend/src/main.ts
printf 'dirty snapshot\n' > "$source_path"
STUB_EDIT_SOURCE="$source_path" STUB_EXPECT_SOURCE='dirty snapshot' \
  "$FIXTURE_K8S/build-local.sh" --allow-dirty --rebuild-cache >"$WORK/frozen-dirty.log" 2>&1
assert_eq "dirty local build freezes the opted-in contents once" "$?" 0
git -C "$FIXTURE_PHYS" restore apps/backend/src/main.ts

# The cache tag and the actual public base build must use identical pins.
node -e '
  const fs = require("fs");
  const file = process.argv[1], pkg = require(file);
  pkg.engines.node = "22.23.5";
  pkg.packageManager = "pnpm@10.7.0";
  fs.writeFileSync(file, JSON.stringify(pkg));
' "$FIXTURE_PHYS/package.json"
: > "$CALLS"
"$FIXTURE_K8S/build-local.sh" --allow-dirty >/dev/null 2>&1
assert_eq "build-local accepts changed toolchain pins" "$?" 0
assert_eq "build-local sends updated pins to both public-base builds" "$(grep -c -- '--build-arg NODE_VERSION=22.23.5 --build-arg PNPM_PACKAGE=pnpm@10.7.0' "$CALLS")" 2
for invalid in 'node:>=22' 'node:22' 'node:022.24.0' 'pnpm:pnpm@latest' 'pnpm:pnpm@10.6' 'pnpm:pnpm@10.06.1'; do
  field="${invalid%%:*}"
  value="${invalid#*:}"
  git -C "$FIXTURE_PHYS" show "$HEAD_FULL:package.json" > "$FIXTURE_PHYS/package.json"
  node -e '
    const fs = require("node:fs");
    const [file, field, value] = process.argv.slice(1);
    const pkg = JSON.parse(fs.readFileSync(file));
    if (field === "node") pkg.engines.node = value;
    else pkg.packageManager = value;
    fs.writeFileSync(file, JSON.stringify(pkg));
  ' "$FIXTURE_PHYS/package.json" "$field" "$value"
  git -C "$FIXTURE_PHYS" commit -qam "fixture: invalid $field pin"
  : > "$CALLS"
  "$FIXTURE_K8S/build-local.sh" >"$WORK/invalid-pin.log" 2>&1
  assert_eq "build-local rejects an invalid $field pin" "$?" 1
  assert_contains "build-local explains the invalid pin" "$WORK/invalid-pin.log" "invalid pinned"
  assert_not_regex "build-local rejects the invalid pin before external calls" "$CALLS" '^(docker|az|kubectl) '
done
report_and_exit "build-pipeline"
