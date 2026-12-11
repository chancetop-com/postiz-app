# 05: Connect selected pages to the link issuer’s organization

**What to build:** Let a recipient connect the permitted number of pages for the issuing merchant, whether the recipient is signed out or signed in to a different organization.

**Blocked by:** [04 Connect multiple dashboard pages within quota](04-dashboard-page-selection.md)

**Status:** resolved

- [x] Store multi-select permission on the issued Connect Link. Exercise link creation through the public API and MCP. Existing links and newly issued single-select links enforce their original limit.
- [x] With two local organizations, verify that an anonymous recipient and a recipient signed in to the other organization both create channels and consume quota only in the issuer’s organization.
- [x] Save multi-select batches through the dashboard’s organization-locked writer. Verify quota under concurrent attempts, page-level results, and refresh credentials for pages selected together.
- [x] Claim a selection once for the entire batch. After partial success, keep saved pages, report failed indices and reasons, and consume the selection. If every page fails, restore it and demonstrate a successful retry.
- [x] Limit public page saves to 30 per hour per egress IP. With merchants sharing a simulated egress IP, verify that the 31st request receives HTTP 429 and a request within the limit follows the normal save path.

[Parent specification](../spec.md)

## Local verification

Product commit `b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8` includes integration tip `b0c497da285590241a79867811843a16208fda82`. The Connect Link, authorization, picker and dashboard suites passed 85/85 cases on this SHA. The backend TypeScript build check exited 0. [Focused results](../evidence/05/b1b37e82a-connect-links.log)

- Public API and MCP issuance both opened a multi-page picker showing three available issuer slots. A historical link without a flag, an explicit single-page link and a default link each rejected a batch, then accepted a single page.
- The HTTP fixture used local PostgreSQL 17, Redis 7, the production public and session authentication middleware, a signed test user with membership in a second organization, and synthetic LinkedIn authorization and page responses. Anonymous and signed-in recipients each connected two distinct pages in the issuer’s organization. The recipient’s organization stayed empty. Refreshing one sibling rotated credentials on both. The rendered picker used the public save route in both sessions and displayed page names and failure reasons before returning to the link destination.
- Two independent authorizations through one link competed for three slots and saved three pages total. Concurrent confirmations of the same chooser admitted one batch. A partial batch preserved its success, reported the failures at indices 0 and 2, and consumed the selection. A completely rejected two-page batch succeeded when retried after the issuer’s limit increased. Empty and 101-page selections returned 400, and a changed provider identifier returned an indexed failure.
- Two issuing merchants alternated saves through the same simulated egress address using the real Redis-backed throttler. The first 30 saves returned 201. The 31st returned 429 with an hourly retry delay. Saving the same pending selection from a separate egress address returned 201. [Individual observations](../evidence/05/b1b37e82a-connect-links.log)

From the worktree root, the following commands used the disposable ticket 05 services bound to loopback.

```sh
export TICKET05_DATABASE_URL='postgresql://postiz:synthetic-local@127.0.0.1:55405/postiz_v2262_links'
export TICKET03_DATABASE_URL="$TICKET05_DATABASE_URL"
export TICKET11_DATABASE_URL="$TICKET05_DATABASE_URL"
export REDIS_URL='redis://127.0.0.1:56305'
pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/connect-link-page-batch.test.ts tests/channel-public-connect-link.test.ts tests/channel-connect-callback.test.tsx tests/channel-multistep-selection.test.tsx tests/dashboard-page-quota.test.ts tests/channel-authorization-storage.test.ts
pnpm exec tsc -p apps/backend/tsconfig.build.json --noEmit --incremental false
revision=b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8
bash tests/security/run-release.sh "$revision" ".scratch/postiz-v2.26.2-implementation/evidence/security/$revision" /private/tmp/postiz-wf01/node_modules
```

The release runner passed 16/16 release HTTP and unit checks, 6/6 Chromium checks and 15/15 historical cases. The two pre-fix observations record the missing multi-page picker and the rejected two-page save. [Release summary](../evidence/security/b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8/summary.txt) · [Picker regression](../evidence/05/picker-red.log) · [Save regression](../evidence/05/batch-red.log)
