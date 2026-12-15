# Rehearse a populated PostgreSQL upgrade (Postiz v2.26.4)

Rehearsal procedure on `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` using an isolated ephemeral `postgres:17-alpine` container (`postiz-v2264-12-pg`, `127.0.0.1:55424:5432`):

1. `prepare`: creates empty `upgrade12_path_a` (Path A: candidate schema direct push), creates `upgrade12` (Path B: first-parent `$DELIVERY_SHA^1` schema + `rehearsals/02/seed-old.sql` + `rehearsals/12/seed.sql` covering all 6 User cohorts and 64 total rows), dumps `pre.dump`, snapshots `before-*`, and asserts `defaults.sql` fails with SQLSTATE `42703`.
2. `upgrade`: runs `pnpm run prisma-db-push` with stdin closed (`</dev/null`), captures `after-*`, checks `User.sessionsValidAfter IS NULL` (zero backfill!) and `User.sendInfoEmails = true` across all 6 users, and runs `tests/schema-upgrade-contract.test.ts` (18/18).
3. `verify`: confirms 0 removed/changed columns, strictly 2 added columns (`User.sendInfoEmails`, `User.sessionsValidAfter`), 0 new indexes/constraints, 0-diff parity between Path A (`upgrade12_path_a`) and Path B (`upgrade12`), runs `pnpm run prisma-db-push` a second time (`The database is already in sync with the Prisma schema.`), and confirms `repeated-*` matches `after-*` byte-for-byte.
4. `failure`: restores `pre.dump` to `upgrade12_fail`, runs `var/docker/entrypoint.sh` as read-only `upgrade_reader` on port `52924`, asserts exit `1`, `schema sync FAILED`, `must be owner`/`permission denied`, no app handoff, and 0 partial writes.
5. `startup`: runs `var/docker/entrypoint.sh` + compiled `apps/backend/dist` on `upgrade12` verifying Temporal connection, `GET /` (`200`), and `GET /public/v1/me` (`200` for seeded Acme Retail and Beta Studio).
