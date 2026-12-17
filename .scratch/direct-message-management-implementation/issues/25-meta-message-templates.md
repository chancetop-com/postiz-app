# 25: Manage and send Meta message templates

**What to build:** A merchant can maintain a library of reusable Meta cards for one channel, select a saved template in the composer and send an immutable copy during an eligible conversation.

**Blocked by:** [14 Send standard Meta replies](14-standard-meta-replies.md)

**Status:** resolved

- [x] Default `DIRECT_MESSAGES_TEMPLATES_ENABLED` to off. Show the library and composer picker only on writable Meta channels with the frontend switch on. Hide both controls if an open conversation receives a send denial. Preserve unsaved text and keep historical cards readable. Retry an archived failed send from its existing message. Check channel authorization on the server.
- [x] Preview a selected JPG or PNG locally and upload on save. Revoke managed image links on removal or replacement, template deletion, channel unlink or workspace closure. Retry failed object removals without starving the next batch. Leave external URLs untouched.
- [x] Open Message templates from the gear and label at the top right of the inbox for the selected channel and the composer's New, Edit and Manage actions. Use a separate responsive right drawer around 920 px wide with channel and platform in the heading. Lock it to the opening channel until return to the inbox.
- [x] Support listing, creating, previewing, editing and deleting named Button, Generic and Product templates where supported. Keep the library usable even after a reply window closes in full mode. Block unauthorized changes and cross-channel access. Preserve templates on reauthorization and erase them on unlink or workspace closure.
- [x] Validate Button text up to 640 characters and one to three buttons, Generic title and subtitle up to 80 characters each, supported optional images, labeled URLs or postbacks and product references owned by the sending Page's catalog. Enforce supported combinations and at most three buttons where applicable.
- [x] Allow selection and manual sending of saved templates only in the composer. Recheck current access, content and reply eligibility before building the provider payload. Disable sending on expiry. Preserve the sent snapshot after edits or deletion.
- [x] Exercise supported cards, unsupported logins, invalid limits, foreign products and templates, channel locking and expiry with local provider and rendered tests. A delivered button postback appears once, an ordinary URL creates no synthetic event and Messenger chat entry settings remain untouched.
- [x] Keep the current top-right inbox entry and keyboard access for the selected eligible channel. Slide the library in and out like the conversation drawer and restore focus to its opener.

[Spec · Manual templates and Messenger interactions](../../direct-message-management/spec.md#manual-templates-and-messenger-interactions) · [User stories 33–35, 45–46](../../direct-message-management/spec.md#user-stories)

## Comments

- `a324a8388` saved channel templates and immutable send snapshots. `c5996ecc4` dismissed the editor on access loss. Generic images use merchant HTTPS URLs and product references require catalog ownership.
- 154 distinct tests passed across two runs. The desktop and touch rehearsal confirmed that the selected Page stayed in the template header. [Live catalog checks](../../direct-message-management/manual-verification.md) remain open.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. The owner confirmed the existing top-right entry. It stays in place. The shared drawer behavior now covers animated dismissal and reduced motion.
