# 12: Search calendar threads and return to results after editing

**What to build:** Let calendar editors find a post by its text and work through matching threads without losing their place after editing.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Search two organizations with overlapping post text. Each tab sees only its current organization’s posts. A reply-only match returns the thread root and opens the full thread. A term occurring solely in publishing settings produces no match.
- [x] Search cards display the same Publishing, Needs review and Prepared badges as the calendar for the corresponding post states.
- [x] Open a result, save an edit and verify that both the results and calendar refresh. Closing the editor returns to the same search with its criteria intact.
- [x] Exercise a search that returns an empty page with a continuation cursor. The user can reach a matching post on a later page.
- [x] Preserve the combined English and Chinese translation keys. Check that the search controls, empty state and pagination use the Chinese search copy when Chinese is selected.

[Parent specification](../spec.md)

## Local acceptance

Product `b0f4f7c56ceefc88e436e8d0ebc134188853a3d3` restores the missing service and repository methods behind the existing calendar search route. Calendar list and search resolve the active browser workflow's status in one batch per page. The baseline returned HTTP 500 for a valid search. Restoring upstream search alone returned cards without status fields. [Baseline HTTP failure](../evidence/12/search-missing.log) · [Status regression](../evidence/12/badge-missing.log)

The three acceptance cases passed on the product SHA against PostgreSQL 17, loopback Nest HTTP and headless Chrome. The browser ran the production calendar filters, calendar data provider, search modal, editor, modal manager and translations. Synthetic session membership, Copilot discovery and peripheral dashboard responses supplied the surrounding application context. Post queries, validation and edit saves went through the production controller, service and PostgreSQL repository. [Test](../../../tests/calendar-thread-search.test.ts) · [Browser fixture](../../../tests/calendar-search-browser.fixture.tsx) · [Product run](../evidence/12/calendar-search.log)

| Scenario | Observed result |
| --- | --- |
| Organization and thread | The same signed-in user searched “shared keyword” in two tabs with distinct session-storage organization selections. The first tab returned its thread root and the second returned its own post. Opening the first result loaded the root and reply. A location value stored only in settings returned zero results. |
| Publishing badges | The real calendar and search responses agreed on all three workflow IDs and statuses. Chrome displayed “Publishing”, “Needs review” for a historical `unknown` occurrence, and “Prepared without publishing”. |
| Editing | Updating the root in the editor saved through `POST /posts`. Both the search result and calendar showed “Edited thread root”. The search term and start date survived saving, reopening the result, and confirming a manual close. |
| Empty page | After 1,000 newer rows with a keyword only in markup, the first search response returned zero posts, `hasMore: true` and cursor 1000. Clicking “加载更多” reached the older text match. A separate query exhausted the continuation page and displayed “没有更多帖子了”. |
| Chinese | Chrome rendered the Chinese search control, keyword hint and placeholder, date controls, first-page and continuation empty states, and pagination. Each locale contained all 1,307 keys in the union of the fork and upstream catalogs. [Key counts](../evidence/12/locale-keys.txt) |

Run from the repository root with a freshly initialized local acceptance database and generated Prisma client.

```sh
export CALENDAR_SEARCH_TEST_DATABASE_URL='postgresql://calendar:synthetic-local@127.0.0.1:55412/calendar_search'
export CALENDAR_SEARCH_TEST_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
DATABASE_URL="$CALENDAR_SEARCH_TEST_DATABASE_URL" pnpm exec prisma db push --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma --skip-generate
pnpm exec vitest run tests/calendar-thread-search.test.ts --reporter=verbose
```

The database environment variable enables the three cases and the Chromium executable enables the browser case. Both were set in the recorded run. The fixture randomized organization IDs and removed its own rows on completion. Backend type checking removed the staged calendar diagnostic. It still reported 16 errors in the independent authorization, media and tracking work on the product SHA. [Type-check log](../evidence/12/typecheck-backend.log)

The security runner on the product SHA passed 12/16 non-browser release cases, 6/6 browser cases and 15/15 previous regression cases. Rows 1, 2, 3 and 8 still failed in the authorization flow. [Release results](../evidence/security/b0f4f7c56ceefc88e436e8d0ebc134188853a3d3/summary.txt) · [Release cases](../evidence/security/b0f4f7c56ceefc88e436e8d0ebc134188853a3d3/v2262.log)

The same three calendar checks also passed after integrating tracking at `855ce3dd959afe344965d0c8477c305b3d6ba1f0` and media at `d4bb4f0c9c30a421a49582018887229c82246557`. [Tracking merge run](../evidence/12/merged-calendar-search.log) · [Media merge run](../evidence/12/merged-media-calendar-search.log)

The media merge retained the four authorization failures and passed all 15 previous regressions. All six Chrome assertions passed on the first attempt, then the 10-second teardown hook timed out. Running `pnpm exec vitest run --maxWorkers=1 --reporter=verbose --hookTimeout=45000 tests/security/browser.test.ts` on the same SHA exited 0 with six passes. [First run](../evidence/security/d4bb4f0c9c30a421a49582018887229c82246557/browser.log) · [Browser retry](../evidence/security/d4bb4f0c9c30a421a49582018887229c82246557/browser-retry.log)
