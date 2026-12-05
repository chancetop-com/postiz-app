-- Synthetic pre-upgrade data for Postiz v2.26.1 Ticket 02 fixtures.
-- Baseline schema: M at 8ee3daf4 (identical to 2.26.1 pre-merge schema).
--
-- Everything here is synthetic/anonymized (.invalid domains, fake tokens/IDs).
-- Covers:
--   1. Multi-org (Acme Retail + Beta Studio) with merchant SSO & standard users
--   2. Legacy channels: Facebook Page, Instagram via FB, Standalone IG,
--      YouTube pending-selection (inBetweenSteps=true), LinkedIn pages, X,
--      Mastodon, TikTok, and SAU browser channels
--   3. Azure media (image + narrated slide video), local/legacy media, deleted media
--   4. Drafts, recurring QUEUE (intervalInDays=7) + delayed comment, IG Story with
--      saved is_ai_generated=true, sleeping V101/V112, and SAU occurrences
--      (pending/pre-downloaded, publishing/handed-off, unknown/awaiting-platform,
--      needs_review, published)
--   5. Multi-org notifications and error rows

BEGIN;

INSERT INTO "Organization" (id, name, description, "apiKey", "paymentId", "streakSince", "createdAt", "updatedAt", "allowTrial", "isTrailing", shortlink)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'Acme Retail', 'synthetic merchant org 1', 'synth-api-key-acme', 'cus_synth_acme', '2025-03-01 08:00:00', '2024-11-02 09:00:00', '2026-03-01 12:00:00', true, false, 'ASK'),
  ('22222222-2222-4222-8222-222222222222', 'Beta Studio', 'synthetic merchant org 2', 'synth-api-key-beta', NULL, NULL, '2025-01-15 10:30:00', '2026-02-20 18:45:00', false, false, 'ASK');

INSERT INTO "User" (id, email, password, "providerName", name, "lastName", "isSuperAdmin", bio, audience, "pictureId", "providerId", timezone, "timezoneName", "createdAt", "updatedAt", "lastReadNotifications", "inviteId", activated, account, "connectedAccount", "lastOnline", ip, agent, "sendSuccessEmails", "sendFailureEmails", "sendStreakEmails")
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'merchant-1001@sso.merchant', NULL, 'GENERIC', 'Alice', 'Merchant', false, 'merchant shared account 1', 12, NULL, 'merchant-1001', 480, 'Asia/Shanghai', '2024-11-02 09:05:00', '2026-03-01 12:05:00', '2026-02-28 07:00:00', NULL, true, 'merchant-1001', true, '2026-03-01 11:59:00', '203.0.113.10', NULL, true, true, true),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'bob@example.invalid', '$2b$10$synthetic.hash.not.a.real.credential', 'LOCAL', 'Bob', 'Studio', false, NULL, 0, NULL, NULL, -300, 'America/New_York', '2025-01-15 10:35:00', '2026-02-01 09:00:00', '2026-02-01 09:00:00', NULL, true, NULL, false, '2026-02-01 08:59:00', NULL, NULL, true, true, false),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'carol@example.invalid', NULL, 'GENERIC', 'Carol', 'Operator', false, NULL, 0, NULL, 'merchant-1002', 60, 'Europe/London', '2025-02-02 14:00:00', '2026-02-02 14:00:00', '2026-02-02 14:00:00', NULL, true, 'merchant-1002', false, '2026-02-02 14:00:00', NULL, NULL, true, true, true);

INSERT INTO "UserOrganization" (id, "userId", "organizationId", disabled, role, "createdAt", "updatedAt")
VALUES
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', false, 'SUPERADMIN', '2024-11-02 09:00:00', '2024-11-02 09:00:00'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', false, 'ADMIN', '2025-01-20 11:00:00', '2025-01-20 11:00:00'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', false, 'SUPERADMIN', '2025-01-15 10:40:00', '2025-01-15 10:40:00'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', true, 'USER', '2025-02-02 14:05:00', '2025-02-02 14:05:00');

INSERT INTO "Subscription" (id, "organizationId", "subscriptionTier", identifier, "cancelAt", period, "totalChannels", "isLifetime", "createdAt", "updatedAt", "deletedAt")
VALUES
  ('dddddddd-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'PRO', 'sub_synth_acme', NULL, 'MONTHLY', 15, false, '2024-11-02 09:10:00', '2026-02-01 00:00:00', NULL),
  ('dddddddd-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'STANDARD', 'sub_synth_beta', '2027-01-01 00:00:00', 'YEARLY', 5, false, '2025-01-15 10:45:00', '2026-01-20 18:45:00', NULL);

-- SAU Browser Publishing bindings for Org 1
INSERT INTO "BrowserPublishingMerchant" ("organizationId", "merchantId", enabled)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'merchant-1001', true);

INSERT INTO "BrowserProfileBinding" (id, "organizationId", provider, "profileId", name, active)
VALUES
  ('77777777-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'bitbrowser', 'sau-prof-tt-1', 'Acme SAU TikTok Desktop', true),
  ('77777777-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'adspower', 'sau-prof-ig-1', 'Acme SAU IG Desktop', true);

-- Azure Blob media, narrated slide video, local/legacy upload, and soft-deleted media
INSERT INTO "Media" (id, name, "originalName", path, "organizationId", "createdAt", "updatedAt", "deletedAt", "fileSize", type, thumbnail, alt, "thumbnailTimestamp", status)
VALUES
  ('cccccccc-0000-4000-8000-000000000001', 'hero-banner.png', 'Hero Banner.PNG', 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png', '11111111-1111-4111-8111-111111111111', '2025-01-10 08:00:00', '2025-01-10 08:00:00', NULL, 245760, 'image', 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.thumb.png', 'Acme spring hero banner', NULL, 'ready'),
  ('cccccccc-0000-4000-8000-000000000002', 'narrated-slides.mp4', 'Narrated Slides.mp4', 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.mp4', '11111111-1111-4111-8111-111111111111', '2025-02-14 09:30:00', '2025-02-14 09:35:00', NULL, 4194304, 'video', 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.thumb.jpg', 'Pre-upgrade narrated slide video', 1500, 'ready'),
  ('cccccccc-0000-4000-8000-000000000003', 'beta-promo.png', 'Beta Promo.png', 'https://synthblob.blob.core.windows.net/postiz/22222222-2222-4222-8222-222222222222/2025/03/beta-promo.png', '22222222-2222-4222-8222-222222222222', '2025-03-01 10:00:00', '2025-03-01 10:00:00', NULL, 131072, 'image', NULL, 'Beta studio promo', NULL, 'ready'),
  ('cccccccc-0000-4000-8000-000000000004', 'sau-reel.mp4', 'SAU Reel.mp4', 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4', '11111111-1111-4111-8111-111111111111', '2026-02-15 11:00:00', '2026-02-15 11:00:00', NULL, 2097152, 'video', 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.thumb.jpg', 'SAU pre-download reel', 500, 'ready'),
  ('cccccccc-0000-4000-8000-000000000005', 'deleted-draft.png', NULL, 'https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/04/deleted-draft.png', '11111111-1111-4111-8111-111111111111', '2025-04-01 09:00:00', '2025-04-02 09:00:00', '2025-04-02 09:00:00', 2048, 'image', NULL, NULL, NULL, 'ready');

-- Legacy channels across both orgs:
--   - Facebook Page (facebook)
--   - Instagram via Facebook Login (instagram)
--   - Instagram Standalone (instagram-standalone)
--   - YouTube pending-selection (inBetweenSteps = true)
--   - LinkedIn Pages, X, Mastodon, TikTok, SAU browser channels
-- Note: pre-upgrade Integration has no `scopes` column yet (v2.26.1 adds nullable `scopes`).
INSERT INTO "Integration" (id, "internalId", "organizationId", name, picture, "browserBindingId", "providerIdentifier", type, token, disabled, "tokenExpiration", "refreshToken", profile, "deletedAt", "createdAt", "updatedAt", "inBetweenSteps", "refreshNeeded", "postingTimes", "customInstanceDetails", "customerId", "rootInternalId", "additionalSettings")
VALUES
  ('eeeeeeee-0000-4000-8000-000000000001', 'fb-page-1001', '11111111-1111-4111-8111-111111111111', 'Acme Facebook Page', 'https://cdn.example.invalid/fb.png', NULL, 'facebook', 'social', 'enc:v1:synth-fb-page-token-acme', false, '2026-12-01 00:00:00', NULL, '{"id":"fb-page-1001","name":"Acme Facebook Page"}', NULL, '2024-11-03 09:00:00', '2026-02-01 09:00:00', false, false, '[{"time":120},{"time":400}]', NULL, NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'ig-fb-1002', '11111111-1111-4111-8111-111111111111', 'Acme IG via FB', 'https://cdn.example.invalid/igfb.png', NULL, 'instagram', 'social', 'enc:v1:synth-ig-fb-token-acme', false, '2026-12-01 00:00:00', NULL, '{"id":"ig-fb-1002","name":"acme.ig.fb","pageId":"fb-page-1001"}', NULL, '2024-11-03 09:05:00', '2026-02-01 09:05:00', false, false, '[{"time":120},{"time":400}]', NULL, NULL, 'fb-page-1001', '[]'),
  ('eeeeeeee-0000-4000-8000-000000000003', 'ig-standalone-1003', '11111111-1111-4111-8111-111111111111', 'Acme IG Standalone', 'https://cdn.example.invalid/igsa.png', NULL, 'instagram-standalone', 'social', 'enc:v1:synth-ig-standalone-token-acme', false, '2026-11-15 00:00:00', NULL, '{"id":"ig-standalone-1003","name":"acme.standalone"}', NULL, '2025-01-10 09:00:00', '2026-02-10 09:00:00', false, false, '[{"time":120}]', NULL, NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000004', 'yt-pending-1004', '11111111-1111-4111-8111-111111111111', 'Pending YouTube Selection', NULL, NULL, 'youtube', 'social', 'enc:v1:synth-yt-pending-token', false, '2026-09-01 00:00:00', 'enc:v1:synth-yt-pending-refresh', '{"id":"yt-pending-1004","name":"Pending YouTube Selection"}', NULL, '2025-06-01 10:00:00', '2025-06-01 10:00:00', true, false, '[{"time":120}]', NULL, NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000005', 'mastodon:masto.example.invalid:1005', '11111111-1111-4111-8111-111111111111', 'Acme Mastodon', NULL, NULL, 'mastodon', 'social', 'enc:v1:synth-masto-token', false, NULL, NULL, '{"id":"1005","name":"@acme@masto.example.invalid"}', NULL, '2025-02-01 09:00:00', '2026-02-01 09:00:00', false, false, '[{"time":120}]', '{"url":"https://masto.example.invalid"}', NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000006', 'browser:beeeeeee-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', 'Acme SAU TikTok', NULL, '77777777-0000-4000-8000-000000000001', 'browser-tiktok', 'social', '', false, NULL, NULL, NULL, NULL, '2026-01-10 09:00:00', '2026-02-15 09:00:00', false, false, '[{"time":120}]', NULL, NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000007', 'browser:beeeeeee-0000-4000-8000-000000000007', '11111111-1111-4111-8111-111111111111', 'Acme SAU Instagram', NULL, '77777777-0000-4000-8000-000000000002', 'browser-instagram', 'social', '', false, NULL, NULL, NULL, NULL, '2026-01-10 09:05:00', '2026-02-15 09:05:00', false, false, '[{"time":120}]', NULL, NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000008', 'x-2001', '22222222-2222-4222-8222-222222222222', 'Beta on X', NULL, NULL, 'x', 'social', 'enc:v1:synth-x-token-beta', false, NULL, NULL, '{"id":"2001","name":"BetaStudio"}', NULL, '2025-01-16 09:00:00', '2026-01-16 09:00:00', false, false, '[{"time":120}]', NULL, NULL, NULL, '[]'),
  ('eeeeeeee-0000-4000-8000-000000000009', 'fb-page-2002', '22222222-2222-4222-8222-222222222222', 'Beta Facebook Page', NULL, NULL, 'facebook', 'social', 'enc:v1:synth-fb-page-token-beta', false, '2026-12-01 00:00:00', NULL, '{"id":"fb-page-2002","name":"Beta Facebook Page"}', NULL, '2025-01-20 09:00:00', '2026-01-20 09:00:00', false, true, '[{"time":120}]', NULL, NULL, NULL, '[]');

-- Posts:
--   001: Published FB Page post referencing Azure hero-banner.png
--   002: Draft post referencing Azure narrated-slides.mp4
--   003: Recurring QUEUE post (intervalInDays = 7) referencing Azure hero-banner.png
--   004: Delayed comment child of 003
--   005: Scheduled IG Story QUEUE post with saved is_ai_generated=true (sleeping)
--   006: Scheduled Mastodon QUEUE post (awaiting-platform / V112 pending)
--   007: Scheduled YouTube post attached to pending-selection channel (004)
--   008: SAU Pre-downloaded post (occurrence status=pending, prepareAt set)
--   009: SAU Handed-off post (occurrence status=publishing, browserLocked=true)
--   010: SAU Awaiting-platform post (occurrence status=unknown, resultDeadlineAt set)
--   011: SAU Needs-review post (occurrence status=needs_review, browserLocked=true)
--   012: SAU Published post (occurrence status=published)
--   013: Beta Studio (Org 2) published post referencing beta-promo.png
--   014: Soft-deleted post
INSERT INTO "Post" (id, state, "publishDate", "organizationId", "integrationId", content, delay, "group", title, description, "parentPostId", "releaseId", "releaseURL", settings, image, "submittedForOrderId", "submittedForOrganizationId", "approvedSubmitForOrder", "lastMessageId", "intervalInDays", error, "createdAt", "updatedAt", "deletedAt", "browserWorkflowId", "browserDueAt", "browserClaimDeadlineAt", "browserImmediate", "browserLocked")
VALUES
  ('ffffffff-0000-4000-8000-000000000001', 'PUBLISHED', '2026-02-10 09:30:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'Acme spring launch on Facebook', 0, 'grp-fb-launch', 'Spring Launch', 'published fb post', NULL, 'fb_rel_1001', 'https://facebook.example.invalid/acme/posts/1001', '{"__type":"facebook","image":[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]}', '[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-01 10:00:00', '2026-02-10 09:30:05', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000002', 'DRAFT', '2026-06-01 10:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'Draft referencing pre-upgrade narrated slide video', 0, 'grp-narrated-draft', 'Narrated Slide Draft', NULL, NULL, NULL, NULL, '{"__type":"facebook"}', '[{"id":"cccccccc-0000-4000-8000-000000000002","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.mp4","thumbnail":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.thumb.jpg"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-15 08:00:00', '2026-02-15 08:00:00', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000003', 'QUEUE', '2026-12-10 14:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'Weekly recurring promo with Azure image', 0, 'grp-recurring', 'Weekly Promo', NULL, NULL, NULL, NULL, '{"__type":"facebook"}', '[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]', NULL, NULL, 'NO', NULL, 7, NULL, '2026-02-20 09:00:00', '2026-02-20 09:00:00', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000004', 'QUEUE', '2026-12-10 14:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'Delayed follow-up comment on weekly promo', 5, 'grp-recurring', NULL, NULL, 'ffffffff-0000-4000-8000-000000000003', NULL, NULL, '{"__type":"facebook"}', NULL, NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-20 09:01:00', '2026-02-20 09:01:00', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000005', 'QUEUE', '2026-12-12 09:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000002', 'Legacy IG Story with AI disclosure', 0, 'grp-ig-story', NULL, NULL, NULL, NULL, NULL, '{"__type":"instagram","post_type":"story","is_ai_generated":true}', '[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-22 10:00:00', '2026-02-22 10:00:00', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000006', 'QUEUE', '2026-12-04 06:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000005', 'Mastodon post awaiting platform media/publish', 0, 'grp-masto', NULL, NULL, NULL, NULL, NULL, '{"__type":"mastodon"}', '[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-25 11:00:00', '2026-02-25 11:00:00', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000007', 'QUEUE', '2026-12-15 16:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000004', 'Scheduled post on pending YouTube channel', 0, 'grp-yt-pending', 'YT Pending Test', NULL, NULL, NULL, NULL, '{"__type":"youtube","title":"YT Pending Test","type":"public"}', '[{"id":"cccccccc-0000-4000-8000-000000000002","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.mp4"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-26 12:00:00', '2026-02-26 12:00:00', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000008', 'QUEUE', '2026-12-04 07:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000006', 'SAU pre-downloaded TikTok video', 0, 'grp-sau-predl', NULL, NULL, NULL, NULL, NULL, '{"__type":"browser-tiktok"}', '[{"id":"cccccccc-0000-4000-8000-000000000004","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-27 09:00:00', '2026-02-27 09:00:00', NULL, 'post_aaaaaaaa-1111-4111-8111-000000000008', '2026-12-04 07:00:00', '2026-12-04 07:30:00', false, false),
  ('ffffffff-0000-4000-8000-000000000009', 'QUEUE', '2026-12-04 06:10:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000006', 'SAU handed-off TikTok video (locked)', 0, 'grp-sau-handoff', NULL, NULL, NULL, NULL, NULL, '{"__type":"browser-tiktok"}', '[{"id":"cccccccc-0000-4000-8000-000000000004","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-27 09:05:00', '2026-02-27 09:05:00', NULL, 'post_aaaaaaaa-1111-4111-8111-000000000009', '2026-12-04 06:10:00', '2026-12-04 06:40:00', false, true),
  ('ffffffff-0000-4000-8000-000000000010', 'QUEUE', '2026-12-04 05:30:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000007', 'SAU awaiting platform receipt (unknown)', 0, 'grp-sau-awaiting', NULL, NULL, NULL, NULL, NULL, '{"__type":"browser-instagram"}', '[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-27 09:10:00', '2026-02-27 09:10:00', NULL, 'post_aaaaaaaa-1111-4111-8111-000000000010', '2026-12-04 05:30:00', '2026-12-04 06:00:00', false, true),
  ('ffffffff-0000-4000-8000-000000000011', 'ERROR', '2026-03-01 08:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000007', 'SAU needs review after overdue result', 0, 'grp-sau-review', NULL, NULL, NULL, NULL, NULL, '{"__type":"browser-instagram"}', '[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]', NULL, NULL, 'NO', NULL, NULL, 'Result confirmation overdue; review required', '2026-02-28 08:00:00', '2026-03-01 09:00:00', NULL, 'post_aaaaaaaa-1111-4111-8111-000000000011', '2026-03-01 08:00:00', '2026-03-01 08:30:00', false, true),
  ('ffffffff-0000-4000-8000-000000000012', 'PUBLISHED', '2026-02-18 12:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000006', 'SAU published post', 0, 'grp-sau-pub', NULL, NULL, NULL, 'sau-tt-rel-12', 'https://tiktok.example.invalid/@acme/video/12', '{"__type":"browser-tiktok"}', '[{"id":"cccccccc-0000-4000-8000-000000000004","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-18 11:00:00', '2026-02-18 12:02:00', NULL, 'post_aaaaaaaa-1111-4111-8111-000000000012', '2026-02-18 12:00:00', '2026-02-18 12:30:00', false, false),
  ('ffffffff-0000-4000-8000-000000000013', 'PUBLISHED', '2026-02-20 15:00:00', '22222222-2222-4222-8222-222222222222', 'eeeeeeee-0000-4000-8000-000000000008', 'Beta Studio announcement on X', 0, 'grp-beta-x', NULL, NULL, NULL, 'x-rel-2001', 'https://x.example.invalid/BetaStudio/status/2001', '{"__type":"x"}', '[{"id":"cccccccc-0000-4000-8000-000000000003","path":"https://synthblob.blob.core.windows.net/postiz/22222222-2222-4222-8222-222222222222/2025/03/beta-promo.png"}]', NULL, NULL, 'NO', NULL, NULL, NULL, '2026-02-20 14:00:00', '2026-02-20 15:00:05', NULL, NULL, NULL, NULL, false, false),
  ('ffffffff-0000-4000-8000-000000000014', 'PUBLISHED', '2026-01-05 10:00:00', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'Soft-deleted historical post', 0, 'grp-deleted', NULL, NULL, NULL, 'fb_rel_deleted', 'https://facebook.example.invalid/acme/posts/999', NULL, NULL, NULL, NULL, 'NO', NULL, NULL, NULL, '2026-01-05 09:00:00', '2026-01-06 09:00:00', '2026-01-06 09:00:00', NULL, NULL, NULL, false, false);

-- BrowserPostOccurrence rows for SAU posts 008-012
INSERT INTO "BrowserPostOccurrence" ("workflowId", "postId", "dueAt", status, "startedAt", "settledAt", "nextWorkflowId", "resultDeadlineAt", "revocationPending", "reviewRequiredAt", "reviewReason", "reviewEmailPending", "reviewerId", "reviewedAt", reason, "releaseId", url, note, timing)
VALUES
  ('post_aaaaaaaa-1111-4111-8111-000000000008', 'ffffffff-0000-4000-8000-000000000008', '2026-12-04 07:00:00', 'pending', NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pre-downloaded before upload lock', '{"prepareAt":"2026-12-04T06:30:00.000Z","uploadAt":"2026-12-04T06:50:00.000Z","publishSeconds":1800,"heartbeatSeconds":180,"querySeconds":120,"queryRounds":90,"queryWaitSeconds":20}'),
  ('post_aaaaaaaa-1111-4111-8111-000000000009', 'ffffffff-0000-4000-8000-000000000009', '2026-12-04 06:10:00', 'publishing', '2026-12-04 06:00:15', NULL, NULL, '2026-12-04 06:40:00', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'handed off to desktop runner', '{"prepareAt":"2026-12-04T05:40:00.000Z","uploadAt":"2026-12-04T06:00:00.000Z","publishSeconds":1800,"heartbeatSeconds":180,"querySeconds":120,"queryRounds":90,"queryWaitSeconds":20}'),
  ('post_aaaaaaaa-1111-4111-8111-000000000010', 'ffffffff-0000-4000-8000-000000000010', '2026-12-04 05:30:00', 'unknown', '2026-12-04 05:20:10', NULL, NULL, '2026-12-04 06:10:00', true, NULL, NULL, NULL, NULL, NULL, 'awaiting platform receipt after handoff', NULL, NULL, NULL, '{"prepareAt":null,"uploadAt":"2026-12-04T05:30:00.000Z","publishSeconds":1800,"heartbeatSeconds":180,"querySeconds":120,"queryRounds":90,"queryWaitSeconds":20}'),
  ('post_aaaaaaaa-1111-4111-8111-000000000011', 'ffffffff-0000-4000-8000-000000000011', '2026-03-01 08:00:00', 'needs_review', '2026-03-01 08:00:12', NULL, NULL, '2026-03-01 08:30:00', true, '2026-03-01 08:35:00', 'Result confirmation overdue; review required', 'merchant-1001@sso.merchant', NULL, NULL, 'Result confirmation overdue; review required', NULL, NULL, NULL, '{"prepareAt":null,"uploadAt":"2026-03-01T08:00:00.000Z","publishSeconds":1800,"heartbeatSeconds":180,"querySeconds":120,"queryRounds":90,"queryWaitSeconds":20}'),
  ('post_aaaaaaaa-1111-4111-8111-000000000012', 'ffffffff-0000-4000-8000-000000000012', '2026-02-18 12:00:00', 'published', '2026-02-18 12:00:05', '2026-02-18 12:02:00', NULL, '2026-02-18 12:30:00', false, NULL, NULL, NULL, NULL, NULL, NULL, 'sau-tt-rel-12', 'https://tiktok.example.invalid/@acme/video/12', NULL, '{"prepareAt":null,"uploadAt":"2026-02-18T12:00:00.000Z","publishSeconds":1800,"heartbeatSeconds":180,"querySeconds":120,"queryRounds":90,"queryWaitSeconds":20}');

INSERT INTO "BrowserPublicationDelivery" ("workflowId", "organizationId", payload)
VALUES
  ('post_aaaaaaaa-1111-4111-8111-000000000012', '11111111-1111-4111-8111-111111111111', '{"postId":"ffffffff-0000-4000-8000-000000000012","releaseId":"sau-tt-rel-12","url":"https://tiktok.example.invalid/@acme/video/12"}');

INSERT INTO "Notifications" (id, "organizationId", content, link, "createdAt", "updatedAt", "deletedAt")
VALUES
  ('b1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'Your post has been published on Acme Facebook Page', '/launches', '2026-02-10 09:30:06', '2026-02-10 09:30:06', NULL),
  ('b1111111-1111-4111-8111-111111111112', '11111111-1111-4111-8111-111111111111', 'SAU publication requires review (Acme SAU Instagram)', '/launches', '2026-03-01 08:35:05', '2026-03-01 08:35:05', NULL),
  ('b1111111-1111-4111-8111-111111111113', '22222222-2222-4222-8222-222222222222', 'Your post has been published on Beta on X', '/launches', '2026-02-20 15:00:06', '2026-02-20 15:00:06', NULL),
  ('b1111111-1111-4111-8111-111111111114', '22222222-2222-4222-8222-222222222222', 'Deleted historical notification', NULL, '2026-01-01 00:00:00', '2026-01-02 00:00:00', '2026-01-02 00:00:00');

INSERT INTO "Errors" (id, message, platform, "organizationId", "createdAt", "updatedAt", "postId", body)
VALUES
  ('c1111111-1111-4111-8111-111111111111', 'Result confirmation overdue; review required', 'browser-instagram', '11111111-1111-4111-8111-111111111111', '2026-03-01 08:35:00', '2026-03-01 08:35:00', 'ffffffff-0000-4000-8000-000000000011', '{"workflowId":"post_aaaaaaaa-1111-4111-8111-000000000011","status":"needs_review"}');

COMMIT;
