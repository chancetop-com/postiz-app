# 05: Receive TikTok Business messages

**What to build:** A merchant can receive messages on the existing TikTok Business publishing channel and see what prevents access when the app or account is ineligible.

**Blocked by:** [03 Read the first Facebook Page conversation](03-first-page-conversation.md)

**Status:** resolved

- [x] Reuse the existing application, account-holder authorization and open_id as the business ID. Request the four built-in Business Messaging scopes only in full mode. Intersect consent with token_info grants. Require read and account type for intake and evaluate send and manage independently.
- [x] Use has_advanced_access or is_business_account to assess eligibility. Explain unknown and rejected results, the 18+ requirement, exclusions for accounts registered in the EEA, Switzerland and the UK, extra US approval and the setting to allow messages from everyone. Infer neither age nor registration country.
- [x] Subscribe once per authorized app to DIRECT_MESSAGE. Honor the TikTok-specific challenge and raw delivery verification. Route only to matching eligible channels and acknowledge after durable intake. Preserve newer credentials and prior data on in-place reauthorization.
- [x] Show distinct inbound messages once with provider times and stable identity. Retain facts needed for the active reply cycle and any observed mutual-follow status. Replayed or older events cannot reset the latest cycle. A missing grant leaves publishing usable.
- [x] Use synthetic grants, signed deliveries and a rendered inbox to cover unknown access, declined consent, multiple workspaces, duplicate subscription attempts, malformed batches and revoked access. No live approval, extra channel or TikTok Developer integration is required.

[Spec · Feature modes and permissions](../../direct-message-management/spec.md#feature-modes-and-permissions) · [User stories 2, 4–9, 12, 49](../../direct-message-management/spec.md#user-stories)

## Comments

- `a37d03b32` added TikTok Business intake. The original scope configuration has since been replaced with built-in names. `7b86c498a` preserved the verified app identity after consent loss and restored reconnect for missing send grants.
- 98 tests passed in eight suites. The review regressions also exercised both signed deletion paths after consent loss. [Live grants](../../direct-message-management/manual-verification.md) still require confirmation.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
