# Ticket 01: Upstream-Only Paths (33), Dependency Files, and Disk Delta

## 1. Upstream-Only Paths Adopted (`onlyU = 33`)

Every path modified between `B=4a398a461488914be4322df19af1d489c8c40d9f` (`v2.26.2`) and `U=2174aebd2a17663f7617c6e84d481e81a67130d0` (`v2.26.4`) and untouched between `B` and `M=f937f05e784846a6dda8c9a5baded21742513adc` was adopted cleanly from `U` in `stage/postiz-v2.26.4` (`71d445748b71bd23e52c7fcd6c08c98f713f4294`).

| # | Path | Surface Ticket | Notes |
| ---: | --- | --- | --- |
| 1 | `CCLA.md` | 11 | Legal entity text adopted from U |
| 2 | `ICLA.md` | 11 | Legal entity text adopted from U |
| 3 | `apps/backend/src/api/routes/autopost.controller.ts` | 06 | Auto Post section plan gate |
| 4 | `apps/backend/src/api/routes/billing.controller.ts` | 06 | Billing read gate (`GET /`); `POST /sync` open |
| 5 | `apps/backend/src/api/routes/oauth.controller.ts` | 06 | OAuth consent picture path narrowing |
| 6 | `apps/backend/src/services/auth/permissions/permission.exception.class.ts` | 06 | `Sections.AUTO_POST` enum addition |
| 7 | `apps/backend/src/services/auth/permissions/subscription.exception.ts` | 06 | Auto Post upgrade message |
| 8 | `apps/extension/manifest.dev.json` | 09 | Adopted cleanly; extension unconfigured / N/A in deployment |
| 9 | `apps/extension/manifest.json` | 09 | Adopted cleanly; extension unconfigured / N/A in deployment |
| 10 | `apps/extension/package.json` | 09 | Extension-only manifest; extension unconfigured / N/A in deployment |
| 11 | `apps/extension/src/background.ts` | 09 | Adopted cleanly; extension unconfigured / N/A in deployment |
| 12 | `apps/frontend/src/components/autopost/autopost.tsx` | 06 | Keep form and omit success toast on rejected save |
| 13 | `apps/frontend/src/components/launches/information.component.tsx` | 10 | Link-strip warning reading `stripLinks` state |
| 14 | `apps/frontend/src/components/launches/web3/providers/telegram.provider.tsx` | 08 | Telegram direct bot links / QR / 3-choice UI |
| 15 | `apps/frontend/src/components/new-launch/providers/instagram/instagram.audio.tsx` | 08 | Instagram audio audition/query UI |
| 16 | `apps/frontend/src/components/new-launch/providers/tiktok/tiktok.music.tsx` | 08 | TikTok music search UI |
| 17 | `apps/frontend/src/components/new-launch/providers/x/x.provider.tsx` | 08 (sec 10) | `stripLinks: (values) => values?.post_type !== 'article'` |
| 18 | `apps/frontend/src/components/preview/comments.components.tsx` | 06 (sec 10) | `isMember = user?.orgId === organizationId` |
| 19 | `apps/frontend/src/components/settings/email-notifications.component.tsx` | 11 | Channel Status Emails toggle |
| 20 | `docker-compose.dev.yaml` | 12 | Localhost-bound (`127.0.0.1`) ports (verified in Ticket 12) |
| 21 | `docker-compose.yaml` | 12 | Localhost-bound (`127.0.0.1`) ports (verified in Ticket 12) |
| 22 | `libraries/helpers/src/utils/strip.links.ts` | 08 (sec 10) | Shared URL pattern helper |
| 23 | `libraries/nestjs-libraries/src/3rdparties/heygen/heygen.provider.ts` | 09 | `@DashboardFunction()` decorators |
| 24 | `libraries/nestjs-libraries/src/3rdparties/reelfarm/reelfarm.provider.ts` | 09 | `@DashboardFunction()` decorator |
| 25 | `libraries/nestjs-libraries/src/3rdparties/thirdparty.manager.ts` | 09 | `isDashboardCallable()` reflection check |
| 26 | `libraries/nestjs-libraries/src/database/prisma/oauth/oauth.service.ts` | 06 | Active-member OAuth auth, picture org check, billing visibility |
| 27 | `libraries/nestjs-libraries/src/dtos/auth/create.org.user.dto.ts` | 03 | Always validate local/tokenless registration credentials |
| 28 | `libraries/nestjs-libraries/src/dtos/users/email-notifications.dto.ts` | 11 | Required `sendInfoEmails` boolean field |
| 29 | `libraries/nestjs-libraries/src/integrations/social/linkedin.page.provider.ts` | 08 | Plain-text page auto-plug comments |
| 30 | `libraries/nestjs-libraries/src/openai/openai.service.ts` | 08 | Updated image generation model |
| 31 | `libraries/nestjs-libraries/src/short-linking/short.link.service.ts` | 08 | Exclude `<img src>` URLs from short-linking + unified URL regex |
| 32 | `libraries/nestjs-libraries/src/upload/cloudflare.storage.ts` | 09 | `isStoredUrl(url)` implementation |
| 33 | `libraries/nestjs-libraries/src/upload/local.storage.ts` | 09 | `isStoredUrl(url)` implementation |

## 2. Dependency Files Verification (`B == U` and `stage == M`)

Verified via `git ls-tree` across `B`, `M`, `U`, `stage/postiz-v2.26.4`, and `HEAD`:

| Path | `B` (`v2.26.2`) | `U` (`v2.26.4`) | `M` (`main`) | `stage` & `HEAD` | Status |
| --- | --- | --- | --- | --- | --- |
| `pnpm-lock.yaml` | `100644 9d878740fc5cd7ebe8d31f0d7410ad4d8e4fbd64` | `100644 9d878740fc5cd7ebe8d31f0d7410ad4d8e4fbd64` | `100644 18774a39c6c0804d76f051a8accc31cb715b9cb4` | `100644 18774a39c6c0804d76f051a8accc31cb715b9cb4` | `B == U`, taken from `M` |
| `pnpm-workspace.yaml` | `100644 17b02b86cf229f91f53c598af152c61517703069` | `100644 17b02b86cf229f91f53c598af152c61517703069` | `100644 17b02b86cf229f91f53c598af152c61517703069` | `100644 17b02b86cf229f91f53c598af152c61517703069` | `B == U == M` |
| `package.json` | `100644 1805115f032b8d67946abfd5b69ed7dc65b98980` | `100644 1805115f032b8d67946abfd5b69ed7dc65b98980` | `100644 c729d3016ce79eb6fe6adf68350418c3a2a973cc` | `100644 c729d3016ce79eb6fe6adf68350418c3a2a973cc` | `B == U`, taken from `M` |

## 3. Physical Disk Delta for `pnpm install --frozen-lockfile --offline`

Measured with `df -k /` inside `/tmp/postiz-v2264-wt/01-merge-candidate` immediately before and after `CI=true pnpm install --frozen-lockfile --offline`:

- **Before (`df-before.txt`)**: `34592572` 1024-blocks available (`12346740` used on `/dev/disk3s1s1`)
- **After (`df-after.txt`)**: `34342128` 1024-blocks available (`12346740` used on `/dev/disk3s1s1`)
- **Physical disk delta (`available_before - available_after`)**: **`250444` KiB = `244.57` MiB (`0.2388` GiB)**
- **`pnpm install` result**: exit `0` (`reused 3199, downloaded 0, added 3620, done in 36.7s`, postinstall generated Prisma Client v6.5.0).
