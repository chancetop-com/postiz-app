# 10: Land composer presentation, calendar boundaries, and agent-chat escaping

**What to build:** The frontend presentation layer for the already-decided sending semantics: the per-channel link-stripping record driving short-link problems and warnings (X articles exempt) alongside fork draft/channel-value structures, the reconnection filter effective in both picker forms, agent-chat escaping of user text before system media substitution, and link-preserving text conversion — while calendar thread search, rescheduling entry points, and browser-publishing preview behave exactly as before.

**Blocked by:** 06 (OAuth/permissions; comment presentation), 08 (channel lifecycle/provider semantics).

**Status:** resolved

- [x] X articles show no link warning and trigger no short-link problem; ordinary posts behave as before; channels without a record fall back to their channel default
- [x] New-post picker hides reconnection-needed channels in icon and list forms; editing an existing post still shows them
- [x] Agent chat renders hostile markup input as plain text while system-appended media lines still produce media elements
- [x] Bold/underlined links remain links after text conversion, coexisting with the fork's entity handling
- [x] Calendar thread search, queued-post rescheduling, and browser-publish preview regressions pass unchanged; stopped-post reasons display through existing server fields with no new frontend behavior

## Comments

- Audited Rows `8`, `40`, `41`, `42`, `43`, `44`, `48` plus `onlyU` `x.provider.tsx`, `information.component.tsx`, and `strip.links.ts` hunk-by-hunk across `v2.26.2` (`4a398a461`), `f937f05e7`, `v2.26.4` (`2174aebd2`), and `integration/postiz-v2.26.4`, and verified calendar/search/reschedule/browser-preview files match `f937f05e7`.
- Removed Ticket 01's `TEMPORARY (Ticket 01)` markers in `apps/frontend/src/components/new-launch/store.ts` while retaining fork attachment/comment/channel-date structures alongside per-channel `stripLinks` state/setter.
- Authored vertical-slice tests in `tests/composer-strip-links-and-picker.test.tsx` (8 tests) and `tests/agent-chat-and-text-conversion.test.tsx` (4 tests).
- Verified all checks and saved raw logs under `.scratch/postiz-v2.26.4-implementation/evidence/10/`:
  - Offline Ticket 10 + preservation regressions (`tests/composer-strip-links-and-picker.test.tsx`, `tests/agent-chat-and-text-conversion.test.tsx`, `tests/published-post-reschedule.test.ts`, `tests/platform-icon-web.test.tsx`, `tests/public-preview-route.test.tsx`, `tests/browser-publishing-editor.test.tsx`, `tests/browser-batch-editor.test.tsx`, `tests/publish-options-preview.test.tsx`, `tests/channel-lifecycle-and-providers-ui.test.tsx`, `tests/channel-lifecycle-and-providers.test.ts`, `tests/security/policies.test.ts`, `tests/session-copilot-headers.test.tsx`): **12/12 files, 92/92 tests passed** (`evidence/10/offline-tests.log`).
  - Isolated PostgreSQL 17 + system Chromium preservation tests (`tests/calendar-thread-search.test.ts`, `tests/selected-channel-posts.test.ts`): **2/2 files, 13/13 tests passed** (`evidence/10/db-tests.log`).
  - ESLint on all owned/touched files + new test files: **0 errors** (`evidence/10/eslint-owned.log`).
  - `pnpm run typecheck` (`typecheck:frontend`, `typecheck:backend`, `typecheck:orchestrator`): **0 errors** (`evidence/10/typecheck.log`).
