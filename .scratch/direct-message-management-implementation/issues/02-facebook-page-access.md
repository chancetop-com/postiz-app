# 02: Connect an eligible Facebook Page

**What to build:** A merchant can select an authorized Facebook Page, understand why another Page is unavailable and grant missing access on the existing channel without losing its publishing connection.

**Blocked by:** [01 Separate Direct Messages from comment automation](01-independent-messaging-modes.md)

**Status:** resolved

- [x] Use the same Channels control as Analytics and Collaboration with account avatars, platform badges, 260/100 px widths, a shared collapse preference and a horizontal mobile avatar row. Select the first eligible channel and clear the old drawer, filters, cursors and stale requests on switching.
- [x] Derive workspace and visible active channels from the authenticated request. Extend the existing channel list with safe eligibility and recovery information. Keep disconnected channels selectable and mark them in the list. Show missing consent or unverified access for the selected account in the content pane. Offer reconnect there when allowed. Exclude ineligible accounts and explain why when none qualify. Do not request conversations without read access.
- [x] Combine base publishing grants with independently enabled optional grants. For Page messaging request pages_messaging and pages_manage_metadata in full mode. Use the Page token and verify app and Page subscriptions for messages and messaging_postbacks. Preserve feed and other installed fields. Feed alone cannot establish readiness.
- [x] Subscribe to supported referral, echo, reaction, read, delivery and postback events for each applicable login independently of comment-rule activation. Store actual field readback where available and avoid removing other required fields on renewal.
- [x] Record observed capabilities and probe time per channel, including the current archive generation and minimum valid change cursor. Add schema changes through normal additive synchronization. Leave unobserved facts unknown for existing channels.
- [x] Recheck on connection and token refresh. A stale probe cannot overwrite newer credentials, and refresh grants no new consent. Reauthorization retains the active Integration and all existing data, renews subscriptions and makes recovery possible. A transient failure never unlinks the channel.
- [x] Use simulated OAuth and subscription readback plus rendered desktop and mobile tests. Cover two workspaces with similar Pages, partial consent, revoked grants and reauthorization. Verify no flow reads or changes Messenger greetings, Get Started, icebreakers or menus.

[Spec · Feature modes and permissions](../../direct-message-management/spec.md#feature-modes-and-permissions) · [User stories 2, 5–9, 45, 49](../../direct-message-management/spec.md#user-stories)

## Comments

- `913a4f2b8` added Page subscription readback and shared the channel picker with Collaboration. `7b86c498a` restored reconnect for readable channels that lose send consent.
- 115 tests passed in eight suites. The release browser checks covered channel switching at desktop and touch widths.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
