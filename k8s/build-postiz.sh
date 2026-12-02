#!/usr/bin/env bash
# ============================================================
# Postiz ACR publish (publish only, never deploys)
#
# Builds from one repository snapshot using k8s/Dockerfile. Only the
# application image is published (with :latest for clean releases).
#
# Usage:
#   ./k8s/build-postiz.sh                    # single ACR build for HEAD
#   ./k8s/build-postiz.sh <git_tag>          # single ACR build with explicit tag
#   ./k8s/build-postiz.sh --allow-dirty      # allow dirty tree (-dirty tag; skips :latest)
#   ./k8s/build-postiz.sh --rebuild-cache    # build all stages with --no-cache --pull
#   ./k8s/build-postiz.sh --local <image>    # push a locally built image
#
# Deployment is a separate action: ./k8s/deploy-postiz.sh
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel 2>/dev/null || true)"

if [ -z "$REPO_ROOT" ]; then
  echo "build-postiz: not inside a git work tree: $SCRIPT_DIR" >&2
  exit 2
fi

# The wrapper captures the exact published reference while keeping progress visible.
if [ "${POSTIZ_PRINT_PUBLISHED_IMAGE:-0}" = 1 ]; then
  exec 3>&1 1>&2
fi

LOCAL_MODE=0
LOCAL_IMAGE=""
GIT_TAG=""
ALLOW_DIRTY=0
REBUILD_CACHE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --local)
      LOCAL_MODE=1
      shift
      if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
        LOCAL_IMAGE="$1"
        shift
      fi
      # The optional value was consumed above; skip the loop's own shift so
      # `--local <image>` as the last argument does not shift past the end.
      continue
      ;;
    --allow-dirty)
      ALLOW_DIRTY=1
      ;;
    --rebuild-cache)
      REBUILD_CACHE=1
      ;;
    -h|--help)
      sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*)
      echo "build-postiz: unknown argument: $1" >&2
      exit 2
      ;;
    *)
      if [ -n "$GIT_TAG" ]; then
        echo "build-postiz: multiple image tags specified ($GIT_TAG and $1)" >&2
        exit 2
      fi
      GIT_TAG="$1"
      ;;
  esac
  shift
done

if [ "$LOCAL_MODE" -eq 1 ] && [ -z "$LOCAL_IMAGE" ]; then
  echo "build-postiz: --local needs an image name" >&2
  exit 2
fi

if [ ! -f "$SCRIPT_DIR/lib/build-cache.sh" ]; then
  echo "build-postiz: missing helper $SCRIPT_DIR/lib/build-cache.sh" >&2
  exit 2
fi
# shellcheck source=lib/build-cache.sh
. "$SCRIPT_DIR/lib/build-cache.sh"

ACR_NAME="${BUILD_ACR:-$BUILD_CACHE_ACR_NAME_DEFAULT}"
ACR_HOST="${BUILD_ACR_HOST:-}"
IMAGE_NAME="$BUILD_CACHE_APP_REPO"

# ------------------------------------------------------------
# Guard worktree (and validate build inputs for remote builds)
# before touching ACR or Docker.
# ------------------------------------------------------------
SOURCE_COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD)"
WORKTREE_STATE="$(build_cache_check_worktree "$REPO_ROOT" "$ALLOW_DIRTY")"
BUILD_TMP="$(mktemp -d)"
trap 'rm -rf "$BUILD_TMP"' EXIT
if [ "$LOCAL_MODE" -eq 1 ]; then
  # Resolve the tag once. Push this immutable image ID even if the local tag moves.
  metadata="$(docker image inspect "$LOCAL_IMAGE" | node "$SCRIPT_DIR/lib/candidate-source.cjs" "$SCRIPT_DIR/BUILD_PROVENANCE.json")"
  read -r LOCAL_IMAGE_ID SOURCE_COMMIT CANDIDATE_STATE <<< "$metadata"
  if [ "$CANDIDATE_STATE" = dirty ]; then
    if [ "$ALLOW_DIRTY" -ne 1 ]; then
      echo "build-postiz: publishing a dirty candidate requires --allow-dirty" >&2
      exit 2
    fi
    WORKTREE_STATE=dirty
  fi
else
  build_cache_snapshot "$REPO_ROOT" "$SOURCE_COMMIT" "$WORKTREE_STATE" "$BUILD_TMP" >/dev/null
  CONTEXT="$BUILD_TMP/context"
  node_version="$(build_cache_node_version "$CONTEXT")"
  pnpm_version="$(build_cache_pnpm_version "$CONTEXT")"
fi

if [ -z "$GIT_TAG" ]; then
  GIT_TAG="${SOURCE_COMMIT:0:12}"
  if [ "$WORKTREE_STATE" = dirty ]; then GIT_TAG+="-dirty"; fi
fi
build_cache_validate_publish_tag "$GIT_TAG" "$WORKTREE_STATE"
PUSH_LATEST=1
if [ "$WORKTREE_STATE" = dirty ] || [ "$GIT_TAG" = latest ]; then PUSH_LATEST=0; fi

if [ -z "$ACR_HOST" ]; then
  if [ "$ACR_NAME" = "$BUILD_CACHE_ACR_NAME_DEFAULT" ]; then
    ACR_HOST="$BUILD_CACHE_ACR_HOST_DEFAULT"
  else
    ACR_HOST="$(az acr show --name "$ACR_NAME" --query loginServer --output tsv)"
  fi
fi
if [[ ! "$ACR_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*(:[0-9]+)?$ ]]; then
  echo "build-postiz: invalid ACR login server" >&2
  exit 2
fi
ACR_IMAGE="${ACR_HOST}/${IMAGE_NAME}:${GIT_TAG}"

if [ "$LOCAL_MODE" -eq 1 ]; then
  echo "============================================"
  echo " Postiz publish (local image push)"
  echo "============================================"
  echo " registry : ${ACR_HOST}"
  echo " image    : ${IMAGE_NAME}:${GIT_TAG}"
  echo " local    : ${LOCAL_IMAGE}"
  echo " worktree : ${WORKTREE_STATE}"
  if [ "$WORKTREE_STATE" = dirty ]; then
    echo " latest   : skipped (dirty worktree)"
  fi
  echo "============================================"

  az acr login --name "$ACR_NAME"

  # Only this invocation owns the staging tag. All public tags are created
  # from the resulting registry digest, even when local candidates race.
  staging_tag="stage-$(node -p 'require("node:crypto").randomUUID()')"
  staging_image="$ACR_HOST/$IMAGE_NAME:$staging_tag"
  cleanup_promotion() {
    if [ "${staging_pushed:-0}" = 1 ]; then
      az acr repository untag --name "$ACR_NAME" --image "$IMAGE_NAME:$staging_tag" >&2 ||
        echo "build-postiz: could not remove temporary ACR tag $staging_image" >&2
    fi
    docker image rm "$staging_image" >/dev/null 2>&1 || true
    rm -rf "$BUILD_TMP"
  }
  trap cleanup_promotion EXIT
  docker tag "$LOCAL_IMAGE_ID" "$staging_image"
  docker push "$staging_image" | tee "$BUILD_TMP/push.log"
  staging_pushed=1
  PUBLISHED_DIGEST="$(awk -v tag="$staging_tag:" '$1 == tag && $2 == "digest:" { print $3 }' "$BUILD_TMP/push.log")"
  if [[ ! "$PUBLISHED_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "build-postiz: push did not return a valid manifest digest" >&2
    exit 1
  fi
  tags=(--tag "$ACR_IMAGE")
  if [ "$PUSH_LATEST" -eq 1 ]; then tags+=(--tag "$ACR_HOST/$IMAGE_NAME:latest"); fi
  docker buildx imagetools create --prefer-index=false "${tags[@]}" "$ACR_HOST/$IMAGE_NAME@$PUBLISHED_DIGEST"
else
  sentry_token="${SENTRY_AUTH_TOKEN:-}"
  if [[ ! "$sentry_token" =~ [^[:space:]] ]]; then sentry_token=""; fi
  latest=skip
  if [ "$PUSH_LATEST" -eq 1 ]; then latest=publish; fi
  app_task=(az acr run --registry "$ACR_NAME" --file k8s/build-app.yaml --timeout 3600
    --set "nodeVersion=$node_version" --set "pnpmVersion=$pnpm_version"
    --set "image=$ACR_IMAGE" --set "pushLatest=$latest" --set "latestImage=$ACR_HOST/$IMAGE_NAME:latest"
    --no-logs --query "(outputImages || properties.outputImages)[?repository=='$IMAGE_NAME' && tag=='$GIT_TAG'].digest | [0]" --output tsv)
  if [ "$REBUILD_CACHE" -eq 1 ]; then app_task+=(--set refresh=force); fi
  echo "Building $ACR_IMAGE"
  if [ -n "$sentry_token" ]; then
    for slug in "${SENTRY_ORG:-}" "${SENTRY_PROJECT:-}"; do
      if [[ ! "$slug" =~ ^[a-zA-Z0-9_.-]*$ ]]; then
        echo "build-postiz: invalid Sentry organization or project slug" >&2
        exit 2
      fi
    done
    # Azure CLI reads the secret task value from stdin.
    # The token is absent from process arguments and the uploaded context.
    PUBLISHED_DIGEST="$(printf '%s' "$sentry_token" | "${app_task[@]}" \
      --set "sentryRelease=$SOURCE_COMMIT" --set "sentryOrg=${SENTRY_ORG:-}" --set "sentryProject=${SENTRY_PROJECT:-}" \
      --set-secret sentryToken=@- "$CONTEXT")"
  else
    PUBLISHED_DIGEST="$("${app_task[@]}" "$CONTEXT")"
  fi
fi

if [[ ! "$PUBLISHED_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "build-postiz: publish did not return a manifest digest for $ACR_IMAGE" >&2
  exit 1
fi
echo "Published ${ACR_IMAGE}@$PUBLISHED_DIGEST"
if [ "${POSTIZ_PRINT_PUBLISHED_IMAGE:-0}" = 1 ]; then
  printf '%s@%s\n' "$ACR_IMAGE" "$PUBLISHED_DIGEST" >&3
fi
