# 15: Attribute the first positive payment across tracking providers

**What to build:** Count a merchant’s first positive payment once in LeadJourney and make individual tracking-provider outcomes available to the existing payment retry flow.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Adopt the shared `identify()` and `track(PixelEvent)` contracts at registration and payment entry points. Exercise Facebook, X and LinkedIn using local receivers and record delivered, rejected or skipped for each.
- [x] General tracking resolves when a provider rejects an event. For the first-payment pixel, an explicit Facebook rejection triggers the existing retry. A skipped Facebook delivery completes without a retry loop.
- [x] Reuse the first-payment suite to verify one LeadJourney conversion for the first positive payment, zero for a zero-value invoice, and zero additional conversions for renewals or repeated processing.
- [x] With LeadJourney unconfigured, verify that the postback is skipped and Purchase tracking still runs. Check that Meta identifiers are written when CAPI is configured and omitted when it is disabled.
- [x] Exercise signup tracking with activation and accepted invitations so that registration tracking coexists with the fork’s invitation flow.

The tracking implementation is `b9d5fbfb6f9d521879755132745804b47c9ac7fc`. Ticket 07 supplies the registration integration in `911ce792f4cb024f52265bceb6ed93b170c3f3e1`. A combined source tree built with `git merge-tree --write-tree 52bb0233ea977e4c236cbf10d2f0c01b5068e1f1 911ce792f4cb024f52265bceb6ed93b170c3f3e1` produced tree `b121764c2c93266aa049ec4fc776dd49a3733611`.

With `DATABASE_URL` pointing to a fresh PostgreSQL 17 database, the following command passed **61/61** cases on that tree. [Raw output](../evidence/15/combined.log)

```sh
pnpm exec vitest run --maxWorkers=2 --reporter=verbose tests/first-payment-attribution.test.ts tests/checkout-pixels.test.tsx tests/automation-payment-reservations.test.ts tests/oauth-register-session.test.tsx tests/auth-standard-routes.test.ts
```

- Each of Facebook, X and LinkedIn returned a simulated HTTP 503 in turn. The shared tracker resolved with `rejected` for that receiver and `delivered` for both others. With no matching visitor data, all three returned `skipped`. Only enabled Meta CAPI wrote `_fbc` and `_fbp`.
- A signed Stripe webhook emitted one `WonClient` with revenue 12.34 for a first payment of 1,234 cents. Reprocessing kept the count at one. An explicit Facebook rejection failed the activity and retried the Purchase with the same invoice ID. A skipped Facebook event and an X rejection completed the activity. Zero-value and renewal invoices emitted no conversions. Disabling LeadJourney preserved Purchase delivery.
- The PostgreSQL repository test exercised simultaneous claims and completion for a destination. The checkout browser test observed the server's event ID on all three browser pixels. Registration retained the invited organization through activation, cleared a completed invitation and passed the server signup event ID to the browser pixel.
- The release security runner on `b9d5fbfb6f9d521879755132745804b47c9ac7fc` recorded 10/15 non-browser checks, 2/2 Chromium and 15/15 legacy checks. Matrix rows 1, 2, 3, 8 and 10 remained open on that isolated tracking revision. [Security run](../evidence/security/b9d5fbfb6f9d521879755132745804b47c9ac7fc/summary.txt)

[Parent specification](../spec.md)
