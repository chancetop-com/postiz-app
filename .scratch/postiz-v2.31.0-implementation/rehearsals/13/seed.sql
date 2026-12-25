-- Extends the synthetic v2.26.1/v2.26.4 fixture with v2.31.0 baseline tables:
-- DirectConversation, DirectMessage, SocialCommentArchive, SocialCommentPost,
-- SocialComment, SocialCommentCheckpoint, SocialMention, SocialMentionResponse,
-- plus User cohorts (sendInfoEmails/sessionsValidAfter) and AutomationRun.
BEGIN;

INSERT INTO "User" (id, email, password, "providerName", name, "lastName", "isSuperAdmin", bio, audience, "pictureId", "providerId", timezone, "timezoneName", "createdAt", "updatedAt", "lastReadNotifications", "inviteId", activated, account, "connectedAccount", "lastOnline", ip, agent, "deletedAt", "sendSuccessEmails", "sendFailureEmails", "sendStreakEmails", "sendInfoEmails", "sessionsValidAfter")
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000004', 'unactivated@example.invalid', '$2b$10$synthetic.hash.not.a.real.credential', 'LOCAL', 'Uma', 'Unactivated', false, NULL, 0, NULL, NULL, 0, 'UTC', '2026-01-12 09:00:00', '2026-01-12 09:00:00', '2026-01-12 09:00:00', NULL, false, NULL, false, '2026-01-12 09:00:00', NULL, NULL, NULL, false, true, false, true, NULL),
  ('aaaaaaaa-0000-4000-8000-000000000005', 'oauth-google@example.invalid', NULL, 'GOOGLE', 'Gabe', 'OAuth', false, NULL, 0, NULL, 'google-sub-5', 0, 'UTC', '2026-01-14 09:00:00', '2026-01-14 09:00:00', '2026-01-14 09:00:00', NULL, true, NULL, false, '2026-01-14 09:00:00', NULL, NULL, NULL, true, false, true, false, '2026-02-01 00:00:00'),
  ('aaaaaaaa-0000-4000-8000-000000000006', 'deleted_user@example.invalid', '$2b$10$synthetic.hash.not.a.real.credential', 'LOCAL', 'Dan', 'Deleted', false, NULL, 0, NULL, NULL, 0, 'UTC', '2026-01-10 09:00:00', '2026-01-15 10:00:00', '2026-01-10 09:00:00', NULL, true, NULL, false, '2026-01-10 09:00:00', NULL, NULL, '2026-01-15 10:00:00', true, true, true, true, NULL);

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

-- Direct-message tables (baseline 658818611)
INSERT INTO "DirectConversation" (id, "organizationId", "integrationId", "archiveGeneration", platform, "accountId", "correspondentId", "platformConversationId", name, username, preview, "lastActivityAt", "lastMessageId", "syncSeq")
VALUES
  ('dc111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'dm-gen-1', 'facebook', 'fb-page-1001', 'psid-synth-1', 'thread-synth-1', 'Sam Shopper', 'sam.shopper', 'Is spring launch in stock?', '2026-02-20 10:00:00', 'dm111111-1111-4111-8111-111111111111', 1);

INSERT INTO "DirectMessage" (id, "conversationId", "integrationId", "organizationId", "platformMessageId", "eventKey", direction, type, text, "senderId", "occurredAt", "syncSeq")
VALUES
  ('dm111111-1111-4111-8111-111111111111', 'dc111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'mid.synth.1', 'evt.synth.1', 'inbound', 'text', 'Is spring launch in stock?', 'psid-synth-1', '2026-02-20 10:00:00', 1),
  ('dm222222-2222-4222-8222-222222222222', 'dc111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'mid.synth.2', 'evt.synth.2', 'outbound', 'text', 'Yes, ships today!', 'fb-page-1001', '2026-02-20 10:05:00', 2);

-- Social-comment and mention tables (baseline 658818611)
INSERT INTO "SocialCommentArchive" ("integrationId", generation, "organizationId", "providerIdentifier", "internalId", "probeId", read, manage, subscribed)
VALUES
  ('eeeeeeee-0000-4000-8000-000000000001', 'sc-gen-1', '11111111-1111-4111-8111-111111111111', 'facebook', 'fb-page-1001', 'probe-synth-1', true, true, true);

INSERT INTO "SocialCommentCheckpoint" (generation, resource, "postId", "rootId", priority, complete)
VALUES
  ('sc-gen-1', 'posts', '', '', 1, true);

INSERT INTO "SocialCommentPost" (id, generation, "organizationId", "integrationId", "providerIdentifier", "platformPostId", "postId", caption, "observedAt")
VALUES
  ('scp11111-1111-4111-8111-111111111111', 'sc-gen-1', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'facebook', 'fb_rel_1001', 'ffffffff-0000-4000-8000-000000000001', 'Acme spring launch on Facebook', '2026-02-20 11:00:00');

INSERT INTO "SocialComment" (id, "socialPostId", "organizationId", "integrationId", generation, "platformPostId", "platformCommentId", "occurredAt", "receivedAt", text, "authorId", username, source)
VALUES
  ('sc111111-1111-4111-8111-111111111111', 'scp11111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001', 'sc-gen-1', 'fb_rel_1001', 'comment-synth-1', '2026-02-20 11:05:00', '2026-02-20 11:05:02', 'Love this launch!', 'commenter-synth-1', 'alex.commenter', 'webhook');

INSERT INTO "SocialMention" (id, generation, type, "postId", "commentId", author, "authorId", text, "publishedAt")
VALUES
  ('sm111111-1111-4111-8111-111111111111', 'sc-gen-1', 'post', 'mention-post-1', '', 'Partner Page', 'partner-1', 'Check out @Acme!', '2026-02-21 09:00:00');

INSERT INTO "SocialMentionResponse" ("mentionId", id, author, text, "publishedAt")
VALUES
  ('sm111111-1111-4111-8111-111111111111', 'smr-1', 'Acme Facebook Page', 'Thank you!', '2026-02-21 09:15:00');

COMMIT;
