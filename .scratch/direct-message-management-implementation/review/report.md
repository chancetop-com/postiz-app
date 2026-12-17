# Review of 03bb74383..4bf8902a1

## Standards

Documented deviations

1. `apps/frontend/src/components/direct-messages/inbox.stream.ts:43,167` and `use.inbox.ts:292` fetch paginated `/conversations/changes` JSON directly and manage retries outside SWR. `AGENTS.md:43–45` requires `useFetch` and separate SWR hooks. Keep the spec’s native SSE transport and move the JSON reads into a separately triggered hook with the existing cancellation and checkpoint behavior.
2. `libraries/helpers/src/utils/automations.enabled.ts:14–29`, `automation.decorator.ts:24`, `tiktok.messaging.ts:32`, `direct-message.service.ts:227`, `reply.policy.ts:58` and `media.retention.ts:4` introduce eight runtime settings. `.github/copilot-instructions.md:28` requires updating `.env.example`. It’s unchanged in the diff. I didn’t inspect its contents, so prior coverage remains unverified.
3. `.github/copilot-instructions.md:25` requires comments for complex logic. `reply.policy.ts:37–86` leaves the relative precedence of standard, ad, Human Agent and provider-denied windows unexplained. `conversation.projection.ts:90–166` also merges read positions, quota counters and profile observations using different ordering rules without explaining why.

Judgment calls

4. Duplicated Code — `manual.reply.service.ts:346–353,383–390` repeats `if (cap.mediaBackoffUntil > policy.serverTime)` followed by consent and token checks. Share the guard while preserving reauthorization before dispatch.
5. Data Clumps — `direct-messages.controller.ts:265–378` rebuilds `{ organizationId: org.id, userId: user.id, subject: resolveRequestSessionAuth(req), integrationId, conversationId }` across six handlers. Centralize authenticated destination construction.
6. Repeated Switches — `meta.reply.ts:18–22` and `direct.reactions.ts:142–148` independently select the Graph host, actor and token, including `login === 'instagram' ? 'me' : encodeURIComponent(accountId)`. Reuse `metaEndpoint`.
7. Duplicated Code — `direct-message-{deletion,media}.recovery.ts:13–43` duplicate the full timer lifecycle around `setTimeout(() => this.recover(), 30000)`. Share the lifecycle and keep independent jobs.

## Spec

Incorrect behavior

1. High — “Remove every matched conversation” (spec 243). A failed or revoked TikTok grant probe omits the app ID (`tiktok.business.provider.ts:476–511`). `integration.repository.ts:1233` clears the archive’s verified app identity. `deletion.repository.ts:113–123` then skips signed deletion and deauthorization requests for that archive.
2. High — “Send the supported `mark_seen` or `MARK_READ` action” and “using the required provider authorization” (126, 227). `direct-message.repository.ts:631–638` and `media.repository.ts:247–259` return stored tokens verbatim. Read markers, TikTok downloads and Meta URL renewal use ciphertext on encrypted installations. Apply `IntegrationService.decryptTokens` as `sync.service.ts:204` does. The harness seeds plaintext.
3. High — “Never archive or proxy-cache Story media” (228). If a partial delivery stores a preview first, a later Story identification only updates message fields (`message.context.ts:11–14`, `direct-message.repository.ts:817–833,886–895`). Downloads become inaccessible, but the object can remain indefinitely.
4. “Show a retryable error on failure” (123). `integration.service.ts:562–572` swallows initial Temporal dispatch failures after recording the cooldown. Entry recovery then returns unqueued (`direct-message.repository.ts:499`). The UI can display an empty inbox indefinitely without a retry.

Partial requirements

5. “Apply the newest operation, including removals” (146). `reaction.repository.ts:31–48` discards reactions delivered before their target in separate requests. Same-batch ordering cannot preserve an early removal against replay.
6. “Offer the existing reconnect experience” (104). A channel retaining read access after send denial stays `ready` (`integration.service.ts:478–497`). Reconnect appears only for unavailable channels (`direct-messages.page.tsx:85–90,237`).
7. “Request only the access the product uses” (82). `permission-requests.md:132,137` attributes TikTok read markers to management permission. `direct-message.service.ts:401–406` and `direct-message-read.test.ts:393–493` use send permission. Align the guide with tested behavior and flag the mapping for live verification.

No clear scope creep. SSE jitter and immediate online recovery match the requested behavior. Read-only review, no tests rerun.

**Summary** Standards has 7 findings, led by direct JSON reads outside SWR. Spec has 7 findings, led by missed deletion after consent loss.

[Resolution and final validation](resolution.md)
