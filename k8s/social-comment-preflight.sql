-- Postiz social comments v1. Run with psql -X -v ON_ERROR_STOP=1 -f ...
-- in the intended database with its Prisma schema first on the search path.
-- No row contents, query texts, connection strings or channel IDs are printed.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SELECT current_database(), current_user, current_schema(), pg_is_in_recovery(),
       has_database_privilege(current_database(),'CONNECT') AS can_connect,
       has_schema_privilege(current_schema(),'USAGE') AS can_use,
       has_schema_privilege(current_schema(),'CREATE') AS can_create,
       (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls;
SELECT tablename, tableowner,
       pg_has_role(current_user, tableowner, 'USAGE') AS owner_privileges
FROM pg_tables
WHERE schemaname=current_schema() AND tablename IN ('AutomationRun','Integration','SocialCommentArchive','SocialCommentUpload')
ORDER BY tablename;
SELECT has_table_privilege('"Integration"','REFERENCES') AS can_reference_integration;
-- The startup role must be able to add the remote enum label on upgrade.
-- PostgreSQL may append a new label in a different order from a fresh install.
SELECT t.typname, t.typowner::regrole AS type_owner,
       pg_has_role(current_user, t.typowner, 'USAGE') AS owner_privileges,
       array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid
WHERE t.typnamespace=current_schema()::regnamespace
  AND t.typname='DirectAttachmentState'
GROUP BY t.oid;
SELECT count(*) FILTER (WHERE state::text='remote') AS remote_attachments
FROM "DirectMessageAttachment";
SELECT a.pid, a.state, a.wait_event_type, now()-a.xact_start AS transaction_age,
       pg_blocking_pids(a.pid) AS blockers
FROM pg_stat_activity a
WHERE a.datname=current_database() AND a.pid<>pg_backend_pid()
  AND (a.wait_event_type='Lock' OR a.xact_start IS NOT NULL)
ORDER BY a.xact_start LIMIT 30;
SELECT l.pid, l.mode, l.granted, c.relname
FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database())
  AND c.relnamespace=current_schema()::regnamespace
  AND (NOT l.granted OR c.relname IN ('AutomationRun','Integration','SocialCommentArchive','SocialCommentUpload','DirectMessageAttachment'))
  AND l.pid<>pg_backend_pid() LIMIT 30;

SELECT tablename FROM pg_tables
WHERE schemaname=current_schema()
  AND tablename ~ '^(SocialComment|SocialMention|TikTokAppSubscription|TikTokHighIntent)'
ORDER BY tablename;
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema=current_schema() AND table_name='AutomationRun'
  AND column_name IN ('ruleName','replyState','replyReason','replyDecidedAt',
                      'messageState','messageReason','messageDecidedAt')
ORDER BY column_name;
SELECT i.relname, x.indisvalid, x.indisunique
FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid
WHERE x.indrelid='"AutomationRun"'::regclass
  AND (i.relname='AutomationRun_integrationId_replyId_idx' OR NOT x.indisvalid);
-- Catalog lookups also work on baselines without the private upload table.
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema=current_schema() AND table_name='SocialCommentUpload'
ORDER BY ordinal_position;
SELECT i.relname, x.indisvalid, x.indisunique, pg_get_indexdef(i.oid) AS definition
FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid
JOIN pg_class c ON c.oid=x.indrelid
WHERE c.relnamespace=current_schema()::regnamespace AND c.relname='SocialCommentUpload'
ORDER BY i.relname;
SELECT c.relname, k.conname
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
WHERE c.relnamespace=current_schema()::regnamespace AND NOT k.convalidated
  AND c.relname ~ '^(AutomationRun|Integration|SocialComment|SocialMention|TikTokAppSubscription|TikTokHighIntent)';

-- Count-only pre/post checks. Schedule with the DBA on large databases.
SELECT (SELECT count(*) FROM "Organization") AS workspaces,
       (SELECT count(*) FROM "Integration") AS channels,
       (SELECT count(*) FROM "Post") AS posts,
       (SELECT count(*) FROM "Comments") AS annotations,
       (SELECT count(*) FROM "Automation") AS rules,
       (SELECT count(*) FROM "AutomationRun") AS runs,
       (SELECT count(*) FROM "DirectConversation") AS conversations,
       (SELECT count(*) FROM "DirectMessage") AS messages;
COMMIT;
