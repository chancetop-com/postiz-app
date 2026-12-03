# Merge Ledger 01 — Postiz v2.26.1 Integration

## Fixed Inputs & Projection Method
- **Base (`B`, official v2.26.0):** `132859f32d854830ce44b509da87409c3ec10a77`
- **Custom main (`M`):** `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3`
- **Upstream target (`U`, official v2.26.1):** `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`
- **Projection (`S`):** `981df8d246263b38813cdca1903feb30401fd4a6` (`git commit-tree "$M^{tree}" -p "$B"`)
- **Path counts relative to `B`:** 91 both-modified (35 conflicts + 56 auto-merged), 106 U-only, 1016 M-only.

## 35 Conflicts & Receiving Tickets

### Modify / Delete (1)
| Path | Resolution | Entrypoint & Receiving Ticket |
| --- | --- | --- |
| `apps/frontend/src/components/analytics/chart-social.tsx` | Deleted (`git rm`). Set `useCookie('mode', 'light')` in `apps/frontend/src/components/platform-analytics/analytics.chart.tsx` and updated `tests/surface-theme.test.tsx` to test `AnalyticsChart`. | Analytics chart theme (Tickets 01, 09) |

### Content Conflicts (34)
| # | Path | Resolution | Receiving Ticket(s) |
| --- | --- | --- | --- |
| 1 | `apps/backend/src/api/routes/auth.controller.ts` | Kept M's `ForbiddenException` status + merged U's `.type('text/plain')` on `/register` & `/login`. | Ticket 02, 08 |
| 2 | `apps/backend/src/api/routes/integrations.controller.ts` | Kept M's `browserPlatformPicture` & `BROWSER_PUBLISHING_DISCOVERY` list call + merged U's `dayjs` import & `fillMissingScopes` trigger. | Ticket 03, 09 |
| 3 | `apps/backend/src/api/routes/media.controller.ts` | Kept both `HttpCode` and `HttpException` imports. | Ticket 05, 08 |
| 4 | `apps/backend/src/api/routes/no.auth.integrations.controller.ts` | Kept M's Connect Link `stageConnectLinkPages` & dashboard `rememberDashboardSelection`/`listConnectPages`, passed `link ? { channelLimit } : (reconnectedBy || ...)` to `createOrUpdateIntegration`. | Ticket 03 |
| 5 | `apps/backend/src/api/routes/posts.controller.ts` | Kept M's `republish` + `BrowserScheduleCheck` on `PUT /posts/:id/date` (default `action='update'`). | Ticket 06, 07 |
| 6 | `apps/backend/src/services/auth/auth.middleware.ts` | Merged U's `refuseStaleSelection(res, 'showorg')` with M's `selectedOrg || organization[0]` fallback (omitted U's subscription-first fallback). | Ticket 02 |
| 7 | `apps/backend/src/services/auth/auth.service.ts` | Kept M's `_recordLead` & `requireRegistrationEnabled` + merged U's Redis `storeProviderToken`/`loadProviderToken` (PSA-2026-6B4FK5). | Ticket 02, 08 |
| 8 | `apps/frontend/next.config.js` | Kept M's `baseNextConfig` (`transpilePackages: ['crypto-hash']`) + conditional Sentry sourcemap config. | Ticket 01 |
| 9 | `apps/frontend/src/components/launches/calendar.tsx` | Adopted U's `(state !== 'PUBLISHED' && state !== 'ERROR')` guard on calendar statistics icon. | Ticket 07, 09 |
| 10 | `apps/frontend/src/components/launches/continue.integration.tsx` | Kept both M's `channel.popup` imports and U's `ToolTip` import. | Ticket 03 |
| 11 | `apps/frontend/src/components/layout/impersonate.tsx` | Kept M's hidden `<SwitchUser />` comment + added U's `{billingEnabled && <GrantCredits />}`. | Ticket 02, 09 |
| 12 | `apps/frontend/src/components/layout/layout.context.tsx` | Merged U's `403` + `reload` stale `sessionStorage.showorg`/`impersonate` & cookie clear + `window.location.reload()`, keeping M's login/org-switch redirect otherwise. | Ticket 02 |
| 13 | `apps/frontend/src/components/media/new.uploader.tsx` | Removed M's `useTransloadit` flag (Transloadit removed in U). | Ticket 05 |
| 14 | `apps/frontend/src/components/new-launch/manage.modal.tsx` | Kept M's `b53e19a7` `hasDraftEditor`/`rows`/`savedRowId`/`draftEditor` + `toISOString()`, merged U's `automationId` extraction from `post.settings`. | Ticket 06, 09 |
| 15 | `apps/frontend/src/components/new-launch/providers/high.order.provider.tsx` | Combined M's `b53e19a7` `rows`/`publishableRows` with U's `useAutomationTypes`/`hasAutomations`. | Ticket 06, 09 |
| 16 | `apps/frontend/src/proxy.ts` | Kept M's `/auth/login` invite handoff (omitted U's cookie-based `internalFetch('/user/join-org')`). | Ticket 02 |
| 17 | `apps/orchestrator/src/workflows/index.ts` | Exported both M's browser workflows and U's `automation.workflow` & `automation.cleanup.workflow`. | Ticket 07, 09 |
| 18 | `libraries/nestjs-libraries/src/agent/agent.graph.service.ts` | Kept M's `this._mediaService.storeMedia(state.orgId, p.image)`. | Ticket 08, 09 |
| 19 | `libraries/nestjs-libraries/src/database/prisma/integrations/integration.repository.ts` | Merged U's `updateIntegration(..., read)` (without non-existent `this.storage.uploadSimple`) and `createOrUpdateIntegration` accepting `ConnectLinkBinding | string` + `expectedRootInternalId`, preserving M's `credentialProviders` & org-scoped `copyToSameLogin` + `write` transaction. | Ticket 03 |
| 20 | `libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts` | Merged `bindingOrRoot` + `expectedRootInternalId` forwarding and U's `connected` cross-provider guard + `updateIntegration(..., getIntegration)` while keeping M's `storeProfilePicture`. | Ticket 03 |
| 21 | `libraries/nestjs-libraries/src/database/prisma/media/media.service.ts` | Kept M's `isSafePublicHttpsUrl`/`ssrfSafeDispatcher` and `uploadFromUrl(..., name?)` via `fetchImportSource`. | Ticket 05 |
| 22 | `libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts` | Kept M's `browserOccurrences`/`browserWorkflowId`/`browserDueAt` query & `card()` expansion, merged U's `row.state === 'ERROR' ? this.curatedError(row.error, row.integration) : null`. | Ticket 06, 07 |
| 23 | `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts` | Merged U's `automationService.canAttach` check into M's `createPost` loop, kept M's `createOrUpdatePosts` and `changeDate(..., republish, assertScheduleAllowed)`. | Ticket 06, 07 |
| 24 | `libraries/nestjs-libraries/src/integrations/social/bluesky.provider.ts` | Merged U's `getSsrfSafeAxios`, `getSsrfSafeDispatcher`, `getSsrfSafeFetch` imports. | Ticket 05 |
| 25 | `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts` | Kept M's `@Rules`, `isAiGenerated`/`locationId`/`aiGeneratedParams`, and `InstagramPendingData` (`checkPostStatus`, `finalizePost`). | Ticket 04 |
| 26 | `libraries/nestjs-libraries/src/integrations/social/instagram.standalone.provider.ts` | Kept M's `@Rules` (`INSTAGRAM_MEDIA_RULE`, `INSTAGRAM_AI_RULE`, `INSTAGRAM_STANDALONE_LOCATION_RULE`). | Ticket 04 |
| 27 | `libraries/nestjs-libraries/src/integrations/social/mastodon.provider.ts` | Adopted U's `v2 -> v1` fallback on any non-200/201/202/429 status while keeping M's missing media ID guard and M's `dynamicComment` -> `dynamicPost` delegation. | Ticket 06 |
| 28 | `libraries/nestjs-libraries/src/integrations/social/mewe.provider.ts` | Kept M's `!mediaResponse.ok` body cancel & error throw. | Ticket 05 |
| 29 | `libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider.ts` | Kept M's `@Rules` (`is_ai_generated` & `upload_to_draft` contract). | Ticket 04 |
| 30 | `libraries/nestjs-libraries/src/integrations/social/tiktok.provider.ts` | Kept M's `@Rules` (`is_ai_generated` contract). | Ticket 04 |
| 31 | `libraries/react-shared-libraries/src/form/checkbox.tsx` | Kept M's Tailwind 3 / `btnPrimary` / accessibility styling. | Ticket 01 |
| 32 | `libraries/react-shared-libraries/src/helpers/uppy.upload.ts` | Kept M's `azure` case (`AzureUppyUpload`), removed `@uppy/transloadit` import & `transloadit` case. | Ticket 05 |
| 33 | `package.json` | Union of M (`@azure/storage-blob`, `prisma@6.5.0` in `dependencies`, `@sentry/cli`, `@temporalio/testing`, `vitest`, `eslint@9.39.5`, `@types/jsdom`) + U (`next@16.4.6`, `eslint-config-next@16.4.6`, `@tiptap/extension-hard-break@3.32.0`); dropped `transloadit`/`@uppy/transloadit` & Jest. | Ticket 01 |
| 34 | `pnpm-lock.yaml` | Regenerated cleanly via `pnpm install --lockfile-only` with pnpm `10.6.1`. | Ticket 01 |

## Silent Auto-Merge Adjustments & Audits (56 Auto-Merged Paths)
1. **Instagram AI field (`instagram.collaborators.tsx`, `instagram.dto.ts`):** Removed auto-merged `made_with_ai` checkbox & DTO property; unhid `is_ai_generated` on Story so a single `is_ai_generated` switch renders for both post and story.
2. **Azure narrated slides (`images.slides.ts`, `upload.factory.ts`):** Confirmed U's `UploadFactory.processorEnabled()` (`STORAGE_PROVIDER === 'cloudflare' && !!RUNPOD_API_KEY && !!RUNPOD_ENDPOINT_ID`) disables `image-text-slides` under Azure.
3. **Database schema (`schema.prisma`):** Auto-merged `-10`/`+5` indexes, `+2` nullable columns (`Integration.scopes`, `Post.automationId`), and `+3` tables (`Automation`, `AutomationRun`, `AutomationOptOut`).
4. **Remaining auto-merged paths (51):**
   - Backend/API: `.env.example`, `api.module.ts`, `copilot.controller.ts`, `public.controller.ts`, `main.ts`, `public.integrations.controller.ts`
   - Frontend: `(app)/layout.tsx`, `(extension)/layout.tsx`, `(provider)/layout.tsx`, `top.menu.tsx`, `editor.tsx`, `layout.component.tsx`, `authorize.component.tsx`, `variable.context.tsx`
   - Orchestrator & Prisma/Agent: `post.activity.ts`, `generate.image.tool.ts`, `autopost.service.ts`, `database.module.ts`, `create.post.dto.ts`, `all.providers.settings.ts`, `integration.manager.ts`, `refresh.integration.service.ts`, `social.abstract.ts`, `social.integrations.interface.ts`
   - Social providers: `discord`, `farcaster`, `gmb`, `lemmy`, `pinterest`, `reddit`, `telegram`, `tumblr`, `vk`, `x`, `youtube`
   - Translations: `i18n.lock` + 16 locale `translation.json` files (`ar`, `bn`, `de`, `en`, `es`, `fr`, `he`, `it`, `ja`, `ko`, `pt`, `ru`, `tr`, `vi`, `zh`).

## Single-Sided Paths Summary
- **U-only (106 paths):** Automations backend/frontend/orchestrator, platform analytics UI (`analytics.chart.tsx` etc.), `LeadJourney` / attribution, RunPod `slideshow.processor.interface.ts`, SSRF helpers (`ssrf.safe.dispatcher.ts`, `webhook.url.validator.ts`), and provider/DTO updates.
- **M-only (1016 paths):** Azure storage/SAS, merchant SSO, Connect Link, SAU browser publishing, Vitest/ESLint 9 config & test suite, `k8s/` & `.scratch/`.
