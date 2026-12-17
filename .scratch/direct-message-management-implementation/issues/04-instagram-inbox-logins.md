# 04: Receive Instagram messages through both logins

**What to build:** A merchant can read Instagram messages through either supported login and reauthorize the same account without losing history. Each login uses its own grants and delivery route.

**Blocked by:** [03 Read the first Facebook Page conversation](03-first-page-conversation.md)

**Status:** resolved

- [x] For Facebook Login, use linked Page selection, the Page token, instagram_manage_messages and pages_manage_metadata. Check Connected Tools access and install Instagram messaging fields without replacing shared Page or comment subscriptions.
- [x] For Instagram Login, use the Instagram host, token and instagram_business_manage_messages. Preserve comments and messages on the account. Never request Page grants, present a Page picker or install a Page subscription for this login.
- [x] Include supported referral, echo, reaction, read, delivery and postback fields per login independently of the comment feature. Do not let one login's renewed subscription remove another consumer's required fields.
- [x] Combine each login’s messaging scopes with publishing when either feature requires them. Record supported delivery fields and readback when available. Distinguish missing consent from temporary failure. Preserve channel identity and archive through reauthorization and guard against stale grant probes.
- [x] Route signed shared-callback deliveries by verified receiving account and login. Apply the same idempotent archive and channel checks to both paths. Render each conversation under its actual channel and derive profile links only from a returned Instagram username.
- [x] Run both connection-to-drawer journeys locally with simulated providers and signed fixtures. Cover overlapping scoped IDs, declined messaging access, replay, shared Page subscriptions, receive-only mode and uninterrupted publishing.
- [x] For either Instagram login, link only the @handle in the conversation drawer using a valid returned username. Keep the display name as text. Leave unavailable or invalid identities unlinked.

[Spec · Feature modes and permissions](../../direct-message-management/spec.md#feature-modes-and-permissions) · [User stories 2–3, 5–8, 12, 22](../../direct-message-management/spec.md#user-stories)

## Comments

- `ce7a4fb96` kept Page-based and standalone Instagram credentials, fields and subscriptions separate. Both paths use the same archive.
- 98 tests passed in 11 suites. Simulated OAuth, signed callbacks and rendered drawers covered both logins and rejected ambiguous signatures.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. Only the returned Instagram handle links to the profile. Both login paths and switching to an anonymous or Facebook conversation are covered by the rendered tests.
