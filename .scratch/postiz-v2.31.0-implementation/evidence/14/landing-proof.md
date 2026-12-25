# Ticket 14 Landing & Product-Tree Identity Proof (`LANDING_SHA=bd306b0c0cdbb8399e800c1b60fc5463403c42ae`)

## 1. Branch & Commit Correspondence

| Role | Ref / Pointer | Commit SHA | Parents | Tree SHA |
| --- | --- | --- | --- | --- |
| Frozen merchant baseline (rollback point) | `refs/heads/main`, `refs/remotes/origin/main` (untouched) | `65881861134bee5c27fa083ca3d5f7e568f67709` | `1af0ed203eabc324d7a0f9222ea72bc2539a9e9b` | — |
| Upstream release target | `refs/tags/v2.31.0` (annotated tag `12da913ee708b418f63043d4ea5850cded767225`) | `fac8de3eda2c79babfba1e962f0e4730479120e7` | — | — |
| Archived ambiguous baseline branch | `refs/heads/archive/v2.31.0-frozen-baseline` (renamed from local `refs/heads/v2.31.0`) | `70bc7d74d386623ea779af9944b1172d154654f6` | `65881861134bee5c27fa083ca3d5f7e568f67709` | — |
| Prior Gate 1–6 candidate (`DELIVERY_SHA`, pruned) | *(superseded by post-review hardening)* | `568a64294f7650c9792c323a90844a7734936260` | `65881861134bee5c27fa083ca3d5f7e568f67709`, `fac8de3eda2c79babfba1e962f0e4730479120e7` | `182a09c0340fb18965b261242520634b5214c78f` |
| Prior pre-review flattened landing | *(superseded on `landing/postiz-v2.31.0`)* | `74db2c4bf727883095a73a85d181f620336da185` | `65881861134bee5c27fa083ca3d5f7e568f67709` | `97e63696141cf9d9357ed5da561fd4548390f4c9` |
| **Final flattened single-parent product commit (`LANDING_SHA`)** | **`refs/heads/landing/postiz-v2.31.0` (`HEAD~1`)** | **`bd306b0c0cdbb8399e800c1b60fc5463403c42ae`** | **`65881861134bee5c27fa083ca3d5f7e568f67709`** (sole parent) | **`655c19ad697005cd42918c9425851ad28f03f63d`** |
| Closing `.scratch/` docs commit | `refs/heads/landing/postiz-v2.31.0` (`HEAD`) | *(child of `bd306b0c0cdbb8399e800c1b60fc5463403c42ae`, `.scratch/`-only)* | `bd306b0c0cdbb8399e800c1b60fc5463403c42ae` | `0` non-`.scratch/` diff vs `LANDING_SHA` |

> [!WARNING]
> **Ref-Ambiguity Rule**
> Always address upstream as `refs/tags/v2.31.0` or commit SHA `fac8de3eda2c79babfba1e962f0e4730479120e7` — never bare `v2.31.0`. The formerly ambiguous local branch `refs/heads/v2.31.0` was archived to `archive/v2.31.0-frozen-baseline` (`70bc7d74d386623ea779af9944b1172d154654f6`). Never use the recessed natural common ancestor `0b554e684483932d394e703208fe21648e7acd6f`.

## 2. Single-Parent, Pure Product Tree, Untouched `main`, and Zero-Push Verification

- **`refs/heads/main` untouched**: strictly `65881861134bee5c27fa083ca3d5f7e568f67709`.
- **`refs/remotes/origin/main` untouched**: strictly `65881861134bee5c27fa083ca3d5f7e568f67709`.
- **Zero `git push` commands** were executed.
- **Generated Temporal replay output absent**: `git ls-files tests/replay/results/replay-latest.json` is empty.
- **Pure product commit**: `git diff --raw --exit-code 65881861134bee5c27fa083ca3d5f7e568f67709 bd306b0c0cdbb8399e800c1b60fc5463403c42ae -- .scratch` exited `0` (empty).
- **Byte-for-byte product tree identity (`LANDING_SHA` ↔ `HEAD`)**: `git diff --raw --exit-code bd306b0c0cdbb8399e800c1b60fc5463403c42ae HEAD -- ':(exclude).scratch'` exits `0` across all **`1783/1783`** non-`.scratch/` entries (`47/47` top-level entries; `+1` vs `74db2c4bf` from new `apps/frontend/src/components/auth/providers/use.oauth.login.ts`).

Raw output:

```text
PRODUCT_TREE=655c19ad697005cd42918c9425851ad28f03f63d
LANDING_SHA=bd306b0c0cdbb8399e800c1b60fc5463403c42ae

$ git rev-list --parents -n 1 bd306b0c0cdbb8399e800c1b60fc5463403c42ae
bd306b0c0cdbb8399e800c1b60fc5463403c42ae 65881861134bee5c27fa083ca3d5f7e568f67709

$ git diff --raw --exit-code 65881861134bee5c27fa083ca3d5f7e568f67709 bd306b0c0cdbb8399e800c1b60fc5463403c42ae -- .scratch
(empty output, exit=0)

$ git ls-tree -r --name-only bd306b0c0cdbb8399e800c1b60fc5463403c42ae | grep -v '^\.scratch/' | wc -l
    1783
$ git ls-tree --name-only bd306b0c0cdbb8399e800c1b60fc5463403c42ae | grep -v '^\.scratch$' | wc -l
      47
```

## 3. Post-Review Hardening & Fresh Gate 3 / Typecheck / Lint Verification on `bd306b0c0cdb`

Security hardening & code-review cleanups folded into `bd306b0c0cdbb8399e800c1b60fc5463403c42ae`:
- `/channel-relay`: `isSafeRelayRedirect` validation prior to writing `sessionStorage` + `window.location.replace` history scrub (`apps/frontend/src/components/launches/channel.popup.ts`, `apps/frontend/src/app/(app)/channel-relay/page.tsx`).
- `S-27-3` MCP `/mcp-oauth*`: raw org API keys (non-`pos_`, non-`psh_`) subject to `noSubscription` `402 No subscription found` while OAuth `pos_` and `psh_` relay tokens stay untouched (`libraries/nestjs-libraries/src/chat/start.mcp.ts`).
- `S-28-5` mobile OAuth callback: restricted strictly to `GOOGLE`, and `APPLE` auth codes / native iOS `id_token` matching `APPLE_APP_BUNDLE_ID`; `loadProviderToken` throws `BadRequestException` (`apps/backend/src/services/auth/auth.service.ts`).
- `S-28-4` `copilotCors()`: uses shared `normalizeOrigin(process.env.FRONTEND_URL)` (`apps/backend/src/cors.config.ts`, `apps/backend/src/api/routes/copilot.controller.ts`).
- `S-F-5` clipping: `submitRender` re-verifies org-scoped non-deleted `getLibraryVideo` (`ClippingStop` if missing/tampered); `extractLibraryVideoKey` enforces `1..2` safe path segments (supporting flat `/<key>`, trailing-slash `//<key>`, and single `/<bucket>/<key>` while rejecting deeper `/a/b/<key>` paths) (`libraries/nestjs-libraries/src/database/prisma/clipping/clipping.service.ts`).
- `S-F-4` Enterprise & cross-purpose JWT centralization: `EnterpriseController.redirectParams` rethrows `HttpException`; `AuthService.hasCrossPurposeClaims` centralizes `expires`/`timeLimit`/`purpose`/`type` checks across all 5 verification sites (`libraries/helpers/src/auth/auth.service.ts`, `enterprise.controller.ts`, `public.controller.ts`, `no.auth.integrations.controller.ts`, `auth.service.ts`).
- `S-31-2` WalletProvider: atomic `ioRedis.deleteIfEqual` Lua command (eliminating concurrent replay TOCTOU), `try/catch` + strict 64-byte `parseEd25519SignatureHex` (`libraries/nestjs-libraries/src/redis/redis.service.ts`, `apps/backend/src/services/auth/providers/wallet.provider.ts`).
- Frontend & provider cleanups: shared `useOAuthLogin` keeping lock active across navigation (`apps/frontend/src/components/auth/providers/use.oauth.login.ts`); `continue.integration.tsx` deduplicated `showOrReturnError` + `type="button"` (preserving `412`/`406` `navigateOrShow` contract); `auto-link-preview.component.tsx` `res.ok` rollback + 16-locale `settings_update_failed` + recomputed `i18n.lock`; `LinkPreviewCard` `safeHttpUrl`; `useChannelOAuthReconnect` shared between `useReconnect` and `RenderAnalytics`; `XProvider.refreshRepeat` dynamic getter; LinkedIn `buildArticle` 15 MB `maxBytes` thumbnail cap; removed dead `isAccountDeleted` and unused `AuthService.cancelBillingAndDeleteAccount` wrapper; removed redundant `integration.service.ts` casts and `isHttpUrl` duplication.

Fresh verification executed on `bd306b0c0cdbb8399e800c1b60fc5463403c42ae` (Node `v22.24.0`, `pnpm 10.6.1`):
- **Modified & `tests/security/` suites (`16/16` files, incl. real Chromium `tests/security/browser.test.ts`, `tests/i18n-locales-union.test.ts` `17/17`, `tests/channel-connect-callback.test.tsx` `15/15`, `tests/clipping-security.test.ts` `4/4`, `tests/wallet-provider.test.ts` `6/6`)**: **`176/176` passed**, `0` failed, `0` skipped.
- **Remaining Gate 3 offline security matrix suites (`33/33` files)**: **`315/315` passed**, `0` failed, `0` skipped.
- **Combined Gate 3 + regression suites**: **`49/49` files, `491/491` tests passed**, `0` failed, `0` skipped.
- **`pnpm run typecheck`** (`frontend`, `backend`, `orchestrator`): exit `0` (`0` errors).
- **`pnpm run lint`**: exit `0` (`0` errors, `696` warnings — down from `700`).
- **Unaffected Gate 4 / 5 / 6 carryover proof**:
  `git diff 74db2c4bf bd306b0c0cdbb8399e800c1b60fc5463403c42ae -- libraries/nestjs-libraries/src/database/prisma/schema.prisma apps/orchestrator k8s package.json pnpm-lock.yaml docker-compose.yaml docker-compose.dev.yaml var/docker` -> empty (`exit 0`).
