# 03: Harden Postiz login and session entry points without breaking merchant sessions

**What to build:** The identity-surface frontend/backend fixes grafted onto fork session mechanics: the `loggedAuth` parameter is honored only on the mobile provider page path, dual header/cookie credentials naming different users are rejected with the legacy cookie cleared (including the user-switch endpoint), email lookup becomes literal-exact, and registration credential validation always applies to local/tokenless requests while public self-registration stays closed. Merchant SSO handoff, tab-scoped sessions, impersonation, invitation login, and SSO account creation keep working.

**Blocked by:** 01 (Stage the dual-parent merge candidate).

**Status:** resolved

- [x] Non-provider page carrying another user's `loggedAuth` token sends no such credential; the provider page with the user's own token still works
- [x] Header-and-cookie conflict requests are rejected and clear the legacy cookie; header-only, cookie-only, and same-user dual requests pass; user-switch rejects on conflict
- [x] Email lookup matches only the literal address case-insensitively (wildcard-shaped inputs match nothing) with existing local/not-deleted filters intact
- [x] Local registration payloads with missing/invalid email or empty password are rejected even when a token placeholder is supplied; public registration remains closed
- [x] Invitation acceptance and merchant SSO login/onboarding regressions pass unchanged

## Comments

- **S-C1 (`custom.fetch.func.ts`, `proxy.ts`)**: Gated `?loggedAuth=` reading in `libraries/helpers/src/utils/custom.fetch.func.ts` strictly to paths starting with `/provider/` while preserving fork `explicit auth` / `sessionStorage.auth` override precedence and `oauth_state` headers; verified `apps/frontend/src/proxy.ts` retains the fork `sessionStorage` flow with no `loggedAuth`->cookie logic and mobile bridge `/provider/[p]` (`LayoutContext` + `useFetch`) continues working.
- **S-C2 (`auth.middleware.ts`, `users.controller.ts`)**: Implemented the mixed dual-credential rule via shared `resolveRequestSessionAuth` in `apps/backend/src/services/auth/auth.middleware.ts` and `UsersController.getRequestUserId` (`POST /user/switch`): when both `auth` header and legacy `auth` cookie resolve to different valid active users, `AuthMiddleware` clears the legacy `auth` cookie (`maxAge: -1`, logout cookie flags, without emitting `logout: true` so the tab's `sessionStorage` survives) and responds `403`, while `getRequestUserId` returns `null` so `/user/switch` rejects; header-only, cookie-only, same-user dual credentials, and independent `impersonate` headers continue passing.
- **S-C4 (`permissions.guard.ts`)**: Verified `PoliciesGuard` already narrows `/auth/` skip check to `request.path.startsWith('/auth/')` while preserving `PostsService` / `BROWSER_SCHEDULE_POLICY` and confirmed with guard unit tests that path parameters containing `auth-x` do not bypass `@CheckPolicies`.
- **S-L5 (`users.repository.ts`)**: Audited all 6 `ort` auto-merged hunks in `libraries/nestjs-libraries/src/database/prisma/users/users.repository.ts` (`getUserByEmail`, `activateUser`, `updatePassword`, `getEmailNotifications`, `updateEmailNotifications`, plus preserved fork `storeProviderToken`/`loadProviderToken` and `claimReviewAsk`) and proved `getUserByEmail` against an ephemeral `postgres:17-alpine` container (`127.0.0.1:55423`) rejects `_`/`%` wildcards while preserving case-insensitive literal matching, `Provider.LOCAL`, `deletedAt: null`, and `picture` selection.
- **S-L6 (`create.org.user.dto.ts`)**: Verified `@ValidateIf((o) => o.provider === 'LOCAL' || !o.providerToken)` on `email` and `password` rejects invalid/missing LOCAL credentials even when `providerToken` is present while `SELF_REGISTRATION_ENABLED=false`, invitation acceptance, and merchant SSO login/onboarding regressions pass.
- **Evidence**: Stored raw logs in [evidence/03/offline-tests.log](../evidence/03/offline-tests.log), [evidence/03/db-tests.log](../evidence/03/db-tests.log), [evidence/03/typecheck.log](../evidence/03/typecheck.log), and [evidence/03/eslint-owned.log](../evidence/03/eslint-owned.log).
