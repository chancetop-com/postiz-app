# 16: Start self-hosted Postiz with optional services disabled

**What to build:** Let a self-hosted instance start and serve core merchant workflows with optional services disabled, and prepare configured tracking assets before the frontend starts.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] From an explicitly local configuration, verify ordinary uploads, scheduling and organization-scoped analytics. Simulate MCP startup failure and verify the application continues serving requests.
- [x] Use local pixel download substitutes to exercise configured, disabled and failed downloads. Read configuration from the running container, clear stale script assets, and make successfully downloaded scripts available when the frontend starts. A failed download still permits startup.
- [x] Verify upstream two-argument Sentry initialization on the server and the existing client version fallback using local configuration.
- [x] Add offline guard coverage for the billing Stripe theme, nonfatal MCP startup and the recurring maintenance queues, including their activity-only configuration.
- [x] Expose the existing container checks through `pnpm test:runtime-contract` as a separate root command. Verify the Azure packages and runtime Prisma CLI and engines needed by startup.

[Parent specification](../spec.md)


## Local acceptance

Product commit `bd0a1a0bd60b346a8a1e12a14ce086f1cfbd8a00` was tested with PostgreSQL 17 at 127.0.0.1:55416, Redis 7 at 127.0.0.1:56316 and an in-memory Temporal development server at 127.0.0.1:57216. Node used 22.22.3 on the host and 22.23.4 in the Linux runtime fixture. pnpm was 10.6.1.

| Entry point | Observed result |
| --- | --- |
| `var/docker/entrypoint.sh` with the compiled Nest backend | The real Prisma sync succeeded. A local preload made the MCP transport reject. The backend logged the rejection and served `GET /` with 200 on port 52916. [Startup log](../evidence/16/backend-startup.log) · [Fault injection](../evidence/16/mcp-failure.cjs) |
| Merchant HTTP API with local storage and optional providers unset | An ordinary PNG returned 201 and a ready media row owned by the authenticated organization. Scheduling returned 201. The new row was QUEUE and its corresponding Temporal execution was running. Two organizations saw their own distinct cached metrics, 26 and 57. A cross-organization request returned 500 with no metrics. The cache fixtures avoided live platform calls. [HTTP probe](../evidence/16/merchant-http.cjs) · [Responses](../evidence/16/merchant-http.log) · [Temporal](../evidence/16/temporal.log) |
| Container entrypoint followed by `next start` | With Docker networking disabled, local fetch substitutes supplied the three marker-bearing scripts. Next served all three with 200. Each returned 404 after disablement and after failed downloads, despite pre-seeded stale files. The fixture used the locally cached v2.26.1 compiled frontend with this commit's downloader and entrypoint mounted read-only, and a successful schema-sync stub. The separate backend run above used the real sync. [Linux runtime log](../evidence/16/linux-runtime.log) |
| Six focused Vitest suites | All 23 tests passed, including server and edge Sentry initialization, configured and fallback client versions, light and dark Stripe checkout, HTTP after MCP failure, cron gating, workflow queues and activity-only workers. [Guard log](../evidence/16/guards.log) |
| `pnpm test:runtime-contract` and `bash k8s/tests/cache-layers.test.sh` | 43/43 runtime and 61/61 cache contracts passed. The release image checks the Azure Blob SDK in its pruned runtime stage. The host installation and cached Linux production runtime loaded the Azure SDK and Prisma 6.5.0 with local query and schema engines. [Runtime](../evidence/16/runtime-contract.log) · [Cache](../evidence/16/cache.log) · [Host dependencies](../evidence/16/deps-host.log) · [Linux dependencies](../evidence/16/linux-runtime.log) |

On this intermediate product commit the backend compiler emitted executable output and reported 11 errors in authorization, registration tracking, search and media work covered by other tickets. The local security runner passed 12/16 current server cases, 6/6 browser cases and 15/15 legacy cases. The four failing cases cover security rows 1, 2, 3 and 8. Ticket 19 owns the full build and security results on the delivery commit. [Compiler log](../evidence/16/build-product.log) · [Security summary](../evidence/security/bd0a1a0bd60b346a8a1e12a14ce086f1cfbd8a00/summary.txt)


To repeat the merchant probe on the delivery SHA, start disposable loopback PostgreSQL, Redis and Temporal instances on the ports above. Use database `startup16` with user `postiz` and synthetic password `local-only`. The probe uses the Temporal CLI binary in `$TMPDIR/temporal-sdk-typescript-1.15.0`. From the repository root run `pnpm --filter postiz-backend build`, then `bash .scratch/postiz-v2.26.2-implementation/evidence/16/run-merchant-smoke.sh /tmp/postiz-final-startup` with a fresh output directory. The script starts the emitted backend, induces MCP transport failure, exercises the local endpoints and stops the backend. [Rehearsal](../evidence/16/run-merchant-smoke.sh)

Start the disposable services on a machine with the cached `postgres:17-alpine`, `redis:7-alpine` and Temporal SDK CLI:

```sh
docker --context desktop-linux run --pull=never --rm -d --name postiz-v2262-16-pg \
  -p 127.0.0.1:55416:5432 -e POSTGRES_USER=postiz -e POSTGRES_PASSWORD=local-only \
  -e POSTGRES_DB=startup16 postgres:17-alpine
docker --context desktop-linux run --pull=never --rm -d --name postiz-v2262-16-redis \
  -p 127.0.0.1:56316:6379 redis:7-alpine
"$TMPDIR/temporal-sdk-typescript-1.15.0" server start-dev \
  --ip 127.0.0.1 --port 57216 --headless
```

Keep Temporal in the foreground in its own terminal. Check readiness with `docker --context desktop-linux exec postiz-v2262-16-pg pg_isready -U postiz -d startup16`, `docker --context desktop-linux exec postiz-v2262-16-redis redis-cli ping` and `"$TMPDIR/temporal-sdk-typescript-1.15.0" operator namespace describe --address 127.0.0.1:57216 --namespace default`. After the probe completes, stop the Temporal CLI with Ctrl-C and run `docker --context desktop-linux stop postiz-v2262-16-pg postiz-v2262-16-redis`.

The subsequent integration merge `5fc8eefac03ed5590501febfcd171fcfa7fc8d73` passed all 16 release server cases, all six Chromium cases and all 15 previous cases. Its compiled backend passed the same merchant rehearsal with an injected MCP failure and a running Temporal execution. The only compiler diagnostic on that intermediate merge was the pending channel quota method `PermissionsService.channelsLeft`. The two Docker services and the in-memory Temporal process were reclaimed after verification. [Security rerun](../evidence/security/5fc8eefac03ed5590501febfcd171fcfa7fc8d73/summary.txt) · [HTTP rerun](../evidence/16/merged-http.log) · [Temporal](../evidence/16/merged-temporal.log) · [Compiler](../evidence/16/merged-build.log)
