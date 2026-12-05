-- Pre-upgrade inventory, digests, and calendar/media/notification query outputs
-- for Postiz v2.26.1 Ticket 02 (baseline M at 8ee3daf4).
--
-- Credentials are hashed as digests only; no plaintext tokens leave the DB.

\set QUIET on
\pset pager off
\pset format unaligned
\pset tuples_only on
\pset fieldsep '\t'
SET TIME ZONE 'UTC';
\set QUIET off

SELECT 'pg.version', version();

-- Table row counts
SELECT 'count.organizations', count(*) FROM "Organization";
SELECT 'count.users', count(*) FROM "User";
SELECT 'count.user_organizations', count(*) FROM "UserOrganization";
SELECT 'count.subscriptions', count(*) FROM "Subscription";
SELECT 'count.browser_merchants', count(*) FROM "BrowserPublishingMerchant";
SELECT 'count.browser_bindings', count(*) FROM "BrowserProfileBinding";
SELECT 'count.media', count(*) FROM "Media";
SELECT 'count.integrations', count(*) FROM "Integration";
SELECT 'count.posts', count(*) FROM "Post";
SELECT 'count.browser_occurrences', count(*) FROM "BrowserPostOccurrence";
SELECT 'count.browser_deliveries', count(*) FROM "BrowserPublicationDelivery";
SELECT 'count.notifications', count(*) FROM "Notifications";
SELECT 'count.errors', count(*) FROM "Errors";

-- Primary-key set digests
SELECT 'pk.organizations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Organization";
SELECT 'pk.users', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "User";
SELECT 'pk.user_organizations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "UserOrganization";
SELECT 'pk.media', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Media";
SELECT 'pk.integrations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Integration";
SELECT 'pk.posts', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Post";
SELECT 'pk.browser_occurrences', md5(coalesce(string_agg("workflowId", ',' ORDER BY "workflowId"), '')) FROM "BrowserPostOccurrence";
SELECT 'pk.notifications', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Notifications";

-- Whole-row digests of every column in the pre-upgrade schema
SELECT 'digest.table.organizations', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "Organization" t;
SELECT 'digest.table.users', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "User" t;
SELECT 'digest.table.user_organizations', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "UserOrganization" t;
SELECT 'digest.table.media', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "Media" t;
SELECT 'digest.table.integrations', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "Integration" t;
SELECT 'digest.table.posts', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "Post" t;
SELECT 'digest.table.browser_occurrences', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t."workflowId"), '')) FROM "BrowserPostOccurrence" t;
SELECT 'digest.table.notifications', md5(coalesce(string_agg(md5(to_jsonb(t)::text), ',' ORDER BY t.id), '')) FROM "Notifications" t;

-- Focused column digests
SELECT 'digest.integrations.credentials',
       md5(coalesce(string_agg(
         id || '|' || "providerIdentifier" || '|' || "inBetweenSteps"::text || '|' ||
         coalesce(token, '-') || '|' || coalesce("refreshToken", '-') || '|' ||
         coalesce("tokenExpiration"::text, '-'), E'\n' ORDER BY id), ''))
FROM "Integration";

SELECT 'digest.media.files',
       md5(coalesce(string_agg(
         id || '|' || "organizationId" || '|' || path || '|' ||
         coalesce(thumbnail, '-') || '|' || type || '|' || status || '|' ||
         coalesce("deletedAt"::text, '-'), E'\n' ORDER BY id), ''))
FROM "Media";

SELECT 'digest.posts.schedule_media',
       md5(coalesce(string_agg(
         id || '|' || state::text || '|' ||
         to_char("publishDate", 'YYYY-MM-DD"T"HH24:MI:SS.MS') || '|' ||
         coalesce("intervalInDays"::text, '-') || '|' ||
         coalesce("parentPostId", '-') || '|' ||
         coalesce(image, '-') || '|' ||
         coalesce(settings, '-') || '|' ||
         coalesce("browserWorkflowId", '-') || '|' ||
         "browserLocked"::text || '|' ||
         coalesce("deletedAt"::text, '-'), E'\n' ORDER BY id), ''))
FROM "Post";

-- Calendar query output (non-deleted posts with channel + SAU occurrence status)
SELECT 'calendar_row' || E'\t' ||
       p."organizationId" || E'\t' ||
       p.id || E'\t' ||
       p.state::text || E'\t' ||
       to_char(p."publishDate", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') || E'\t' ||
       i."providerIdentifier" || E'\t' ||
       i."inBetweenSteps"::text || E'\t' ||
       coalesce(p."intervalInDays"::text, '-') || E'\t' ||
       coalesce(p."parentPostId", '-') || E'\t' ||
       coalesce(o."workflowId", '-') || E'\t' ||
       coalesce(o.status, '-') || E'\t' ||
       p."browserLocked"::text
FROM "Post" p
JOIN "Integration" i ON i.id = p."integrationId"
LEFT JOIN "BrowserPostOccurrence" o ON o."workflowId" = p."browserWorkflowId"
WHERE p."deletedAt" IS NULL
ORDER BY p."organizationId", p."publishDate", p.id;

-- Media library query output (non-deleted media per org)
SELECT 'media_row' || E'\t' ||
       "organizationId" || E'\t' ||
       id || E'\t' ||
       name || E'\t' ||
       type || E'\t' ||
       status || E'\t' ||
       "fileSize"::text || E'\t' ||
       path
FROM "Media"
WHERE "deletedAt" IS NULL
ORDER BY "organizationId", "createdAt" DESC, id;

-- Notification query output (non-deleted notifications per org)
SELECT 'notification_row' || E'\t' ||
       "organizationId" || E'\t' ||
       id || E'\t' ||
       to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') || E'\t' ||
       content || E'\t' ||
       coalesce(link, '-')
FROM "Notifications"
WHERE "deletedAt" IS NULL
ORDER BY "organizationId", "createdAt" DESC, id;
