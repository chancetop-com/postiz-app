# Container Packaging & Deployment (`k8s/`)

This directory contains the multi-stage Dockerfile, build/publish/deploy
scripts, shared cache helpers (`k8s/lib/`), and offline contract test suites
(`k8s/tests/`) for the single-image Postiz deployment (nginx + PM2 running
`backend`, `frontend`, and `orchestrator`).

All local builds and remote Azure Container Registry (ACR) publishes build
from a snapshot of the **repository root** (`.`) using the root `.dockerignore`
rules (see [ADR-0001](../docs/adr/0001-acr-layered-build-cache.md)). Source
files are never copied into `k8s/`, and no directory-sync utility is required.

## Ingress client addresses

The bundled nginx appends its TCP peer to `X-Forwarded-For`. The API trusts the
local nginx hop. When an ingress or load balancer fronts nginx, set
`POSTIZ_TRUSTED_PROXIES` to a comma-separated list of the proxy IPs or CIDRs
the pod actually sees. Each trusted proxy must append the peer it observed or
overwrite the header with that peer. Express walks the chain from the socket to
the first untrusted address for public request quotas. Use ranges dedicated to
trusted proxies so other workloads cannot supply the client address.

## Actions & Manual Boundary

These are separate actions on purpose. None of them implies the next one.

| Action | Command | Touches |
| --- | --- | --- |
| local build | `./k8s/build-local.sh [--tag NAME] [--allow-dirty] [--rebuild-cache]` | local Docker daemon only |
| publish | `./k8s/build-postiz.sh [tag] [--allow-dirty] [--rebuild-cache]` or `--local <image>` | ACR (`FBRDevAcr`) |
| deploy | `./k8s/deploy-postiz.sh --image <ref> [--namespace NAME]` | Kubernetes cluster |
| one-command wrapper | `./k8s/publish-and-deploy.sh [--deploy] [--dry-run] [--allow-dirty] [--rebuild-cache] [--namespace NAME] [tag]` | publish (→ deploy only with `--deploy`) |

- **`build-local.sh`** operates strictly against the local Docker daemon. It
  never logs in to a remote registry, never pulls private ACR images, never
  pushes images, and never touches Kubernetes.
- **`build-postiz.sh`** publishes to ACR only and never deploys to Kubernetes.
- **`deploy-postiz.sh`** updates the Kubernetes deployment image and waits for
  rollout; it never builds or publishes.
- **`publish-and-deploy.sh`** runs publish by default and rolls out to
  Kubernetes only when `--deploy` is explicitly passed. `--dry-run` validates
  inputs and worktree state and prints the publish plan without executing
  any external commands.
- Real remote ACR publishes and live cluster rollouts are **manual operator
  actions**. Automated test suites and local verification never log in to ACR,
  push images, or mutate Kubernetes deployments. `.github/workflows` build
  automation stays disabled; no CI run is treated as build evidence.

Each build captures the repository root once. A clean build exports the selected
commit with `git archive`. With `--allow-dirty`, Git captures tracked files
and non-ignored untracked inputs in a temporary index and object directory.
The snapshot preserves tracked root files and the repository directory layout.
The Dockerfile, local cache hashes and provenance use that
snapshot until the run finishes. Azure CLI receives the exported tree without
the checkout's Git directory, dependency installs or Git file-monitor socket.

## Cloud build and local cache

`build-postiz.sh` submits one `az acr run`. The task in `k8s/build-app.yaml`
uses the classic Docker builder, as does `build-local.sh`. It builds
`k8s/Dockerfile` from the frozen repository root and pushes the final
`app/postiz:<tag>` image. Clean publishes also tag the same image as `latest`.
The release digest comes from the task's output images.
The publisher streams the build log. Press Ctrl+C to cancel this run while it
is queued or running. You can reopen its log with `az acr task logs -r FBRDevAcr --run-id <id>`.

The `deps` stage installs frozen workspace dependencies and generates Prisma.
Both the compiler and the production dependency prune use that install. The
`runtime-deps` stage checks the pruned Prisma client, CLI and engines on the
slim OS base. The final stage adds the compiled applications and runtime files.

Local builds select the `base`, `deps` and `runtime-deps` targets of the
same Dockerfile. Local cache tags include the build inputs and target platform.
The recipe hash stops at the target stage. Changes to application packaging keep
the cached dependency targets reusable. The runtime-deps tag includes its own
recipe and resolved parent IDs so an interrupted
refresh can resume with matching parents. Set `DOCKER_DEFAULT_PLATFORM` to
override the Docker daemon's native architecture.

Set `BUILD_ACR` to publish to another registry. The publisher looks up its
login server unless `BUILD_ACR_HOST` explicitly supplies the hostname. A
dry run displays a placeholder for a hostname or local candidate tag that
requires a live lookup.

## Worktree Guards & Cache Flags

Before invoking Docker or `az`, `k8s/lib/build-cache.sh` validates all required
repository-root inputs and enforces a clean Git working tree:

- **Clean tree by default**: uncommitted changes or untracked files cause
  `build-local.sh`, `build-postiz.sh`, and `publish-and-deploy.sh` to exit `2`
  so accidental edits cannot ship under a clean commit tag.
- **`--allow-dirty`**: explicitly permits building or publishing from a dirty
  working tree and automatically appends `-dirty` to the default 12-character
  HEAD SHA tag (`<short-sha>-dirty`). Dirty ACR publishes (both source builds
  and `--local` pushes) push **only** `app/postiz:<tag>` and never overwrite
  `app/postiz:latest`. Local provenance also records `worktreeState: "dirty"`
  and a `worktreeDigest`. Explicit `latest` is rejected for dirty builds.
  Local candidates carry their source commit and worktree state as image labels.
  Promotion pushes the selected image ID under a per-run staging tag, then
  uses `docker buildx imagetools create --prefer-index=false` to assign the
  release tags to that registry digest. Cleanup removes the staging tag with
  `az acr repository untag`. An account lacking untag permission can still
  publish and receives a cleanup warning. Older images can use the
  matching local provenance record. Both the image and checkout must be clean
  to publish the `latest` alias. The wrapper deploys the published tag and its
  manifest digest so replacing an existing tag also triggers a rollout.
- **`--rebuild-cache`** passes `--no-cache --pull` to the first ACR build. With
  Sentry enabled, the packaging step reuses that freshly built compiler image.
  Locally it rebuilds the three cached targets, refreshing the two
  public Node bases.

Root `.dockerignore` keeps the uploaded build context minimal and safe by
excluding `node_modules`, `.pnpm-store`, `dist`, `.next`, `*.tsbuildinfo`,
local `.env*`, `.secrets`, `.apple/`, PEM and P8 keys, `.git`, docs, tests, `.scratch`, non-deployed
sub-app source trees (`apps/commands/**`, `apps/extension/**`, `apps/sdk/**`
while preserving their `package.json` manifests for frozen-lockfile workspace
validation), and packaging scripts/tests under `k8s/**` (while keeping the release
Dockerfile and the ACR application task reachable). The development image has its own `Dockerfile.dev.dockerignore` to retain the
  extension, SDK and CLI sources. Old source copies
under `k8s/` stay Git-ignored so existing checkouts can upgrade in place.

The local GTM asset `apps/frontend/public/g.js` is excluded from both image
contexts. When `NEXT_PUBLIC_GTM_ID` is configured for a deployment, its
entrypoint fetches the matching script before Next starts. A failed download
leaves analytics disabled for that start and allows the application to run.

## Runtime Contracts & Compilation Behavior

- **Frontend**: uses plain Next.js output (no `output: 'standalone'`), started
  with `next start -p 4200` from `/app/apps/frontend` via the hoisted binary
  `/app/node_modules/next/dist/bin/next`. Set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` for a build
  with Sentry sourcemap uploads. Classic Docker compiles the frontend once
  with sourcemaps. A separate container uploads the matching files for the
  source commit, then classic packages those compiled bundles and removes the
  private maps from the runtime image. Only the upload container receives the
  token. A Sentry service error logs a warning and the image build continues.
  Without a token, the standard build skips production browser
  sourcemaps. Development retains the Next.js default sourcemaps.
- **Backend & Orchestrator**: `tsconfig.build.json` disables unused `.d.ts`
  declaration emission while retaining `.js.map` sourcemaps for runtime stack
  traces. Workspace builds remain serial (`--workspace-concurrency=1`) to stay
  within 2 vCPU / 4 GB heap limits.
- **Three processes & healthcheck**: `nginx` listens on port `5000` (proxying
  `/api/` to `backend` on `3000`, serving `/uploads/`, and proxying `/` to
  `frontend` on `4200`) alongside `pm2-runtime ecosystem.config.cjs` running
  `backend`, `frontend`, and `orchestrator`. `HEALTHCHECK` probes
  `http://localhost:5000/api/` (backend root `GET /`; `/api/health` is not used).
- **Startup schema sync**: `ENTRYPOINT ["/app/var/docker/entrypoint.sh"]` runs
  `pnpm run prisma-db-push` via the pruned local pinned Prisma `6.5.0` CLI
  before starting nginx and PM2, failing closed if schema sync fails.

### Runtime Configuration (Zero `NEXT_PUBLIC_*` Build Args)

No `NEXT_PUBLIC_*` value is baked into any image. Server components in
`apps/frontend/src/app/*/layout.tsx` read `process.env` at request time and
deliver public values to client modules through `VariableContext`. Changing a
ConfigMap/Secret value requires only a pod restart, not an image rebuild, and
the same image runs across environments. `build-local.sh` and `build-postiz.sh`
use toolchain pins from the snapshot and optional Sentry upload settings.

### Local Provenance (`k8s/BUILD_PROVENANCE.json`)

Every `build-local.sh` run writes gitignored `k8s/BUILD_PROVENANCE.json`
(schema v2) recording `imageTag`, local `imageId`, `published: false`,
`registryDigest: null`, target OS/architecture, source commit/ref/worktree state
and digest, resolved `cacheLayers` (`baseTag`, `depsHash`, image IDs, and
`hit`/`built`/`rebuilt` status), SHA-256 digests of repository-root build
inputs and pinned toolchain versions (`node`, `pnpm`, `prisma`). The recorded
Node base references have null upstream digests and IDs. The observed image
IDs belong to the Postiz cache layers. GTM is acquired at startup, so the
candidate records an empty `generatedAssets` list.

## Verification

Offline contract and CLI orchestration suites (fast; require no Docker, ACR, or
Kubernetes access):

```bash
./k8s/tests/cache-layers.test.sh       # cache keys, required inputs and worktree validation
./k8s/tests/build-pipeline.test.sh     # stubbed local build, publish and deployment flows
./k8s/tests/runtime-contract.test.sh   # toolchain pins, no NEXT_PUBLIC_* build args, plain Next, PM2, healthcheck
```

To verify the rendered ACR task for all combinations of Sentry and `latest`,
run `ruby k8s/tests/acr-task.test.rb` with Ruby and kubectl installed. It uses
client-side template rendering and an empty kubeconfig.

With a local Docker daemon, run `./k8s/tests/docker-context.test.sh` to check
which files Docker includes for release and development builds. It exports
two scratch images from synthetic files to a temporary directory.

Local-only four-layer daemon verification and dry-run planning (zero push, zero
cluster changes):

```bash
./k8s/build-local.sh                       # cold build of all 4 local layers + BUILD_PROVENANCE.json
./k8s/build-local.sh                       # repeat build confirming local cache hits on layers 1-3
./k8s/publish-and-deploy.sh --dry-run      # inspect the single-task ACR publish plan without executing commands
```

## Not a Verification Shortcut

- `k8s/build-postiz.sh` never deploys. Rollout requires an explicit
  `./k8s/deploy-postiz.sh --image <ref>` or
  `./k8s/publish-and-deploy.sh --deploy`.
- Static checks and local container builds do not replace full end-to-end
  runtime verification (three-process startup, `/api/` readiness, database
  schema sync, media persistence across restarts, and Temporal workflow
  compatibility).
