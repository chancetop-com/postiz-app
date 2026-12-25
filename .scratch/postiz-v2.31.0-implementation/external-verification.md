# Postiz `refs/tags/v2.31.0` External Verification Checklist

> [!IMPORTANT]
> **Delivery & Claim Boundary (Wayfinder 10 / `spec.md`)**
> - **Non-blocking for local code delivery**: All 6 local acceptance gates (`本地门禁层`) passed on `DELIVERY_SHA=568a64294f7650c9792c323a90844a7734936260` and flattened onto `refs/heads/landing/postiz-v2.31.0` at `LANDING_SHA=74db2c4bf727883095a73a85d181f620336da185` (local `refs/heads/main` untouched at `65881861134bee5c27fa083ca3d5f7e568f67709`). **Code delivery is complete (`代码交付完成`).**
> - **Gates `"security resolved"` (`安全已解决`)**: Do **NOT** claim `"security resolved"` until every applicable post-deploy external check in **Section 2** closes as **Pass** (and Section 1 pre-deploy external checks pass before rollout).
> - **Offline stubs NEVER close an external item**: Local tests, synthetic servers, and mocked providers satisfy the local gate layer only.
> - **Ref-ambiguity rule**: Always address upstream as `refs/tags/v2.31.0` or `fac8de3eda2c79babfba1e962f0e4730479120e7` — NEVER bare `v2.31.0`.

---

## Rollout Incident / Affected Window Log (Record Only if Rollback Occurred)

If Rollback Case 3 in [deployment.md](deployment.md#case-3-rollback-after-a-failed-post-deploy-verification) occurred during verification, record the affected window before re-running Section 2:

- `Affected Window (UTC): ________ to ________ | Rollback Case / Reason: ________ | Re-verified on Image/SHA: ________`

---

## 1. Pre-Deploy External Checks (Blocking Rollout, NOT Blocking Local Code Delivery)

### 1.1 ACR Build Task `nodeVersion=22.24.0` Caller Parameter (`S-30-1`)

- **Item**: Verify the caller triggering `k8s/build-app.yaml` in Azure Container Registry passes **`nodeVersion=22.24.0`** (do not treat `k8s/Dockerfile`'s default `ARG NODE_VERSION=22.24.0` as proof that the ACR task caller updated its parameter).
- **Ledger `S-ID` / Ticket Ref**: `S-30-1` / Ticket 09 (`k8s/build-app.yaml` lines 7 and 23 use `--build-arg NODE_VERSION={{.Values.nodeVersion}}`).
- **Required Real Accounts & Environment**: Operator access to the ACR build pipeline / `az acr task` configuration and read-only view of `fbr-env-project`.
- **Steps**:
  1. Confirm the ACR task invocation (`k8s/publish-and-deploy.sh` or external CI/CD caller) reads `nodeVersion=22.24.0` and `pnpmVersion=10.6.1`.
  2. During the ACR build, verify the build log prints `NODE_VERSION=22.24.0` and base image tag `node22.24.0-pnpm10.6.1-7807d50e91d2`.
  3. After rollout, confirm `kubectl exec deployment/postiz -n dev -- node -v` outputs `v22.24.0`.
- **Expected Observation**: Zero fallback to `22.23.4`; ACR build task and deployed container both run Node `v22.24.0`.
- **Evidence Format & Storage Path**: Redacted ACR task definition/run snippet showing `nodeVersion=22.24.0` + `kubectl exec ... node -v` output at `.scratch/postiz-v2.31.0-implementation/evidence/external/pre-01-acr-node-version/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

### 1.2 `publish-task-gateway-web-api` Contract Confirmation

- **Item**: Confirm read-only against `publish-task-gateway-web-api` (and any other external callers) that zero incompatible contracts exist with three hardened behaviors:
  1. `redirectUrl` values passed to channel-connect routes are fragment-free `http(s):` (or exact `postiz://integrations` on dashboard routes only; Connect Link and Enterprise forbid `postiz://integrations` and `#` fragments).
  2. No caller relies on `PUT /webhooks/` implicitly creating a missing webhook (now returns `404 Webhook not found`) or passing foreign `integration` IDs / client-supplied `POST` `id` values.
  3. No caller invokes the removed `POST /media/save-media` endpoint (now `404`).
- **Ledger `S-ID` / Ticket Ref**: `S-F-4`, `S-28-1`, `S-28-3` / Tickets 05, 08 (`publish-task-gateway-web-api` kept strictly read-only during implementation).
- **Required Real Accounts & Environment**: Read-only access to `publish-task-gateway-web-api` repo/owners and current staging/dev traffic logs.
- **Steps**:
  1. Confirm with the Gateway owner that outbound calls remain limited to `/internal/browser-publishing/authorize-start` (zero calls to `POST /media/save-media` or `PUT /webhooks/`).
  2. Confirm any generated `redirectUrl` contains no `#` fragment and uses only allowed `http(s):` origins (or exact `postiz://integrations` for dashboard flows).
- **Expected Observation**: Written confirmation that all three contracts hold cleanly.
- **Evidence Format & Storage Path**: Redacted grep/route confirmation note at `.scratch/postiz-v2.31.0-implementation/evidence/external/pre-02-gateway-contract/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

### 1.3 TikTok Business `user.insights` App Approval

- **Item**: Verify whether the deployed TikTok Business developer app is approved for the **`user.insights`** scope now declared as required in `TikTokProvider`.
- **Ledger `S-ID` / Ticket Ref**: Ticket 07 / `spec.md` explicit user override (`user.insights` + `account_insights` analytics reauthorization (`重新授权`) prompt).
- **Required Real Accounts & Environment**: Access to the TikTok for Developers portal for the active TikTok Business App used by `postiz.connexup-dev.net`.
- **Steps**:
  1. Check approved scopes on the TikTok Business App.
  2. Confirm `user.insights` is approved (or explicitly record product sign-off to launch accepting the consequence: unapproved apps block new TikTok channel connections under `checkScopes`, and existing connected channels display an analytics reauthorization (`重新授权`) prompt while preserving DM/comment history).
- **Expected Observation**: Approved `user.insights` scope screenshot/note, OR signed risk-acceptance note before rollout.
- **Evidence Format & Storage Path**: Redacted portal scope screenshot (hide app secret/keys) at `.scratch/postiz-v2.31.0-implementation/evidence/external/pre-03-tiktok-user-insights/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

### 1.4 Read-Only `fbr-env-project` `postiz-config` ConfigMap Confirmation

- **Item**: Confirm in the live `dev` cluster (and `fbr-env-project@7dbbfa5d272688a1b403e50565eb85f4a4224f84`) that no unintended switches were enabled and zero new keys were added for this round.
- **Ledger `S-ID` / Ticket Ref**: Tickets 09, 10 (`DISALLOW_PLUS`, `DISALLOW_DISPOSABLE_EMAILS`, `X_OAUTH_VERSION`, `MAIN_URL`, `STRIPE_*`, and `EXTENSION_ID` remain intentionally unset).
- **Required Real Accounts & Environment**: Read-only `kubectl get configmap postiz-config -n dev` access (do NOT read or dump `Secret/postiz-secret` values).
- **Steps**:
  1. Inspect key names (not secret values) in `ConfigMap/postiz-config` (`ns: dev`) and confirm `DISALLOW_PLUS`, `DISALLOW_DISPOSABLE_EMAILS`, `X_OAUTH_VERSION`, `MAIN_URL`, `STRIPE_*`, and `EXTENSION_ID` are absent.
  2. Confirm `FRAME_ANCESTORS_EXTRA` is `"https://merchant.connexup-dev.net"` and `STORAGE_PROVIDER` is `"azure"` (`AZURE_CONTAINER="postiz"`, `AZURE_BASEPATH="dev"`).
- **Expected Observation**: Live cluster ConfigMap matches the read-only inventory in [deployment.md](deployment.md#22-read-only-fbr-env-project-status--existing-postiz-config-inventory).
- **Evidence Format & Storage Path**: Redacted key-only ConfigMap check output at `.scratch/postiz-v2.31.0-implementation/evidence/external/pre-04-configmap-check/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 2. Post-Deploy External Checks Gating `"security resolved"`

All applicable items below must be executed against the deployed environment and explicitly closed as **Pass** by the user before claiming **`"security resolved"` (`安全已解决`)**.

### 2.1 Conditional RunPod / Cloudflare R2 Clipping Leg (`S-F-5`)

- **Item**: Video clipping `via: 'direct'` RunPod `postiz-uploader` / Cloudflare R2 real-bucket presigning & 1-hour polling leg. **Current status: Conditionally `not-applicable` on `dev` because `STORAGE_PROVIDER=azure` (Azure Blob clipping remains `503` by design).**
- **Ledger `S-ID` / Ticket Ref**: **`S-F-5`** / Ticket 08 (`security-acceptance-matrix.md`; local offline unit & workflow tests passed `4/4` + `4/4`).
- **Required Real Accounts & Environment**: Only required if Cloudflare R2 / RunPod clipping is enabled (R2 bucket, RunPod `postiz-uploader` endpoint, `ALLOWED_SOURCE_HOSTS`, Deepgram/OpenAI/RunPod API keys).
- **Reopen Criteria (MANDATORY when switching off Azure `503`)**:
  1. Verify `STORAGE_PROVIDER=cloudflare` (or future Azure presign design ticket resolving `merchantId/` key prefixing).
  2. Execute clipping against a real owned `.mp4`/`.mov` object in the bucket via `clippingWorkflowV2` (`via: 'direct'`), confirming bare object-key validation passes, signed source host matches `ALLOWED_SOURCE_HOSTS`, and polling succeeds within the 1-hour TTL window.
  3. Confirm external URLs, YouTube URLs, foreign-org keys, and colliding URLs (`https://evil.example/<key>.mp4`) are rejected `400`.
- **Expected Observation**: While `STORAGE_PROVIDER=azure`, deployed clipping endpoint returns `503` cleanly. If reopened on R2/RunPod, owned library `.mp4`/`.mov` clips succeed and all foreign/external/colliding inputs return `400`.
- **Evidence Format & Storage Path**: Redacted `503` status check (Azure) or RunPod job log + redacted curl outputs (when reopened) at `.scratch/postiz-v2.31.0-implementation/evidence/external/post-01-sf5-clipping/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending (Conditional N/A while STORAGE_PROVIDER=azure)`

### 2.2 Optional Live Merchant Iframe Channel-Connect Smoke (`S-28-6`)

- **Item**: *(Optional supplemental live smoke — local zero-cookie `connect-browser-token` header & `428` DB/Redis/UI tests are already required and passed locally on `568a64294f76`.)* Verify live channel connection inside the `merchant.connexup-dev.net` parent iframe with third-party cookies blocked, plus cross-browser `428` confirmation prompt.
- **Ledger `S-ID` / Ticket Ref**: **`S-28-6`** / Ticket 05 (`channel-connect-browser-token.test.ts` `10/10`, `channel-connect-confirm-ui.test.tsx` `4/4`, `connect-link-page-batch.test.ts` `13/13` passed locally).
- **Required Real Accounts & Environment**: Deployed Postiz inside `https://merchant.connexup-dev.net` iframe, a test merchant workspace (商户工作区), a real test social account (e.g., Facebook/Instagram/LinkedIn), and a second isolated browser profile for the cross-browser `428` check.
- **Steps**:
  1. In Browser A (third-party cookies blocked), open Postiz inside `merchant.connexup-dev.net` and initiate **Add Channel** -> `/channel-relay` popup. Confirm `connect-browser-token` passes via `sessionStorage`/header/hash with zero new auth/binding cookies and completes without a spurious `428`.
  2. Open a bare Connect Link (or copy the OAuth callback URL) in Browser B (no matching `connect-browser-token`). Confirm HTTP **`428`** renders the platform + workspace confirmation prompt **before** consuming state, and completes only after explicit user confirmation.
- **Expected Observation**: Zero new cookies written; same-browser iframe popup succeeds seamlessly; cross-browser callback requires explicit confirmation before binding the channel.
- **Evidence Format & Storage Path**: Redacted DevTools Network/Application cookies screenshot + `428` confirmation UI screenshot at `.scratch/postiz-v2.31.0-implementation/evidence/external/post-02-s286-iframe-connect/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending (Optional)`

### 2.3 Real Azure Blob Storage Bucket Leg (`S-M5`)

- **Item**: Verify against the live Azure Blob Storage account/container (`STORAGE_PROVIDER=azure`, `AZURE_CONTAINER=postiz`, `AZURE_BASEPATH=dev`) that `GET /api/public/stream` streams own-container Azure `.mp4` videos (with `Range` `206` support) and rejects foreign-container, sibling-prefix, foreign-account, and external URLs with `400 Invalid video URL`.
- **Ledger `S-ID` / Ticket Ref**: **`S-M5`** / Ticket 08 (local stub `media-stream-guard.test.ts` `7/7` and Chrome `browser.test.ts` `6/6` passed on `568a64294f76`).
- **Required Real Accounts & Environment**: Live deployed Postiz on Azure Blob Storage, a test merchant session with an uploaded `.mp4` video in the Media Library, and negative test URLs for foreign container, `postiz-evil` sibling prefix, foreign account, and external CDN.
- **Steps**:
  1. Request `GET /api/public/stream?url=<URL_ENCODED_OWN_CONTAINER_MP4>` with header `Range: bytes=0-1023`.
  2. Repeat against foreign container, `postiz-evil` sibling prefix, foreign Azure account, and `https://cdn.example.com/clip.mp4`.
- **Expected Observation**: Own-container URL returns `200` / `206` with `content-type: video/mp4`, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox`. All 4 disallowed URLs return **`400 Invalid video URL`**.
- **Evidence Format & Storage Path**: Redacted `curl` transcripts (strip SAS `sig=` / auth tokens) + media preview screenshot at `.scratch/postiz-v2.31.0-implementation/evidence/external/post-03-sm5-azure-stream/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

### 2.4 Live `merchant.connexup-dev.net` Parent-Application Iframe Embed & OAuth Consent (`S-H1`)

- **Item**: Verify live embedding inside `https://merchant.connexup-dev.net`, `/oauth/authorize` consent page rendering, `/delete-account/test-token` CSP continuity, and framing refusal on unrelated origins.
- **Ledger `S-ID` / Ticket Ref**: **`S-H1`** / Ticket 04 (local `anti-framing-headers.test.ts` `16/16`, `next start`, and `postiz-candidate:568a64294f76` nginx smoke passed).
- **Required Real Accounts & Environment**: Deployed Postiz with `FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net"`, real login on `https://merchant.connexup-dev.net`, an active OAuth App `client_id`, and an unrelated external origin test page.
- **Steps**:
  1. Open Postiz embedded inside `https://merchant.connexup-dev.net`, complete SSO, and verify DevTools Console shows zero CSP `frame-ancestors` errors and response headers carry `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net` with no `X-Frame-Options`.
  2. Open `/oauth/authorize?client_id=<id>&response_type=code&redirect_uri=<uri>` both standalone and framed inside `merchant.connexup-dev.net`.
  3. Attempt to iframe `https://postiz.connexup-dev.net/`, `/oauth/authorize?...`, and `/delete-account/test-token` from an unrelated external origin.
- **Expected Observation**: Parent iframe and consent screen render cleanly inside `merchant.connexup-dev.net`; unrelated external origins are blocked by `frame-ancestors` CSP on all three routes (zero `X-Frame-Options` conflict).
- **Evidence Format & Storage Path**: Sanitized screenshots + redacted response headers at `.scratch/postiz-v2.31.0-implementation/evidence/external/post-04-sh1-parent-iframe/`.
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

### 2.5 Unchanged Reference: 8 Prior-Round `v2.26.4` External Items

Per `spec.md` Out of Scope and Wayfinder 10, all **8** prior-round external verification items in [../postiz-v2.26.4-implementation/external-verification.md](../postiz-v2.26.4-implementation/external-verification.md) remain at their **existing status (Open / Unchanged by this round — neither reopened nor closed by local or automated checks here)**:

1. **Item #1** — [Facebook Ordinary-Video AI Disclosure Display](../postiz-v2.26.4-implementation/external-verification.md#1-facebook-ordinary-video-ai-disclosure-display)
2. **Item #2** — [Facebook Reel AI Disclosure Display (Tracked Separately)](../postiz-v2.26.4-implementation/external-verification.md#2-facebook-reel-ai-disclosure-display-tracked-separately)
3. **Item #3** — [Instagram 2207032 Transient-Error Publish Recovery](../postiz-v2.26.4-implementation/external-verification.md#3-instagram-2207032-transient-error-publish-recovery)
4. **Item #4** — [X Article Links & Inline Images Presentation](../postiz-v2.26.4-implementation/external-verification.md#4-x-article-links--inline-images-presentation)
5. **Item #5** — [Telegram Direct Bot Link + QR Pairing Completion](../postiz-v2.26.4-implementation/external-verification.md#5-telegram-direct-bot-link--qr-pairing-completion)
6. **Item #6** — [LinkedIn Plain-Text Comment Rendering](../postiz-v2.26.4-implementation/external-verification.md#6-linkedin-plain-text-comment-rendering)
7. **Item #7** — [Azure Real-Bucket Stored-URL Leg (`S-M5`)](../postiz-v2.26.4-implementation/external-verification.md#7-azure-real-bucket-stored-url-leg-s-m5) *(also tracked for this release in Section 2.3 above)*
8. **Item #8** — [Deployed `merchant.connexup-dev.net` Parent-Application Iframe Embed & OAuth Consent Rendering (`S-H1`)](../postiz-v2.26.4-implementation/external-verification.md#8-deployed-merchantconnexup-devnet-parent-application-iframe-embed--oauth-consent-rendering-s-h1) *(also tracked for this release in Section 2.4 above)*

*(Note: `v2.26.4`'s own pointer to the 3 earlier `v2.26.2` open items in [../postiz-v2.26.2-implementation/handoff.md](../postiz-v2.26.2-implementation/handoff.md#待外部验收) — live Meta authorization, standard-post/Story AI/Location/Collaborators, and Pixel + LeadJourney first-payment attribution — likewise remains unchanged.)*

- **Closure Record (prior-round reference)**: `Status: Referenced unchanged — track closure inside ../postiz-v2.26.4-implementation/external-verification.md`

---

## 3. Non-Gating Supplemental Checks (Recommendations Only)

These checks neither block local code delivery nor gate the `"security resolved"` claim. Record findings optionally under `.scratch/postiz-v2.31.0-implementation/evidence/external/supplemental/`.

### 3.1 Live Link-Preview Fetches & Share-Page (`/p/[id]`) Visual Regression

- **Scope**: Test `GET /api/posts/link-preview` against real external HTTPS pages (with OG title/description/`og:image` and slow/non-HTML targets) and inspect `/p/[id]` shared preview pages across single-post and multi-post threads.
- **What to observe**: Link-preview card overlays post index `0` only, per-post channel headers and browser-channel avatars stay intact, and no layout regression occurs.
- **Owner / Suggested timing**: Operator / QA after rollout.

### 3.2 Live LinkedIn, Facebook & Reddit Publishing Observations

- **Scope**: Publish live test posts covering: (a) LinkedIn `article` link-preview card (with SSRF-safe thumbnail fetch or graceful no-thumbnail fallback), (b) Facebook link-preview card alongside existing AI disclosure/collaborators/location controls, and (c) Reddit media post with `history` scope `media_post_links` note and schemeless URL handling.
- **What to observe**: Expected platform card rendering, accurate `Post.note` tooltip display on the calendar, and clean logs with zero `access_token` leakage.
- **Owner / Suggested timing**: Operator / QA with test social accounts post-deploy.

### 3.3 Production `Organization.autoLinkPreview` Column & Redis `link-preview:*` Cross-Instance Check

- **Scope**: Confirm enabling Global Settings -> **Auto Link Preview** persists `Organization.autoLinkPreview = true` across pod restarts, populates Redis `link-preview:<url>` (1h TTL including `null` misses), and shares cached results across backend replicas/requests. Toggle back to `false` if unintended for the test merchant.
- **Owner / Suggested timing**: Operator post-deploy (leave real merchant orgs at default `false`).

### 3.4 Real R2 / Azure Full-Stack Upload & Stream Smoke

- **Scope**: Upload an `.mp4` and image through the live Azure Media Library (and R2 if used in another environment), confirming direct upload, TIFF preview, credit linkage, and `GET /api/public/stream` playback work end-to-end with zero regression.
- **Owner / Suggested timing**: Operator post-deploy.

### 3.5 Interactive `.scratch/local-ui-mock/` Browser Walkthrough

- **Scope**: Run `.scratch/local-ui-mock/` locally in a browser for visual spot-checks of Collabs, Comments (社交评论), DMs (私信会话), Analytics reauthorization (重新授权) badge placement, calendar `z-[16]` badges + `Post.note` tooltip, and multi-post share preview layout. *(Zero-network automated `smoke.cjs` already passed `Network calls: 0` in Gate 2.)*
- **Owner / Suggested timing**: Maintainer / Designer as desired.
