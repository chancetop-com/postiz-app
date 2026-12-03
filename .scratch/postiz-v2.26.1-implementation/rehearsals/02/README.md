# Ticket 02 — Pre-Upgrade Database & In-Flight Task Fixtures (`8ee3daf4`)

Reproducible, synthetic, anonymized pre-upgrade fixtures for Postiz v2.26.1 merge verification.

## Baseline

- **Pre-upgrade `main` SHA:** `8ee3daf4ae7fb671e371169478bb6ecde8410889`
- **`schema.prisma` SHA-256:** `0c91a71beecdc78e38ed39c113ef8caa4824853fce77dcac5a1f9ea7fbd78e07` (`git diff 8ee3daf4..b3b6961b -- libraries/nestjs-libraries/src/database/prisma/schema.prisma` is empty)

## Files

| File | Purpose |
| --- | --- |
| `old-schema.prisma` | Exact pre-upgrade Prisma schema from `8ee3daf4` |
| `seed-old.sql` | Multi-org synthetic seed (legacy FB/IG/IG-Standalone/YouTube pending/Mastodon/SAU channels, Azure media + narrated slide video, drafts, recurring `QUEUE`, IG Story `is_ai_generated`, SAU occurrences, notifications) |
| `inventory.sql` | PostgreSQL version, table row counts, PK/column digests (tokens hashed only), and calendar/media/notification query outputs |
| `indexes.sql` | Pre-upgrade index inventory including the 10 indexes removed by v2.26.1 |
| `inflight-tasks.json` | In-flight Temporal workflow fixtures (sleeping/delayed, pre-downloaded SAU, handed-off SAU, awaiting-platform, needs-review SAU) with `workflowId`, `occurrence`, `platformSubmissionCount`, and acquired `mediaIds`/`publishId` |
| `restore-and-verify.sh` | Isolated Docker PostgreSQL (`postiz-t02-pg` on port `55432`) trial `pg_dump` + restore + inventory + task-state verification |
| `evidence/` | Captured outputs from the trial restore run |

## How to Run

```bash
bash .scratch/postiz-v2.26.1-implementation/rehearsals/02/restore-and-verify.sh
```

The live handoff case in `tests/browser-publishing-http.test.ts` accepts
`BROWSER_TRACER_LEGACY_OCCURRENCE=post_aaaaaaaa-1111-4111-8111-000000000008`
for the `reconciles offline-orchestrator` test. Use an isolated database
restored from this fixture, with the TikTok occurrence's timestamps shifted
into the current claim window on the old schema before taking the dump.
The test uses the seeded post, media, channel and profile. It starts the
baseline workflow, stops its worker after the desktop command starts, then
checks the gateway receipt and resumes the same Temporal run on the candidate.
