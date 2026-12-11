# 10: Reconcile credit usage for the selected organization

**What to build:** Let a super administrator inspect the selected merchant’s paginated credit usage while impersonating that organization.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Seed distinguishable credit usage in two local subscribed organizations, including enough rows to cross a page boundary and a saved media association. These fixtures can be created without running generation.
- [x] Open the usage view for each organization and follow its pagination. The visible records, source and linked media where present belong to the selected organization on every page.
- [x] Exercise the same cases through the billing API and verify HTTP 404 for a selected organization with no subscription.
- [x] Switch the selected organization and verify that the page and subsequent requests use the new organization’s usage.

## Local acceptance

The test initialized a disposable PostgreSQL 17 database with the candidate schema. It seeded memberships for an administrator, two subscribed merchants and an unsubscribed merchant. For each subscribed merchant, a design-editor credit at the exact start of the current billing period references that merchant's saved media. An older credit has NULL source and media ID. The test removed its rows after the run.

| Entry point | Observed result |
| --- | --- |
| `GET /billing/credits-usage?page=0` | Alpha returned 11 credits and Beta returned 21. Each response had one row, the design-editor source, the selected organization's media path and `hasMore: true`. |
| `GET /billing/credits-usage?page=1` | Alpha returned 12 credits and Beta returned 22. Each response ended at the current period's start and returned NULL source and media with `hasMore: false`. |
| Unsubscribed merchant | HTTP 404 with “No subscription found.” |
| Chromium impersonation toolbar | The administrator selected Alpha, opened AI Credits, paged back, stopped impersonating and selected Beta. Both of Beta's requests carried Beta's membership. Each table showed the expected amount, source and media link. Historical rows displayed dashes. |
| Shared SWR cache | Changing organization while viewing Alpha's previous period removed Alpha's row immediately. Beta opened on its current period, showed its own balance and could page back. |

The browser used the production impersonation toolbar, credit modal, request wrapper, authentication middleware, Nest routes and Prisma services. A small page supplied dashboard context and the optional AI chat backend was disabled. The first browser run failed to display the source on a saved image. The shared-cache regression initially showed Alpha's historical row after a switch. [Browser failure](../evidence/10/source-red.log) · [Cache failure](../evidence/10/cache-red.log) · [Three passing checks on the merged revision](../evidence/10/46dcbb531-usage.log)

For a repeat run, set `CREDIT_USAGE_TEST_DATABASE_URL` to a disposable PostgreSQL database initialized from this checkout's schema. Use installed Google Chrome on macOS, a Playwright Chromium installation, or set `CHROME_PATH`. Run from the repository root.

```sh
pnpm exec vitest run --maxWorkers=1 --reporter=verbose \
  tests/credit-usage-context.test.tsx tests/organization-credit-usage.test.ts
```

The frontend typecheck passed. Scoped ESLint reported 0 errors and 21 warnings on the impersonation component. [Lint output](../evidence/10/scoped-lint.log)

| Revision | v2.26.2 checks | Browser | Previous release |
| --- | --- | --- | --- |
| [Product `0cd2035f6`](../evidence/security/0cd2035f60a429235b73e1878e60ff1b42d897a6/summary.txt) | 12/16, pending channel authorization rows 1, 2, 3 and 8 | 6/6 | 15/15 |
| [Merged `46dcbb531`](../evidence/security/46dcbb53180a0581a8693e3b49052b904392e010/summary.txt) | 16/16 | 6/6 | 15/15 |

[Parent specification](../spec.md)
