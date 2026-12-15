# 02: Overlay the two upstream user columns with a decided upgrade contract

**What to build:** The upstream `User` additions — a nullable session-revocation timestamp with no default and no index, and a non-null boolean defaulting true with no index — overlaid onto the fork schema with every custom field, model, default, unique, and index retained, using the existing startup database-push mechanism. Existing rows receive NULL and true respectively; backfilling the revocation column is explicitly not done, so the upgrade invalidates no existing session.

**Blocked by:** 01 (Stage the dual-parent merge candidate).

**Status:** resolved

- [x] Empty-database creation and populated-database upgrade produce identical definitions for both columns (name, type, nullability, default) via catalog comparison
- [x] Existing rows hold NULL revocation values and true preference values; no backfill statement exists or runs
- [x] No new index or unique constraint appears; all fork schema elements survive the overlay
- [x] Schema-upgrade and startup-sync guard regressions pass on the candidate
- [x] Disposition rows for the schema path are updated from temporary to this decided overlay

## Comments

- Verified hunk-by-hunk (`git diff f937f05e7..HEAD`, `git diff 4a398a461..2174aebd2`, and `prisma migrate diff --from-schema-datamodel`) that `libraries/nestjs-libraries/src/database/prisma/schema.prisma` is a pure overlay: all `f937f05e7` fork models, fields, defaults, uniques, and indexes are retained, plus only upstream `User.sendInfoEmails` (`Boolean @default(true)`) and `User.sessionsValidAfter` (`DateTime?`), with zero backfill statements anywhere in `apps/`, `libraries/`, `var/`, or `package.json` ([evidence/02/schema-hunk-audit.txt](../evidence/02/schema-hunk-audit.txt), [evidence/02/prisma-migrate-diff-from-f937f05e7.sql](../evidence/02/prisma-migrate-diff-from-f937f05e7.sql)).
- Rehearsed both Path A (empty DB `path_a`) and Path B (baseline `f937f05e7` schema initialized and seeded with 6 representative `User` cohorts across `GENERIC` SSO, `LOCAL` activated/unactivated/deleted, and `GOOGLE` OAuth plus full `rehearsals/02/seed-old.sql` and `rehearsals/20/seed.sql` multi-table rows) in an isolated ephemeral `--pull=never --rm` `postgres:17-alpine` container (`127.0.0.1:55422:5432`, removed immediately after; `postiz-postgres` untouched):
  - Both paths ran `pnpm run prisma-db-push` twice (`already in sync` on the second run).
  - Pre-upgrade `path_b` legacy projections (`path-b-before-rows.tsv`) matched post-upgrade (`path-b-after-rows.tsv`) byte-for-byte; all 6 existing `User` rows received `sessionsValidAfter = NULL` and `sendInfoEmails = true` ([evidence/02/path-b-user-rows-post-upgrade.txt](../evidence/02/path-b-user-rows-post-upgrade.txt)).
  - Catalog comparison across Path A and Path B (`information_schema.columns` excluding PostgreSQL `ALTER TABLE ADD COLUMN` `ordinal_position`, `pg_tables`, `pg_indexes`, `pg_index`, `pg_constraint`, and named `information_schema.table_constraints`) returned **0 diff** across all 97 tables; `path_b` before vs after added strictly `User.sendInfoEmails` (`boolean`, `udt_name=bool`, `is_nullable=NO`, `column_default=true`) and `User.sessionsValidAfter` (`timestamp without time zone`, `udt_name=timestamp`, `is_nullable=YES`, `column_default=NULL`, `datetime_precision=3`) with 0 removed/changed columns and 0 added indexes/constraints (Note: raw `information_schema.table_constraints` differs only in PostgreSQL's OID-based synthetic `*_not_null` `CHECK` constraint names `<schema_oid>_<table_oid>_<attnum>_not_null`).
- Extended `tests/schema-upgrade-contract.test.ts` via vertical-slice TDD (`vitest-tdd-red.log` -> `vitest-green.log`) to assert both new `User` columns' exact DDL, all retained fork models/columns, and exact `User` index/unique set with zero indexes/uniques on `sendInfoEmails` or `sessionsValidAfter`; ran `tests/schema-upgrade-contract.test.ts` and `tests/startup-sync.test.ts` (2 files, 24/24 passed).
- Updated Row 52 (`schema.prisma`) in [disposition-ledger.md](../disposition-ledger.md) to `graft / pure overlay` (`Status: resolved`, noting Ticket 05/11 runtime semantics remain tracked in their tickets).
