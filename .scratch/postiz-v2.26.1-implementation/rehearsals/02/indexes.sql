-- Pre-upgrade index inventory for Postiz v2.26.1 (baseline M at 8ee3daf4).
-- Captures all public indexes and explicitly checks the 10 indexes that
-- Prisma db push to v2.26.1 will drop, plus retained/key table indexes.

\set QUIET on
\pset pager off
\pset format unaligned
\pset tuples_only on
\pset fieldsep '\t'
\set QUIET off

WITH expected_pre_upgrade_drops(name) AS (
  VALUES
    ('Media_name_idx'),
    ('Media_organizationId_idx'),
    ('Media_type_idx'),
    ('Post_organizationId_publishDate_idx'),
    ('Post_deletedAt_idx'),
    ('Post_approvedSubmitForOrder_idx'),
    ('Post_creationMethod_idx'),
    ('Post_updatedAt_idx'),
    ('Post_releaseURL_idx'),
    ('Notifications_deletedAt_idx')
)
SELECT 'pre_drop_target' || E'\t' || e.name || E'\t' || coalesce(i.indexdef, 'MISSING')
FROM expected_pre_upgrade_drops e
LEFT JOIN pg_indexes i
  ON i.schemaname = 'public' AND i.indexname = e.name
ORDER BY e.name;

SELECT 'indexes.total', count(*) FROM pg_indexes WHERE schemaname = 'public';
SELECT 'indexes.on_media', count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Media';
SELECT 'indexes.on_post', count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Post';
SELECT 'indexes.on_integration', count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Integration';
SELECT 'indexes.on_notifications', count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Notifications';
SELECT 'indexes.on_browser_occurrence', count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'BrowserPostOccurrence';

SELECT 'index_def' || E'\t' || tablename || E'\t' || indexname || E'\t' || indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('Media', 'Post', 'Integration', 'Notifications', 'BrowserPostOccurrence', 'BrowserPublicationDelivery', 'BrowserProfileBinding')
ORDER BY tablename, indexname;
