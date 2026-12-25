-- Emit actual per-row values with explicit SQL NULLs for the two v2.31.0 additions
-- (Organization.autoLinkPreview, Post.note) and assert BrowserPostOccurrence.note,
-- User.sendInfoEmails/sessionsValidAfter, DirectMessage, and SocialComment rows stay intact.
SELECT id, name, "autoLinkPreview" FROM "Organization" ORDER BY id;
SELECT id, state, note FROM "Post" ORDER BY id;
SELECT "workflowId", status, note FROM "BrowserPostOccurrence" ORDER BY "workflowId";
SELECT id, email, "sendInfoEmails", "sessionsValidAfter" FROM "User" ORDER BY id;
SELECT id, preview, "syncSeq" FROM "DirectConversation" ORDER BY id;
SELECT id, direction, text FROM "DirectMessage" ORDER BY id;
SELECT id, "platformCommentId", text FROM "SocialComment" ORDER BY id;
SELECT id, type, text FROM "SocialMention" ORDER BY id;

DO $$
BEGIN
  IF (SELECT count(*) FROM "Organization") <> 2
    OR (SELECT count(*) FROM "User") <> 6
    OR (SELECT count(*) FROM "Credits") <> 3
    OR (SELECT count(*) FROM "Post") <> 14
    OR (SELECT count(*) FROM "AutomationRun") <> 1
    OR (SELECT count(*) FROM "DirectConversation") <> 1
    OR (SELECT count(*) FROM "DirectMessage") <> 2
    OR (SELECT count(*) FROM "SocialCommentArchive") <> 1
    OR (SELECT count(*) FROM "SocialCommentCheckpoint") <> 1
    OR (SELECT count(*) FROM "SocialCommentPost") <> 1
    OR (SELECT count(*) FROM "SocialComment") <> 1
    OR (SELECT count(*) FROM "SocialMention") <> 1
    OR (SELECT count(*) FROM "SocialMentionResponse") <> 1 THEN
    RAISE EXCEPTION 'cohort size differs from seeded v2.31.0 fixture';
  END IF;
  IF EXISTS (SELECT FROM "Organization" WHERE "autoLinkPreview" IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Organization.autoLinkPreview default violated';
  END IF;
  IF EXISTS (SELECT FROM "Post" WHERE note IS NOT NULL) THEN
    RAISE EXCEPTION 'Post.note default/no-backfill invariant violated';
  END IF;
  IF (SELECT note FROM "BrowserPostOccurrence" WHERE "workflowId" = 'post_aaaaaaaa-1111-4111-8111-000000000008')
     IS DISTINCT FROM 'pre-downloaded before upload lock' THEN
    RAISE EXCEPTION 'BrowserPostOccurrence.note was disturbed';
  END IF;
  IF (SELECT "sendInfoEmails" FROM "User" WHERE id = 'aaaaaaaa-0000-4000-8000-000000000005') IS DISTINCT FROM false
    OR (SELECT "sessionsValidAfter" FROM "User" WHERE id = 'aaaaaaaa-0000-4000-8000-000000000005')
       IS DISTINCT FROM TIMESTAMP '2026-02-01 00:00:00' THEN
    RAISE EXCEPTION 'User.sendInfoEmails/sessionsValidAfter changed';
  END IF;
END $$;
