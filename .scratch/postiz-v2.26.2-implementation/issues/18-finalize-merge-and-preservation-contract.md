# 18: Finalize the two-parent merge and preservation contract

**What to build:** Identify one auditable delivery commit and give maintainers a contract showing exactly which established merchant flows it preserves and how each is guarded.

**Blocked by:**

- [02 Make both security suites runnable locally](02-local-security-suites.md)
- [03 Bind channel authorization to the selected provider](03-channel-authorization.md)
- [05 Connect selected pages to the link issuer’s organization](05-issuer-owned-connect-links.md)
- [06 Harden public content and privileged requests](06-public-content-and-privileges.md)
- [07 Recover merchant and invited-member sessions](07-merchant-and-invited-sessions.md)
- [08 Manage team access and recover failed invitations](08-team-access-and-invitations.md)
- [09 Save usable generated media with its credit charge](09-generated-media-credit.md)
- [10 Reconcile credit usage for the selected organization](10-organization-credit-usage.md)
- [11 Reschedule queued posts without duplicate submission](11-queued-post-rescheduling.md)
- [12 Search calendar threads and return to results after editing](12-calendar-thread-search.md)
- [13 Preserve scheduled media and platform publishing settings](13-scheduled-media-and-publishing-settings.md)
- [14 Deliver one digest per event with eligible review invitations](14-digest-review-invitations.md)
- [15 Attribute the first positive payment across tracking providers](15-first-payment-attribution.md)
- [16 Start self-hosted Postiz with optional services disabled](16-self-hosted-startup.md)
- [17 Replay the 16 historical workflows from the test suite](17-historical-workflow-replay.md)

**Status:** resolved

- [x] Produce the delivery commit on the implementation branch from the integrated tree. Verify exactly two parents in the order recorded in ticket 01, the upstream commit’s ancestry, the full upstream delta against the fork’s decisions, and the continued removal of GitHub Actions.
- [x] Audit the result against both parents. Check the six cleanly merged files implicated in the trial’s eight TypeScript errors and typecheck frontend, backend and orchestrator together. Confirm that the integrated media check decodes a generated image. Include an offline regression test for pre-upgrade column defaults in the integrated tree.
- [x] Publish the standalone preservation contract named in the parent spec. Cover merchant login and session recovery, standard login and invitations, dashboard reconnection, Connect Link, Instagram publishing settings, Azure media, and scheduled attachment replacement.
- [x] Also cover published posts and SAU review, Mastodon delivery, Temporal in-flight receipts, legacy schema and Meta comment automation, organization analytics and optional services, and LeadJourney first-payment attribution.
- [x] For each of the 13 flows, give its implementation symbol and current line, its guard test and current line where available, and one of `guarded`, `partial` or `unguarded`. Verify the references, name each gap and link the separate security matrix.
- [x] Record the implementation branch and delivery SHA for both final acceptance runs. Any subsequent product-code change requires a new delivery SHA and fresh evidence against it.

[Parent specification](../spec.md)

## Delivery evidence

The [dual-parent content audit](../evidence/18/merge-audit.md) accounts for the entire upstream delta, the six clean trial callers, the integrated image decode and the offline legacy defaults test. The [preservation contract](../../../docs/preservation-contract.md) covers the 13 merchant workflows. Tickets 19 and 20 must check out the same two-parent commit on `delivery/postiz-v2.26.2`. The receipt on the implementation branch records its immutable SHA and staging tree after construction.

The first delivery was `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b`. Its full root suite exposed eleven historical fixture failures. The revised delivery incorporates the two tested fixture corrections and refreshed audit records. [First delivery receipt](../evidence/18/delivery-receipt-56d991bbf.md) · [Fixture corrections and passing cases](../evidence/19-fixture-repairs/README.md)

The prior two-parent delivery used for the second acceptance run was `b51bf471c640a2660c6760170c93b14a64b2e0fa` on `delivery/postiz-v2.26.2`. [Prior delivery receipt](../evidence/18/delivery-receipt-b51bf471c.md)

The reviewed two-parent delivery for tickets 19 and 20 is `1f22c5647ccb5f69d9366bdf8aecc239bbb431b5` on `delivery/postiz-v2.26.2`. It was installed at the same SHA on `integration/postiz-v2.26.2` before its acceptance records. [Current delivery receipt](../evidence/18/delivery-receipt.md)
