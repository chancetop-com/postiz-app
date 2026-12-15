# 11: Adopt the channel-status email switch, locale union, and mechanical dispositions

**What to build:** The settings/copy bundle adopted with verified zero behavior change for existing users: the channel-status email preference end to end (column defaulting on, toggle, required-field contract shipped with its sole frontend caller, notification endpoints, info-class send filter), the fifteen-locale union retaining exactly one fork-valued key with the translation lock merged by addition, the agent-guidance symlink retained with upstream advisory lines folded into its target, upstream legal texts adopted, and the icon registry taken as a union.

**Blocked by:** 02 (schema overlay).

**Status:** resolved

- [x] The preference defaults on for existing and new users (behavior identical to always-send); turning it off suppresses only info-class mail, leaving digest deduplication, failure-class mail (including SAU review/revocation), and in-app notifications unchanged
- [x] The two new copy keys exist in English and Chinese with the decided literal values; other locales fall back to English with no fabricated lock checksums
- [x] Locale validation passes: all fifteen files parse without duplicate keys, the fifteen upstream-added keys are complete/non-empty/non-keyname in every locale, no fork key is lost (including the retained Facebook panel key in all fifteen locales), and the lock contains upstream additions over retained fork entries
- [x] The guidance symlink survives with the advisory lines present in its target and no trial shadow file remains; legal texts match upstream; the icon union typechecks with no name collisions

## Comments

- **Channel-status email switch (Rows 49, 53 + secondary Rows 3, 12 + `onlyU` DTO/frontend)**:
  - Verified `NotificationService` (`libraries/nestjs-libraries/src/database/prisma/notifications/notification.service.ts`), `UsersRepository.getEmailNotifications`/`updateEmailNotifications` (`libraries/nestjs-libraries/src/database/prisma/users/users.repository.ts`), `UsersController` `GET/POST /user/email-notifications` (`apps/backend/src/api/routes/users.controller.ts`), `EmailNotificationsDto` (`onlyU`), and `EmailNotificationsComponent` (`onlyU`).
  - Verified `OrganizationRepository.getAllUsersOrgs` (`libraries/nestjs-libraries/src/database/prisma/organizations/organization.repository.ts`) selects `sendInfoEmails: true` matching `v2.26.4` (retaining fork `activeOnly` filter and removing the Ticket 01 temporary comment; all Ticket 06 methods left untouched).
  - Verified with offline tests (`tests/channel-status-email-settings.test.tsx`, `tests/channel-status-email-switch.test.ts`, `tests/digest-review-invitations.test.ts`, `tests/sau-review-and-uncertain-outcome.test.ts`, `tests/review-ask-banner.test.tsx`, `tests/browser-notification-workflow.test.ts`, `tests/schema-upgrade-contract.test.ts`) and an isolated Postgres 17 run (`postiz-v2264-11-pg` on `127.0.0.1:55411`): `User.sendInfoEmails` defaults `true`, DTO rejects missing/non-boolean `sendInfoEmails`, toggling off suppresses only `'info'` emails while preserving `'fail'`/`'success'` emails, SAU `fail`-normalized emails, digest deduplication/`digest_<runId>_<userId>`, and in-app notifications created before the email filter.
- **15 Locales + `i18n.lock` (Rows 18–32, 46)**:
  - Merged all 15 `libraries/react-shared-libraries/src/translation/locales/*/translation.json` (`ar, bn, de, en, es, fr, he, it, ja, ko, pt, ru, tr, vi, zh`) as clean unions of `f937f05e7` and `v2.26.4`: zero fork keys lost, `facebook_made_with_ai` retains its fork localized value across all 15 locales (plus untouched `ka_ge`), all 15 upstream-added keys (`10 telegram`, `play`/`stop`, `2 tiktok music`, `1 instagram audio`) adopted in all 15 locales, and `info_emails`/`info_emails_description` added ONLY in `en` and `zh` with exact `spec.md` line 91 literals (other locales fall back to `en` without fabricated lock checksums).
  - Restored fork `facebook_made_with_ai: ec14128e3b4ab3994911459d13af5488` in `i18n.lock` alongside upstream `v2.26.4` 15-key additions under `ea62a503dab91e0107f1c8e1557d415b`.
  - Validated with `tests/i18n-locales-union.test.ts` (34/34 passed) and `tests/i18n-made-with-ai.test.ts` (18/18 passed).
- **Mechanical Dispositions (Rows 33, 45 + `CCLA.md`/`ICLA.md` + S-V8 compose check)**:
  - Retained `CLAUDE.md -> AGENTS.md` symlink, confirmed zero `CLAUDE.md~*` shadow files, and folded the two upstream GAdvisory bullets from `v2.26.4:CLAUDE.md` into `AGENTS.md` near `## Agent skills`.
  - Verified `CCLA.md` and `ICLA.md` match `v2.26.4` verbatim, `apps/frontend/src/components/ui/icons/index.tsx` retains fork `NoMediaIcon` `'light'` default alongside upstream `PlayIcon`/`StopIcon` with zero duplicate exports, and `docker-compose.yaml`/`docker-compose.dev.yaml` match `v2.26.4` `127.0.0.1` bindings and pass `docker compose config --quiet` (full S-V8 gate runs in Ticket 12).
  - Validated with `tests/mechanical-dispositions.test.tsx` (5/5 passed).
- **Evidence & Gates**:
  - Saved raw logs in [evidence/11/offline-tests.log](../evidence/11/offline-tests.log) (12 files: 112 passed, 3 DB/Temporal-gated skipped, incl. Ticket 08 post-merge suites), [evidence/11/db-tests.log](../evidence/11/db-tests.log) (isolated Postgres 17, 2 files: 13/13 passed), [evidence/11/eslint-owned.log](../evidence/11/eslint-owned.log) (0 errors), [evidence/11/typecheck.log](../evidence/11/typecheck.log) (`pnpm run typecheck` exit 0), and [evidence/11/locale-and-mechanical-verify.log](../evidence/11/locale-and-mechanical-verify.log).
