-- Extends the synthetic v2.26.1/v2.26.2 fixture with representative v2.26.4 User cohorts
-- (unactivated LOCAL, GOOGLE OAuth, soft-deleted LOCAL) in addition to GENERIC SSO and active LOCAL.
BEGIN;
INSERT INTO "User" (id, email, password, "providerName", name, "lastName", "isSuperAdmin", bio, audience, "pictureId", "providerId", timezone, "timezoneName", "createdAt", "updatedAt", "lastReadNotifications", "inviteId", activated, account, "connectedAccount", "lastOnline", ip, agent, "deletedAt", "sendSuccessEmails", "sendFailureEmails", "sendStreakEmails")
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000004', 'unactivated@example.invalid', '$2b$10$synthetic.hash.not.a.real.credential', 'LOCAL', 'Uma', 'Unactivated', false, NULL, 0, NULL, NULL, 0, 'UTC', '2026-01-12 09:00:00', '2026-01-12 09:00:00', '2026-01-12 09:00:00', NULL, false, NULL, false, '2026-01-12 09:00:00', NULL, NULL, NULL, false, true, false),
  ('aaaaaaaa-0000-4000-8000-000000000005', 'oauth-google@example.invalid', NULL, 'GOOGLE', 'Gabe', 'OAuth', false, NULL, 0, NULL, 'google-sub-5', 0, 'UTC', '2026-01-14 09:00:00', '2026-01-14 09:00:00', '2026-01-14 09:00:00', NULL, true, NULL, false, '2026-01-14 09:00:00', NULL, NULL, NULL, true, false, true),
  ('aaaaaaaa-0000-4000-8000-000000000006', 'deleted_user@example.invalid', '$2b$10$synthetic.hash.not.a.real.credential', 'LOCAL', 'Dan', 'Deleted', false, NULL, 0, NULL, NULL, 0, 'UTC', '2026-01-10 09:00:00', '2026-01-15 10:00:00', '2026-01-10 09:00:00', NULL, true, NULL, false, '2026-01-10 09:00:00', NULL, NULL, '2026-01-15 10:00:00', true, true, true);

INSERT INTO "Credits" (id, "organizationId", credits, type, "createdAt", "updatedAt") VALUES
 ('credit-image-acme','11111111-1111-4111-8111-111111111111', 1, 'ai_images', '2026-01-10', '2026-01-10'),
 ('credit-video-acme','11111111-1111-4111-8111-111111111111', 4, 'ai_videos', '2026-02-14', '2026-02-14'),
 ('credit-image-beta','22222222-2222-4222-8222-222222222222', 2, 'ai_images', '2026-02-15', '2026-02-15');
INSERT INTO "AcceptedOrganizationInvite" ("userId", "inviteId", "organizationId") VALUES
 ('aaaaaaaa-0000-4000-8000-000000000001','historical-beta-invite','22222222-2222-4222-8222-222222222222');
INSERT INTO "FirstPaymentConversion" ("subscriptionId", destination, "invoiceId", "attemptId", "completedAt") VALUES
 ('sub_synth_acme','facebook','invoice-synthetic-1','attempt-synthetic-1','2026-01-10');
INSERT INTO "Automation" (id, "organizationId", name, platform, data, channels, "updatedAt") VALUES
 ('automation-acme','11111111-1111-4111-8111-111111111111','Legacy reply','facebook',
  '{"trigger":{"match":"all","keywords":[]},"reply":["thanks"]}', ARRAY['eeeeeeee-0000-4000-8000-000000000001'], '2026-02-14');
INSERT INTO "AutomationRun" (id, "organizationId", "automationId", "integrationId", platform, "accountId",
 "postId", "releaseId", "eventId", "senderId", text, "dispatchingAction", "quotaReservedAt", "updatedAt") VALUES
 ('run-acme','11111111-1111-4111-8111-111111111111','automation-acme','eeeeeeee-0000-4000-8000-000000000001',
  'facebook','fb-page-1001','ffffffff-0000-4000-8000-000000000001','release-synthetic','event-synthetic',
  'sender-synthetic','test comment','reply','2026-02-14','2026-02-14');
INSERT INTO "AutomationOptOut" (id, platform, "accountId", "senderId") VALUES
 ('optout-synthetic','facebook','fb-page-1001','another-synthetic-sender');
UPDATE "Integration" SET scopes='pages_manage_posts' WHERE id='eeeeeeee-0000-4000-8000-000000000001';
UPDATE "Post" SET "automationId"='automation-acme' WHERE id='ffffffff-0000-4000-8000-000000000001';
COMMIT;
