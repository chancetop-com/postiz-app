# 08: Adopt channel-lifecycle rules and remaining provider fixes

**What to build:** The remaining publishing-surface decisions as one verifiable bundle: channels needing reconnection hidden from new-post selection only, post creation for deleted channels rejected at the single posting gate, the three stopped-post reason texts, X article/link pipeline ordering and short-link image exclusion, Google Business failure logging with fork placement rules preserved, Telegram direct bot links with pairing unchanged, LinkedIn plain-text comments, and the new OpenAI image model with fork credit accounting untouched.

**Blocked by:** 07 (Facebook/Instagram grafts; shared posting paths).

**Status:** resolved

- [x] New-post picker excludes reconnection-needed channels in both forms while existing-post editing, queued rescheduling, and SAU-locked editing still show them; already-queued posts stall with the reconnection reason
- [x] Creating a post for a deleted channel is rejected at the single gate on every creation path, with global channel predicates unchanged
- [x] X articles preserve links and inline images while ordinary posts honor the link-strip setting; image-source URLs are never rewritten by short-linking; formatted links survive conversion
- [x] Telegram linking offers direct bot links/QR with exact-username guidance and falls back to the previous flow on failure, while `/connect` pairing semantics are unchanged
- [x] Google Business lookup failures are logged with fork address assembly and location recheck intact; LinkedIn comments render as plain text; image generation uses the new model with credit reserve/refund behavior unchanged

## Comments

Ticket 08 implemented and verified on top of `integration/postiz-v2.26.4` (`8f75c6205161d76bbb604906936cd94f338d403a`):

- **Product changes**:
  - `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts`: added `integration.deletedAt ||` exclusively inside `postingIntegration` (leaving global `postableChannel`/`officialChannel` predicates in `channel-access.ts` untouched), passed `post.settings` to `provider?.stripLinks?.(post.settings)` ahead of `convertTextToShortLinks`, and preserved Ticket 01's temporary `_orgId?: string` 5th parameter on `createPublicComment` for Ticket 06.
  - `libraries/nestjs-libraries/src/integrations/social/social.integrations.interface.ts`: expanded `SocialProvider.stripLinks?: (settings?: any) => boolean;`.
  - `apps/backend/src/api/routes/no.auth.integrations.controller.ts` & `libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts`: adopted upstream connection-failure logging in adapted form (`finishOAuth` OAuth error & `findReconnectMigration` catch before rethrow; `callbackAuthorization` connect-link expiry/mismatch log) without logging tokens or state (Ticket 06 secondary OAuth/permission hunks remain tracked under `disposition-ledger.md` Row 1).
  - `apps/backend/src/api/routes/integrations.controller.ts`: removed the temporary Ticket 01 comment on `TelegramProvider` import, retaining `GET /integrations/telegram/links`.
  - Verified already-merged `ort`/`onlyU` adoptions on `posts.repository.ts`, `instagram.provider.ts`, `picks.socials.component.tsx`, `calendar.context.tsx`, `x.provider.ts`, `strip.links.ts`, `short.link.service.ts`, `strip.html.validation.ts`, `gmb.provider.ts`, `linkedin.provider.ts`, `linkedin.page.provider.ts`, `telegram.provider.ts`, `telegram.provider.tsx`, `openai.service.ts`, `media.service.ts`, `instagram.audio.tsx`, and `tiktok.music.tsx`.
- **Ledger**: updated Rows 1, 13 (`in-progress (Ticket 08 done; pending 06)`) and resolved Rows 17, 34, 51, 54, 55, 56, 57 in `.scratch/postiz-v2.26.4-implementation/disposition-ledger.md`.
- **Tests & verification** (evidence under `.scratch/postiz-v2.26.4-implementation/evidence/08/`):
  - `pnpm run typecheck`: exited 0 (`typecheck.log`).
  - Offline Vitest (14 files, 217 tests incl. new `tests/channel-lifecycle-and-providers.test.ts` (9) and `tests/channel-lifecycle-and-providers-ui.test.tsx` (8), `tests/channel-public-connect-link.test.ts` (21), and preservation suites): 14 passed, 217 passed (`offline-tests.log`).
  - DB-backed Vitest in ephemeral `--pull=never --rm` `postgres:17-alpine` on `127.0.0.1:55488` (`tests/selected-channel-posts.test.ts` & `tests/generated-media-credits.test.ts`): 2 files passed, 18 passed | 1 skipped (`BROWSER_TRACER_TEMPORAL` unset) (`db-tests.log`).
  - `pnpm test:replay`: exited 0, 16/16 historical workflows and 5/5 receipt histories replayed (`replay.log`).
  - ESLint across 21 owned/verified product files + 2 new test files: exited 0 (0 errors, 37 pre-existing warnings on owned files; `eslint-owned.log`).
