\set QUIET on
\pset pager off
\pset format unaligned
\pset tuples_only on
\pset fieldsep '\t'
SET TIME ZONE 'UTC';
\set QUIET off
SELECT 'count.organizations', count(*) FROM "Organization";
SELECT 'count.users', count(*) FROM "User";
SELECT 'count.media', count(*) FROM "Media";
SELECT 'count.integrations', count(*) FROM "Integration";
SELECT 'count.posts', count(*) FROM "Post";
SELECT 'count.browser_occurrences', count(*) FROM "BrowserPostOccurrence";
SELECT 'count.notifications', count(*) FROM "Notifications";
SELECT 'pk.organizations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Organization";
SELECT 'pk.users', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "User";
SELECT 'pk.media', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Media";
SELECT 'pk.integrations', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Integration";
SELECT 'pk.posts', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Post";
SELECT 'pk.browser_occurrences', md5(coalesce(string_agg("workflowId", ',' ORDER BY "workflowId"), '')) FROM "BrowserPostOccurrence";
SELECT 'pk.notifications', md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM "Notifications";
SELECT 'orig.integrations', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || "providerIdentifier" || '|' || "inBetweenSteps"::text || '|' || coalesce(token,'-') || '|' || coalesce("refreshToken",'-') || '|' || coalesce("profile",'-'), E'\n' ORDER BY id), '')) FROM "Integration";
SELECT 'orig.posts', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || "integrationId" || '|' || state::text || '|' || "publishDate"::text || '|' || coalesce("intervalInDays"::text,'-') || '|' || md5(coalesce(content,'')) || '|' || md5(coalesce(settings,'')), E'\n' ORDER BY id), '')) FROM "Post";
SELECT 'orig.media', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || name || '|' || path || '|' || type, E'\n' ORDER BY id), '')) FROM "Media";
SELECT 'orig.notifications', md5(coalesce(string_agg(id || '|' || "organizationId" || '|' || content, E'\n' ORDER BY id), '')) FROM "Notifications";
