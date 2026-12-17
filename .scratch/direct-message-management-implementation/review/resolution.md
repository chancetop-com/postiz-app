# Direct Messages review resolution

The review covered `03bb74383..4bf8902a1`. The fixes landed in `7b86c498a` and `3c2211261`. Each observed failure below was reproduced before its fix.

## Standards

1. Both list and drawer change reads use a separate `useSWRMutation` hook with `useFetch`. Only completed page sets advance the checkpoint. SSE still uses the native stream reader. Rendered live and workspace tests passed 52/52, including abort, 401/403, immediate online recovery, jitter and multi-page failures.
2. The tracked sample now covers all eight settings. The new comment setting is commented out to preserve the legacy fallback. The feature gate suite exercises precedence.
3. Added comments explaining Meta window precedence, rejection and the separate read, activity, profile and quota ordering rules.
4. Shared the eligibility, throttle and decrypted credential checks for post selection and image capability. Each operation still reauthorizes against the current channel.
5. Six HTTP handlers use one destination builder for the authenticated workspace, user, session and requested thread.
6. Meta reactions reuse the login-specific reply endpoint and token selection. The signed reaction and send tests cover all three logins.
7. Independent deletion and media sweepers share scheduling and shutdown. Restart tests exercise both jobs across database time zones.

## Spec

1. Two valid TikTok callbacks previously acknowledged without queuing erasure. Failed or revoked probes now preserve the verified app ID in the current binding. Signed person deletion and deauthorization both removed the intended conversation.
2. Encrypted fixtures exposed ciphertext in marker, Meta URL renewal and TikTok download requests. The service now decrypts immediately before provider use. The read suite and both transfer regressions passed against simulated providers.
3. A late Story identifier previously left a captured file or a late write behind. The archive now hides the attachment, cancels capture and retains its storage key until removal succeeds. The restart test interrupts deletion, then retries with intake off. A second test completes an active transfer after recognition. Both verified the file was gone.
4. A failed initial workflow start previously left an empty progress list. The current probe now records a safe failure and publishes the version. The first fix cleared the dispatch timestamp and allowed an immediate retry. A regression against that revision reproduced a second queue attempt on page entry. In `3c2211261` failed dispatch and worker failure both keep the original five-minute channel cooldown. Repeated entry and retry requests returned unqueued during that period. A retry after five minutes queued once and started the next cooldown.
5. Reactions and removals previously disappeared before a target arrived. Pending evidence is scoped by generation, sender, thread and target. Signed deliveries, an early send response race and deletion tests verified replay ordering, no extra bubbles and no return of erased evidence.
6. A readable TikTok channel previously omitted reconnect after send denial. The channel and drawer now offer the existing flow for missing consent. The grant and rendered tests cover an approved but declined grant, an unapproved grant, receive-only mode and the OAuth destination.
7. Reviewer instructions and the manual checklist now describe the local `MARK_READ` send grant check. The production mapping awaits an authorized test.

## Validation

On `3c2211261`, all 349 focused tests passed with isolated PostgreSQL, Redis and Temporal. The default suite passed 1,642 cases and skipped 411. All 241 skipped DM cases and 170 other opt-ins ran successfully in the separate checks. Typechecks, 42 runtime contracts, lint and the production build passed. Root lint reported 694 warnings. Prettier found pre-existing differences in two integration files.

The [local rehearsal](../rehearsals/26/README.md) records the schema comparison, production startup, desktop and touch results, nginx stream timings, rollback and worker deletion with intake off. The schema was unchanged between the two review commits. Live grants, delivery, production ingress and deployment still need authorized verification.

## Follow-up review

The fixes in `593aa1971..204cbcefa` address six Standards findings, seven Spec findings and the issues raised during rechecks. Both independent reviewers reported zero open findings on `204cbcefa`.

- **Access and UI.** A repository manages SSE leases. Attachment streams recheck membership, session and channel access during transfer. Hidden providers skip messaging probes and subscription changes. Separate SWR hooks handle OAuth and private downloads. Both drawers preserve scroll locks. Template validation documents why it rechecks authorization and version after the catalog lookup.
- **Intake and recovery.** Temporary credential checks on previously authorized channels request webhook redelivery. A send denial suppresses provider read markers while local reads still advance. Older sync results cannot hide a failed dispatch. TikTok retries get a fresh scan budget after dispatch failure and resume checkpoints after partial scans.
- **STOP and deletion.** Instagram shares suppression across logins and tracks its source. Facebook preserves verified Page-scoped aliases and earlier opt-outs when the 90-day run log expires. Erasure preserves unrelated sources. Historical aliases without surviving evidence still need manual verification.
- **Confirmation and drafts.** Late responses preserve newer policy and separate delivery and read times. Merchants can link a unique Instagram or TikTok echo without resending. Without a match, Instagram requires a new inbound message before closing an attempt as unconfirmed. TikTok counts replies in their original cycle. Merchants must send or discard drafts before linking an echo. An uncertain result keeps editing locked until the inbox refreshes, including on drawer close.

On `204cbcefa`, the production build, all three typechecks and 42 runtime contracts passed. Lint reported 694 warnings and no errors. Node was 22.22.3 against the 22.23.4 pin. The default suite passed 1,656 tests and skipped 441. With isolated PostgreSQL 17, Redis 7 and Temporal 1.28.1, all 393 DM and Meta tests passed across 31 files. Four additional database suites passed 56/56. Together these runs covered all 271 skipped DM tests and 32 other skips. The remaining 138 unrelated opt-ins were not rerun.

The [schema rehearsals](../../direct-message-management/deployment.md#2-数据库预检和失败处置) used the same schema blob `3e0c04343` and preserved 65/65 and 68/68 fixture rows. The earlier browser and startup results remain specific to `3c2211261`. [Live provider verification](../../direct-message-management/manual-verification.md) and the first deployment remain outstanding.

## Prototype follow-up

The review covered the full feature from the pre-feature baseline `7a9086891` through `7b231b1e1` on `dm` and the working tree, including the new audio component and Chrome tests. The owner retained the template entry at the top right and approved native video controls. The image viewer uses the approved gesture library.

### Standards

Two documented issues were closed. The code and tests now distinguish local conversations from provider thread identifiers as the glossary requires. The change cursor explains when to reset a stale checkpoint and why paged reads freeze the upper bound.

Five design suggestions were addressed. The client and service share reply limits, both drawers share dismissal behavior, template operations share request identity, media reads and transfers share their parent scope, and the binding check used for catalog products and owned posts now lives with send permissions. No outstanding findings.

### Spec

- **High.** An empty Meta HTTP 429 could keep a reply pending indefinitely. An explicit refusal now starts a cooldown and preserves the original row for retry. Ambiguous network outcomes still require reconciliation.
- **High.** Merging a placeholder could lose the ad source and deadline. A unique match now rechecks pending referrals against the original inbound message.
- **Medium.** Media-only previews appeared unavailable. Both list reads and live changes return the media type. Late captions update only the current preview.
- **Medium.** Loading audio could displace the reader. The player reserves its full height before loading. The neighboring message held its position in Chrome.

All four findings were closed on recheck. See the [local results and limits](../rehearsals/26/README.md#prototype-follow-up).

## Review of 549e463cc

The 2026-12-17 follow-up covers the working tree based on `549e463cc`. Earlier results above refer to their original candidates.

### Standards

- Shared the TikTok cursor validator, reply-window rules, dialog lifecycle and page suspension listeners. Explained the accepted retry payloads and gave the drawer history and reply composer distinct React keys.
- Both mock seeders use the same reaction builder. Failed manual messages have retry keys and quotes point to platform message IDs. [Updating existing fixtures](../../local-ui-mock/README.md) preserves user edits and removed reactions.
- Use the glossary term 对话人 in the deployment and manual verification guides.

### Spec

- **Unread only stays.** The product owner confirmed it on 2026-12-17. The proposal to remove it is withdrawn. [Issue 11](../issues/11-search-and-conversation-labels.md) covers combining filters, clearing them and keeping a conversation open after reading it.
- [Issue 06](../issues/06-unlink-and-workspace-closure.md) covers immediate revocation of public template image URLs, waiting for transfers and retrying outstanding objects. A failure on the first object leaves the next batch eligible. Erasing one correspondent preserves channel templates.
- [Issue 10](../issues/10-live-inbox-recovery.md) covers late subscriptions, consent changes and restoring a cached page. A missing channel gets an authorized changes read. A revoked view clears its history, while a new grant can receive its next ready event on the shared connection. If the grant is never confirmed, only the waiting port retries after 20 seconds.
- [Issue 24](../issues/24-tiktok-images-and-owned-posts.md) limits recovery after a failed image probe to a superseded check with a newer observation in the same scope. A denied or throttled check keeps attachments disabled.
- [Issue 25](../issues/25-meta-message-templates.md) hides both template entry points when a Meta channel loses send permission. Preserve unsaved text and retry an archived failure in place. A conversation window expiring still permits template management.

### Local validation on 2026-12-17

- Ran the DM, collaboration, Meta automation, analytics surface and standard authentication route suites with temporary PostgreSQL 17, Redis 7, Temporal and local Chrome. The combined run passed 670 tests across 39 files. After adding two cases, the affected eight suites passed 161 tests. Both suites rerun after tightening the draft assertion passed all 66 tests. Taking each file's latest result gives **672 passed, 0 skipped across 39 files**.
- Frontend, backend and orchestrator type checks passed. ESLint passed for the changed application and library files, with a warning about Next.js looking for a root Pages directory. Git whitespace checks passed. The local tools were Node 22.22.3 and pnpm 9.15.0. The repository specifies 22.23.4 and 10.6.1.
- Verified fresh seeding, repair of older data and a second run on an isolated mock database. Checked six retry keys, 49 merchant reactions and the quote target. The offline platform mock checks passed.
- Actual platform grants, remote object stores and deployment remain outside this local check. See the [manual checks](../../direct-message-management/manual-verification.md) and [deployment guide](../../direct-message-management/deployment.md).
