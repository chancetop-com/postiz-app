# Postiz v2.26.4 Post-Deploy External Verification Checklist

> [!IMPORTANT]
> **Delivery & Claim Gate (Wayfinder Ticket 10)**
> - **Does NOT block code delivery**: All local acceptance gates (`本地门禁层`) passed on `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` and landed on `main` at `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a`. **Code delivery is complete.**
> - **Gates the `"security resolved"` claim**: The **"security resolved"** (**`「2.26.3/2.26.4 安全更新已解决」`**) claim may **ONLY** be used once **ALL 8 items (#1–#8)** below have been executed against real deployed platforms/storage/parent application and explicitly closed as **Pass** by the user post-deployment.
> - **Offline stubs NEVER close an external item**: Local unit/integration stubs, synthetic servers, and mocked provider responses cover the local gate layer only and must never be recorded as closing any item below.
> - **Owner**: User / post-deploy operator (after executing [`deployment.md`](deployment.md)).

---

## Rollout Incident / Affected Window Log (Record Only if Rollback Occurred)

If any deployment rollback (Case 3 in [`deployment.md`](deployment.md)) occurred during verification, record the affected window before re-running items #1–#8:

- `Affected Window (UTC): ________ to ________ | Rollback Case / Reason: ________ | Re-verified on Image/SHA: ________`

---

## 1. Facebook Ordinary-Video AI Disclosure Display

- **Item**: Verify that an ordinary Facebook video post published with **AI disclosure** enabled completes processing wait + linked Page-post `is_ai_generated` edit and displays the AI-generated disclosure label to viewers on Facebook. *(Tracked separately from Facebook Reel #2.)*
- **Ledger `S-ID` / Ticket Ref**: Publishing fidelity (no ledger `S-ID`; Wayfinder 06 Q1 / Ticket 07 — `disposition-ledger.md` Rows `7`, `14`, `15`: `facebook.provider.tsx`, `facebook.dto.ts`, `facebook.provider.ts`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz (`LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a` / `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`) with Meta/Facebook integration configured.
  - A real test **Facebook Page** connected to a test merchant organization.
  - An **independent viewer Facebook account** (not an admin of the test Page) to inspect public rendering.
  - A valid `.mp4` test video in the organization's Media Library.
- **Steps**:
  1. Open Postiz composer for the connected Facebook Page channel and select `post_type: 'video'` (ordinary Video; optionally repeat for a standard `post_type: 'post'` whose first attachment is `.mp4`).
  2. Attach the `.mp4` video, check the **Made with AI** (`facebook_made_with_ai`) AI disclosure checkbox (and optionally pair with collaborators / content location), and schedule/publish now.
  3. Wait up to 7 minutes (`AI_VIDEO_WAIT`) for Facebook video processing and `finalizeVideo` (`GET /{videoId}?fields=post_id` -> `POST /{pagePostId}` with `{ is_ai_generated: true }`) to complete.
  4. Open the published Facebook Page post URL while logged in as the **independent viewer Facebook account** (desktop web and/or Facebook mobile app).
  5. Note the Facebook Page post ID / video ID, Postiz post ID, and verify in Postiz calendar/orchestrator logs that the video was uploaded once and no `Facebook did not add the AI generated label to the post` warning occurred.
- **Expected Observation**:
  - Video publishes once without duplicate uploads.
  - The independent viewer sees Facebook's AI disclosure badge/label displayed on the published ordinary video Page post (and collaborators/location apply in order if selected).
  - If Facebook processing failed or timed out, verify Postiz still completed the video post once (no resend) and logged a warning rather than failing — and do **not** close this item until a real Page post displays the AI label as expected.
- **Evidence Format & Storage Path**:
  - Sanitized viewer screenshot showing the AI disclosure label on the published ordinary video post + text record containing Postiz post ID, Facebook video/Page-post ID, and timestamp (UTC).
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/01-fb-ordinary-video-ai/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 2. Facebook Reel AI Disclosure Display (Tracked Separately)

- **Item**: Verify how Facebook displays the **AI disclosure** label on a **Facebook Reel** published via the existing `/video_reels` finish-time path (`is_ai_generated=true`). *(Tracked separately from ordinary video #1; `spec.md` Out of Scope prohibits preemptively changing Reel to wait-and-edit until live display is verified.)*
- **Ledger `S-ID` / Ticket Ref**: Publishing fidelity (no ledger `S-ID`; Wayfinder 06 Q1 / Ticket 07 — `facebook.provider.ts` Reel path, `facebook.provider.tsx`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz with Meta/Facebook integration configured.
  - A real test **Facebook Page** eligible to publish Facebook Reels.
  - An **independent viewer Facebook account**.
  - A Reel-compatible vertical `.mp4` test video.
- **Steps**:
  1. Open Postiz composer for the connected Facebook Page channel and select `post_type: 'reel'`.
  2. Attach the `.mp4` Reel video and check the **Made with AI** (`facebook_made_with_ai`) checkbox.
  3. Publish the Reel (`POST /{pageId}/video_reels?upload_phase=finish&is_ai_generated=true`).
  4. Open the published Facebook Reel from the **independent viewer Facebook account** (mobile and web).
- **Expected Observation**:
  - Reel publishes cleanly via `/video_reels` and the independent viewer observes the AI disclosure label on the live Reel.
  - *(If Facebook accepts `is_ai_generated=true` on `/video_reels` finish but does NOT display the label to viewers, record the exact missing-display evidence here and open a separate follow-up decision ticket; do not close as Pass until resolved or explicitly accepted by product owner.)*
- **Evidence Format & Storage Path**:
  - Sanitized viewer screenshot of the live Facebook Reel + Reel video ID, Postiz post ID, and observation note (UTC).
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/02-fb-reel-ai/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 3. Instagram 2207032 Transient-Error Publish Recovery

- **Item**: Verify Instagram publishing preserves container-creation parameters across `2207032` (`Failed to create media`) retries and recovers `media_publish` `2207032` responses via status probing without double-posting or fabricating media IDs.
- **Ledger `S-ID` / Ticket Ref**: Publishing fidelity (no ledger `S-ID`; Wayfinder 06 / Ticket 07 — `disposition-ledger.md` Row `16`: `instagram.provider.ts`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz connected to a real **Instagram Professional/Business account** (`instagram` or `instagram-standalone`).
  - Test media assets (single photo/video, multi-item carousel, and Story) plus access to orchestrator logs (`kubectl logs deployment/postiz -n dev`) to inspect Graph API `2207032` occurrences.
- **Steps**:
  1. Publish live Instagram test posts (single post, carousel, and/or Story) with settings populated (`made_with_ai`, `collaborators`, `location`, `audio` / manual Page ID where applicable) and verify normal publication behavior.
  2. Observe real production/staging traffic or triggered Graph API `2207032` (`Failed to create media`) events in orchestrator logs during container creation or `media_publish`.
  3. Whenever a `2207032` occurs, check both:
     - Orchestrator log lines (`Instagram answered media_publish with 2207032...` / retry behavior)
     - The Postiz calendar post status/warning message
     - The target Instagram account's actual feed/Stories (confirming post count and settings).
- **Expected Observation**:
  - On container-creation `Failed to create media`, Postiz retries up to 3 times (5s apart) with identical parameters (`made_with_ai`, `collaborators`, `location`, `audio`, manual Page ID) and publishes once without duplicate items.
  - On `media_publish` returning `2207032`: Postiz never transport-resends `media_publish`; if Instagram actually published the single/carousel item, `igPublishedFailedMediaCreate` recognizes `PUBLISHED` and surfaces Postiz's unconfirmed-without-media-ID warning (no fake receipt ID, no double post), and multi-item Stories skip the published item and finish remaining items; if unpublished, Postiz surfaces the failure cleanly with zero duplicate posts on Instagram.
- **Evidence Format & Storage Path**:
  - Sanitized Instagram post/Story screenshot + Postiz UI status screenshot + redacted orchestrator log snippet showing `2207032` handling and Instagram post/container IDs.
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/03-ig-2207032-recovery/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 4. X Article Links & Inline Images Presentation

- **Item**: Verify an X long-form **Article** (`post_type: 'article'`) preserves clickable links and inline body images end-to-end on X (exempt from `STRIP_LINKS_FROM_X_POSTS` and short-link image-URL rewriting), while ordinary X posts still honor the deployment's `STRIP_LINKS_FROM_X_POSTS` configuration.
- **Ledger `S-ID` / Ticket Ref**: Publishing fidelity (no ledger `S-ID`; Wayfinder 06 / Tickets 08 & 10 — `disposition-ledger.md` Rows `8`, `13`, `17`, `42`, `44`, `48`, `57`: `x.provider.ts`, `posts.service.ts`, `store.ts`, `manage.modal.tsx`, `high.order.provider.tsx`, `strip.html.validation.ts`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz connected to a real **X account with X Articles access** (X Premium / eligible account).
  - At least one image uploaded to Postiz's Azure Media Library (and optionally a cover image).
  - An **independent viewer X account**.
  - Record the current deployment value of `STRIP_LINKS_FROM_X_POSTS` (unset vs `"true"`).
- **Steps**:
  1. In Postiz composer for the X channel, select `post_type: 'article'`, enter an `article_title`, set `article_status: 'published'` (or verify `'draft'` then `'published'`), optionally pick a cover image, and compose an article body containing:
     - At least one inline image inserted from the Media Library (`<img src="...">`)
     - At least one external HTTPS link (including formatted bold/underlined link text)
  2. Confirm composer does not warn/block links as stripped for the article, and publish the X article.
  3. Also publish one ordinary X post (`post_type: 'post'`) containing an HTTPS link to confirm ordinary posts obey `STRIP_LINKS_FROM_X_POSTS` as configured.
  4. View both the published X article and ordinary post from the **independent viewer X account**.
- **Expected Observation**:
  - The live X article renders its title, optional cover, inline image(s) embedded at the expected positions, and intact clickable external link(s) (neither stripped nor broken by short-link rewriting of `<img src>`).
  - Ordinary X posts preserve or strip links strictly according to the deployment's `STRIP_LINKS_FROM_X_POSTS` setting, with formatted links surviving conversion.
- **Evidence Format & Storage Path**:
  - Sanitized viewer screenshots of the live X article (showing inline image + clickable links) and ordinary post + X post/article ID, Postiz post ID, and noted `STRIP_LINKS_FROM_X_POSTS` setting.
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/04-x-article-presentation/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 5. Telegram Direct Bot Link + QR Pairing Completion

- **Item**: Verify adding a Telegram Channel and/or Group using the new **QR code / `Open in Telegram` direct link / exact-username guidance** completes `/connect <word>` pairing in Postiz and delivers a published post.
- **Ledger `S-ID` / Ticket Ref**: Publishing fidelity (no ledger `S-ID`; Wayfinder 06 / Ticket 08 — `disposition-ledger.md` Rows `34`, `56`: `integrations.controller.ts`, `telegram.provider.ts`, `telegram.provider.tsx`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz with `TELEGRAM_TOKEN` configured and bot live on Telegram.
  - A real Telegram user account owning a test **Telegram Channel** and/or **Telegram Group**, with desktop and/or mobile Telegram client.
- **Steps**:
  1. In deployed Postiz, click **Add Channel -> Telegram**.
  2. Confirm the modal renders `Channel` / `Group` tabs, the scannable QR code, the `Open in Telegram` button (`https://t.me/<bot>?startchannel...` / `?startgroup...`), and the exact `@<bot>` username warning tooltip.
  3. Scan the QR code (or click `Open in Telegram`) to add the exact bot as admin of your test Telegram Channel/Group, then click **`I added the bot, continue →`**.
  4. Copy `/connect <word>` and post it in the Telegram Channel/Group (note the 60s wait hint if updates lag).
  5. Confirm the channel appears connected in Postiz for the active organization, then publish a short test message to that Telegram channel.
- **Expected Observation**:
  - `GET /api/integrations/telegram/links` returns the live bot username, Channel/Group direct links, and QR codes.
  - Adding the bot via direct link/QR and sending `/connect <word>` pairs the exact Telegram Channel/Group into the merchant's Postiz organization, and the test message arrives in Telegram.
- **Evidence Format & Storage Path**:
  - Sanitized screenshots of the Telegram add-channel QR/direct-link UI, connected channel card in Postiz, and delivered message inside Telegram + Postiz channel/post IDs.
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/05-telegram-pairing/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 6. LinkedIn Plain-Text Comment Rendering

- **Item**: Verify LinkedIn main post formatting stays intact while follow-up comments (and LinkedIn Page auto-plug comments if used) render on LinkedIn as clean **plain text** without backslash escapes or markup artifacts.
- **Ledger `S-ID` / Ticket Ref**: Publishing fidelity (no ledger `S-ID`; Wayfinder 06 / Ticket 08 — `disposition-ledger.md` Row `55`: `linkedin.provider.ts`, `onlyU` `linkedin.page.provider.ts`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz connected to a real **LinkedIn Personal Profile** (`linkedin`) and/or **LinkedIn Company Page** (`linkedin-page`).
  - An **independent viewer LinkedIn account**.
- **Steps**:
  1. In Postiz composer, select the connected LinkedIn channel.
  2. Enter a main post body and add a **follow-up comment** containing punctuation characters previously affected by escaping (e.g., `Details (see link): https://example.com [notes] #tag`).
  3. Publish the post + comment (and optionally trigger a LinkedIn Page auto-plug comment).
  4. Inspect the published LinkedIn post and comment from the **independent viewer LinkedIn account**.
- **Expected Observation**:
  - Main post renders properly via `fixText`, and the LinkedIn comment displays verbatim plain text (`(see link)`, `[notes]`, URL) with zero stray backslashes (`\(`, `\[`, etc.) or raw HTML tags.
- **Evidence Format & Storage Path**:
  - Sanitized viewer screenshot of the live LinkedIn post and comment + LinkedIn post URL/URN and Postiz post ID.
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/06-linkedin-plain-comments/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 7. Azure Real-Bucket Stored-URL Leg (`S-M5`)

- **Item**: Verify against the live Azure Blob Storage account/container (`STORAGE_PROVIDER=azure`, `AZURE_CONTAINER=postiz`, `AZURE_BASEPATH=dev`) that `GET /api/public/stream` streams own-container Azure `.mp4` videos (direct upload, streaming upload, legacy no-basepath object, SAS variant) and rejects foreign-container, foreign-account, sibling-prefix, and external URLs with `400 Invalid video URL`.
- **Ledger `S-ID` / Ticket Ref**: **`S-M5`** (external Azure real-bucket leg; Wayfinder 07 / Ticket 09 — `security-acceptance-matrix.md`, `azure.storage.ts`, `public.controller.ts`).
- **Required Real Accounts & Environment**:
  - Live deployed Postiz configured with Azure Blob Storage (`AZURE_CONNECTIONURL`, `AZURE_CONTAINER=postiz`, `AZURE_BASEPATH=dev` per `04-postiz.yml`).
  - A merchant session with a newly uploaded Azure `.mp4` in the Media Library (and a legacy pre-basepath blob URL in the same container if present).
  - Test URLs for: (a) foreign container on same Azure storage account, (b) foreign Azure storage account, and (c) external non-Azure `.mp4` URL.
- **Steps**:
  1. Upload a valid `.mp4` video in the live Media Library (producing an own-container blob URL `https://<account>.blob.core.windows.net/postiz/dev/<orgId>/<stem>.mp4`), confirm video thumbnail/frame capture works in UI, and test `GET /api/public/stream`:
     ```bash
     curl -sS -D - -o /dev/null \
       -H "Range: bytes=0-1023" \
       "https://postiz.connexup-dev.net/api/public/stream?url=<URL_ENCODED_OWN_CONTAINER_MP4>"
     ```
     *(Optionally repeat with a SAS query string or `#t=1,10` fragment on the own-container URL, and with any legacy `/postiz/<merchant>/...` blob URL in the same container.)*
  2. Test rejection against foreign-container, sibling-prefix, foreign-account, and external URLs:
     ```bash
     for bad_url in \
       "https://<account>.blob.core.windows.net/other-container/dev/clip.mp4" \
       "https://<account>.blob.core.windows.net/postiz-evil/dev/clip.mp4" \
       "https://otheraccount.blob.core.windows.net/postiz/dev/clip.mp4" \
       "https://cdn.example.com/clip.mp4"; do
       echo "=== $bad_url ==="
       curl -sS -i --get --data-urlencode "url=$bad_url" "https://postiz.connexup-dev.net/api/public/stream"
     done
     ```
- **Expected Observation**:
  - Own-container Azure URL returns **`HTTP/2 200`** (or **`206`** when `Range` is sent) with `content-type: video/mp4`, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox`, and valid video bytes / UI thumbnail frame capture.
  - All 4 disallowed URLs (different container, `postiz-evil` sibling prefix, different Azure account, external URL) return **`HTTP/2 400`** with body **`Invalid video URL`**.
- **Evidence Format & Storage Path**:
  - Redacted `curl` command transcripts (strip any SAS `sig=` / auth headers) + UI media preview screenshot.
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/07-azure-stream-real-bucket/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## 8. Deployed `merchant.connexup-dev.net` Parent-Application Iframe Embed & OAuth Consent Rendering (`S-H1`)

- **Item**: Verify in the live deployed environment (with `FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net"` applied in `fbr-env-project` and pod restarted) that the real parent application `https://merchant.connexup-dev.net` embeds Postiz and `/oauth/authorize` renders cleanly while unrelated cross-site origins are blocked.
- **Ledger `S-ID` / Ticket Ref**: **`S-H1`** (real deployed parent-embed leg; Wayfinder 04 / Ticket 04 — `security-acceptance-matrix.md`, `apps/frontend/src/proxy.ts`, `frame-ancestors.ts`, `04-postiz.yml`).
- **Required Real Accounts & Environment**:
  - Deployed Postiz after executing [`deployment.md`](deployment.md) Step 2 (`kubectl apply` on `04-postiz.yml`) & Step 3/restart.
  - A real merchant login on **`https://merchant.connexup-dev.net`**.
  - An active OAuth App `client_id` configured in Postiz for testing `/oauth/authorize` consent rendering.
  - An unrelated external origin/HTML harness (any origin other than `postiz.connexup-dev.net` and `merchant.connexup-dev.net`) to confirm cross-site framing refusal.
- **Steps**:
  1. Log in to **`https://merchant.connexup-dev.net`** with a real merchant account and open the embedded Postiz iframe view.
  2. In Browser DevTools (Network & Console), verify SSO completes (`POST /api/auth/sso`), Postiz UI renders and navigates normally inside the iframe, and document responses carry `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net` with zero `X-Frame-Options` header and zero CSP errors.
  3. Open `/oauth/authorize?client_id=<test_client_id>&response_type=code&redirect_uri=<registered_uri>` same-origin and framed from `https://merchant.connexup-dev.net` to confirm the OAuth consent page renders cleanly (app name/logo path, Authorize/Deny controls).
  4. From an unrelated origin, attempt to embed `https://postiz.connexup-dev.net/`, `https://postiz.connexup-dev.net/oauth/authorize?...`, and `https://postiz.connexup-dev.net/modal/dark/all` in an `<iframe>`.
- **Expected Observation**:
  - `https://merchant.connexup-dev.net` embeds Postiz cleanly end-to-end (merchant SSO + dashboard + `/oauth/authorize` consent page render with zero framing blocks).
  - Unrelated cross-site origins are blocked by the browser on `/`, `/oauth/authorize`, and `/modal/dark/all` with a `frame-ancestors` CSP violation in DevTools Console (and no `X-Frame-Options` conflict or `docs.postiz.com` exception).
- **Evidence Format & Storage Path**:
  - Sanitized screenshots (working parent-app embed, working `/oauth/authorize` consent screen, DevTools CSP refusal on unrelated origin) + redacted response headers.
  - Store at: `.scratch/postiz-v2.26.4-implementation/evidence/external/08-parent-iframe-oauth/`
- **Closure Record**: `Acceptor: ________ | Date: ________ | Conclusion: Pending`

---

## Prior-Round External Verification Items (`v2.26.2`) — Unchanged Status Pointer

Per Wayfinder Ticket 10 and `spec.md` Out of Scope, the prior-round external acceptance items recorded in [`../postiz-v2.26.2-implementation/handoff.md`](../postiz-v2.26.2-implementation/handoff.md#待外部验收) remain at their **existing status (Open / Unclosed by this v2.26.4 round)** — neither reopened nor closed by any local or external check in this round:

1. **Live Meta authorization (`Meta 真实授权`)**: Live Facebook Page selection & same-channel reconnect back to the initiating organization.
2. **Standard-post & Story AI Disclosure / Location / Collaborators (`AI Disclosure、Location 与协作者`)**: Viewer verification on Facebook/Instagram standard posts and Stories *(this round's Items #1 and #2 separately cover v2.26.4's Facebook ordinary-video wait-and-edit path and Reel AI display without closing v2.26.2's broader checklist)*.
3. **Pixel & first-payment attribution (`像素与首付归因`)**: Live Meta/X/LinkedIn pixel event receipts and LeadJourney `WonClient` conversion receipt for a first positive-amount test payment.
