# Gate 2 — Six Inbox Settings Test Mapping (`DELIVERY_SHA=568a64294f7650c9792c323a90844a7734936260`)

All results below were executed fresh against **`568a64294f7650c9792c323a90844a7734936260`** in a clean disposable full-history checkout (containing `1af0ed203eabc324d7a0f9222ea72bc2539a9e9b`, zero `.env*` files, Node `v22.24.0`, `pnpm` `10.6.1`, live local PostgreSQL 17, Redis 7, Temporal `1.28.1`, and Chromium):

- `bash k8s/tests/social-comment-release.sh comments` → exit `0` (`worker`: `1/1` file / `1/1` test; `comments`: `24/24` files / `529/529` tests; `runtime-contract`: `42/42`; `0` failures, `0` skips) — [comments.log](comments.log)
- `bash k8s/tests/social-comment-release.sh regressions` → exit `0` (`messages`: `31/31` files / `480/480` tests; `continuity`: `25/25` files / `245/245` tests; `runtime-contract`: `42/42`; `0` failures, `0` skips) — [regressions.log](regressions.log)
- `node .scratch/local-ui-mock/smoke.cjs` → exit `0` (`Network calls: 0`) — [local-ui-mock-smoke.log](local-ui-mock-smoke.log)
- **Totals:** `81/81` Vitest files, `1,255/1,255` tests passed (`0` failures, `0` skips).

*(No historical counts from `f32e36d32` are reused.)*

## Per-Setting Automated Coverage Map (`docs/social-comment-acceptance.md`)

| Inbox Setting | Named Automated Test Suites Passed on `568a64294f7650c9792c323a90844a7734936260` |
| --- | --- |
| `META_COMMENTS_ENABLED` | `tests/social-comment-release.test.ts` (`1/1`), `tests/social-comment-facebook.test.ts` (`53/53`), `tests/social-comment-instagram-page.test.ts` (`16/16`), `tests/social-comment-instagram.test.ts` (`10/10`), `tests/social-comment-delivery.test.ts` (`14/14`), `tests/social-comment-import.test.ts` (`35/35`), `tests/social-comment-posts.test.ts` (`16/16`), `tests/social-comment-query.test.ts` (`22/22`), `tests/social-comment-navigation.test.ts` (`13/13`), `tests/social-comment-send.test.ts` (`27/27`), `tests/social-comment-templates.test.ts` (`4/4`), `tests/social-comment-handling.test.ts` (`25/25`), `tests/social-comment-bulk-hide.test.ts` (`14/14`), `tests/social-comment-keywords.test.ts` (`8/8`), `tests/social-comment-automation.test.ts` (`34/34`), `tests/social-comment-alerts.test.ts` (`10/10`), `tests/social-comment-workspace.test.tsx` (`46/46`), `tests/social-comment-browser.test.ts` (`2/2`), `tests/social-mentions.test.ts` (`21/21`), `tests/social-mentions-workspace.test.tsx` (`31/31`), `tests/social-mentions-browser.test.ts` (`2/2`), `tests/recurring-maintenance-workers.test.ts` (`6/6`) |
| `INSTAGRAM_COMMENT_LIKES_ENABLED` | `tests/social-comment-instagram-page.test.ts` (`16/16`), `tests/social-comment-workspace.test.tsx` (`46/46`), `tests/social-mentions.test.ts` (`21/21`), `tests/recurring-maintenance-workers.test.ts` (`6/6`) |
| `TIKTOK_COMMENTS_ENABLED` | `tests/social-comment-tiktok.test.ts` (`75/75`), `tests/social-comment-import.test.ts` (`35/35`), `tests/social-comment-automation.test.ts` (`34/34`), `tests/social-comment-high-intent.test.ts` (`19/19`), `tests/social-comment-alerts.test.ts` (`10/10`), `tests/social-comment-workspace.test.tsx` (`46/46`), `tests/social-mentions-workspace.test.tsx` (`31/31`), `tests/social-mentions-browser.test.ts` (`2/2`), `tests/recurring-maintenance-workers.test.ts` (`6/6`) |
| `TIKTOK_MENTIONS_ENABLED` | `tests/social-comment-tiktok.test.ts` (`75/75`), `tests/social-comment-navigation.test.ts` (`13/13`), `tests/social-comment-workspace.test.tsx` (`46/46`), `tests/social-mentions-workspace.test.tsx` (`31/31`), `tests/social-mentions-browser.test.ts` (`2/2`), `tests/recurring-maintenance-workers.test.ts` (`6/6`) |
| `TIKTOK_COMMENT_TO_MESSAGE_ENABLED` | `tests/social-comment-high-intent.test.ts` (`19/19`), `tests/social-comment-workspace.test.tsx` (`46/46`), `tests/recurring-maintenance-workers.test.ts` (`6/6`) |
| `COMMENT_INBOX_ALERTS_ENABLED` | `tests/social-comment-alerts.test.ts` (`10/10`), `tests/social-comment-facebook.test.ts` (`53/53`), `tests/social-comment-workspace.test.tsx` (`46/46`), `tests/social-mentions-workspace.test.tsx` (`31/31`), `tests/recurring-maintenance-workers.test.ts` (`6/6`) |

## Direct-Message & Continuity Coexistence

- All `31/31` `tests/direct-message-*.test.ts*` suites (`480/480` tests, `0` skips) passed in [regressions.log](regressions.log), including `direct-message-facebook.test.ts` (`14/14`), `direct-message-instagram.test.ts` (`12/12`), `direct-message-tiktok.test.ts` (`13/13`), `direct-message-deletion.test.ts` (`11/11`), `direct-message-read.test.ts` (`11/11`), `direct-message-viewer-browser.test.ts` (`1/1`), and `direct-message-workspace.test.tsx` (`54/54`).
- All `25/25` continuity suites (`245/245` tests, `0` skips) passed in [regressions.log](regressions.log), including `meta-automation.test.ts` (`11/11`), `startup-sync.test.ts` (`6/6`), `schema-upgrade-contract.test.ts` (`18/18`), `publish-options-public-api.test.ts` (`74/74`), `analytics-surface.test.tsx` (`4/4`), and `link-previews-security.test.ts` (`12/12`).
- Note on `ticket-12b`: `k8s/tests/social-comment-release.sh` (`278ba9180`) marks the seeded baseline `'channel'` row `refreshNeeded=true` only inside the disposable `worker` DB copy so `socialCommentSubscriptionWorkflow` tests the new `instagram-standalone` row without timing out against the unmocked `facebook` baseline fixture (all 8 baseline rows in `upgraded` and `denied` remain untouched).
