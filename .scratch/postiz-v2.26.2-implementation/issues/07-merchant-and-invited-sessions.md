# 07: Recover merchant and invited-member sessions

**What to build:** Return merchants to their existing shared account and let invited members reach the correct organization through the supported Postiz login flows.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Exercise parent-app SSO with an existing merchant and verify the same shared Postiz account, organization, connected channels and scheduled posts after login.
- [x] Use two browser tabs to verify that an expired organization selection or impersonation session recovers in the affected tab using the first available membership when needed. The other tab retains its own context.
- [x] With public registration closed, verify standard email and OAuth login for existing users, valid invitation acceptance, and an existing password-reset link from the user-facing entry points.
- [x] Verify registration activation and accepted-invite handling together. The invited member joins the intended organization, and completed invitation state clears from the registration flow.
- [x] Reuse the local merchant HTTP and session suites with synthetic memberships and check both visible context and persisted organization membership.

[Parent specification](../spec.md)

## Local acceptance

Registration commit `911ce792f4cb024f52265bceb6ed93b170c3f3e1` records the server signup event alongside LeadJourney attribution. The browser uses the response event ID, retains a pending invitation during activation, and clears it when registration completes. Separate tests exercise the dormant signup form with an enabled-registration fixture and verify that ordinary public registration remains closed.

Impersonation commit `b774b79d643f409e81feb98c95f09f401551a585` fixes a failure found with two Chrome tabs and PostgreSQL. The original lookup could return an impersonated membership after it was disabled. The lookup now requires an enabled membership in an active organization. Before the fix, the affected tab still displayed the merchant's identity. After the fix, a disabled membership or archived organization returns that tab to the operator.

| Local entry point | Observed result |
| --- | --- |
| Parent-app SSO page and three loopback code exchanges | Both tabs returned to existing user `merchant`, organization `merchant-org`, connected channel `existing-channel` and queued post `scheduled` at its original UTC publish time. The database contained one user with the merchant's provider ID. |
| Workspace selection and impersonation over HTTP | Disabling the selected membership cleared only that tab's selection. It displayed the first available organization. The second tab retained its chosen workspace. With two operator tabs, disabling one impersonation target restored the operator's identity and left the other tab impersonating its original target. Archiving that target's organization also restored the operator. |
| Sign-in form, OAuth callback, activation email and historical reset link | The backend reported registration closed. The reset form accepted a signed legacy link and the new password then worked. Password, existing Google OAuth and email activation each selected the invited team, persisted an enabled ADMIN membership and one receipt, and cleared the completed invitation in session storage. |

The rehearsal mounted the production auth components and session fetch wrapper in Chrome 158.0.8127.108. Its workspace view displayed responses from the production current-user, channel-list and calendar endpoints. Nest used the production membership, integration and post repositories against PostgreSQL 17.12. The parent SSO service, OAuth provider, mail delivery and channel capability metadata were local substitutes. [Rehearsal](../rehearsals/07/session.spec.ts) · [Browser page](../rehearsals/07/page.tsx)

On `b774b79d6`, all 167 cases across 13 merchant and invitation suites passed, including both persisted-invitation cases. Both browser scenarios passed. After merging tracking ticket 15 at `e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144`, all 59 cases across four registration and billing suites and both browser scenarios passed. [167-case log](../evidence/07/b774b79d643f409e81feb98c95f09f401551a585/auth-suites-final.log) · [First browser run](../evidence/07/b774b79d643f409e81feb98c95f09f401551a585/merchant-browser.log) · [Combined tracking log](../evidence/07/e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144/combined-tracking.log) · [Combined browser run](../evidence/07/e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144/merchant-browser.log)

The per-product release runner also ran. The registration revision had five pending release checks. The impersonation revision had four pending channel authorization checks (matrix rows 1, 2, 3 and 8). The latter's six Chromium checks and fifteen legacy checks passed. [First security run](../evidence/security/911ce792f4cb024f52265bceb6ed93b170c3f3e1/summary.txt) · [Second security run](../evidence/security/b774b79d643f409e81feb98c95f09f401551a585/summary.txt)

From the release root, set `DATABASE_URL` to the dedicated loopback PostgreSQL database. The rehearsal creates and drops its own uniquely named schema. Run with the generated Prisma client, workspace dependencies and an installed Chrome browser.

```sh
env -i HOME="$HOME" PATH="$PATH" TMPDIR="$TMPDIR" CI=1 NO_COLOR=1 \
  NODE_ENV=test JWT_SECRET=ticket07-local-secret STORAGE_PROVIDER=local \
  DATABASE_URL="$DATABASE_URL" pnpm exec vitest run \
  --config .scratch/postiz-v2.26.2-implementation/rehearsals/07/vitest.config.mts \
  .scratch/postiz-v2.26.2-implementation/rehearsals/07/session.spec.ts

NOT_SECURED= pnpm exec vitest run --maxWorkers=2 \
  tests/auth-standard-routes.test.ts tests/oauth-register-session.test.tsx \
  tests/merchant-sso-session.test.tsx tests/merchant-sso-http.test.ts \
  tests/merchant-sso-entry.test.tsx tests/merchant-account-org.test.ts \
  tests/session-recovery.test.tsx tests/session-org-invite.test.tsx \
  tests/forgot-return.test.tsx tests/oauth-session-roundtrip.test.ts \
  tests/password-reset-token.test.ts tests/session-org-flow.test.ts \
  tests/accepted-invitations.test.ts
```
