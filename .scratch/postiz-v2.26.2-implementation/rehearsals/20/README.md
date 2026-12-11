# Rehearse a populated PostgreSQL upgrade

Use an isolated worktree with the delivery product tree, this fixture, a private pnpm installation of the delivery lockfile and an empty evidence directory. Set `DELIVERY_SHA` to the full two-parent merge SHA. Run the commands below from the repository root. The runner checks the product files against that commit. It takes the baseline Prisma schema directly from its first parent. The release test used macOS with Docker Desktop, PostgreSQL 17, Redis 7 and the local Temporal CLI.

```sh
export DELIVERY_SHA=$(git rev-parse delivery/postiz-v2.26.2)
runner=.scratch/postiz-v2.26.2-implementation/rehearsals/20/rehearse.sh
out="/tmp/postiz-upgrade-$DELIVERY_SHA"
docker --context desktop-linux run --pull=never --rm -d --name postiz-v2262-20-pg \
  -p 127.0.0.1:55420:5432 -e POSTGRES_USER=postiz -e POSTGRES_PASSWORD=synthetic-local \
  -e POSTGRES_DB=upgrade20 postgres:17-alpine
until docker --context desktop-linux exec postiz-v2262-20-pg pg_isready -U postiz -d upgrade20; do sleep 1; done
bash "$runner" prepare "$out"
bash "$runner" upgrade "$out"
bash "$runner" verify "$out"
bash "$runner" failure "$out"
```

`prepare` applies the first-parent schema to the dedicated empty database. It loads the existing synthetic merchant fixture, then adds three credit charges, an accepted invitation, a first-payment receipt and historical Meta automation. The dump includes both schemas and actual data. The six fork-only models all have records. The legacy calendar includes delayed and recurring posts, an AI-marked story, a Mastodon post pending platform confirmation and browser occurrences at preparation, handoff, uncertain receipt, review and publication. The captured PostgreSQL records represent persisted application state. Temporal replay evidence lives in the separate workflow acceptance suite. [Base seed](../../../postiz-v2.26.1-implementation/rehearsals/02/seed-old.sql) · [Additional seed](seed.sql)

`upgrade` executes the root `pnpm run prisma-db-push` with stdin closed, captures its exit code, checks values on every historical User, Credits and Post row and executes the delivery's offline defaults suite. `verify` checks all original-column values, catalog definitions and merchant views, then repeats the same command. The row output uses projections generated before the first push. The wider User and Post records change the supplemental inventory's whole-row hashes. The fixed projections compare every original field. `failure` restores the unmodified pre-upgrade dump into a second database, gives a separate login read-only access and runs the delivery entrypoint. It asserts the cause, process handoff and absence of an HTTP listener.

For the startup probe, compile the same commit with `corepack pnpm --filter postiz-backend run build`, or copy the complete backend dist directory from a verified build of that commit. Keep the task's own generated Prisma Client. Start the two local dependencies and leave Temporal running in its own terminal.

```sh
docker --context desktop-linux run --pull=never --rm -d --name postiz-v2262-20-redis \
  -p 127.0.0.1:56320:6379 redis:7-alpine
"$TMPDIR/temporal-sdk-typescript-1.15.0" server start-dev --ip 127.0.0.1 --port 57220 --headless
```

```sh
bash "$runner" startup "$out"
python3 .scratch/postiz-v2.26.2-implementation/rehearsals/20/summarize.py "$out"
docker --context desktop-linux stop postiz-v2262-20-redis postiz-v2262-20-pg
```

Stop the dedicated Temporal process with Ctrl-C. The runner reaps the application after three HTTP responses. Its startup path is the delivery shell entrypoint executing the real compiled backend with optional services disabled. The HTTP probe reads the two seeded organizations with their respective synthetic API keys. The local port bind and outbound socket guard confine this host run to loopback. The capture includes the startup command, SQL and catalog snapshots, exit codes, raw logs and the restorable PostgreSQL dump. For repeat verification, `summarize.py` also accepts any retained evidence directory.
