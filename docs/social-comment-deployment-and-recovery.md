# Social comments · Deployment and Recovery Guide

**Version 1.5 · Squashed release and upgrade checks** · [Platform App Review Guide](platform-app-review-guide.md) · [Local acceptance and reproduction](social-comment-acceptance.md)

> **Historical release only.** The schema, FBR revision, startup synchronization and rollback guidance below apply to the pinned release. For current DEV and UAT releases, follow the [Web deployment and recovery guide](../k8s/README.md). Use **Build Now** in `postiz-dev` or `postiz-uat`. Jenkins compiles the application, calls `az acr build` to package and push the image, then synchronizes the database before updating the Deployment. Current pods check readiness at `/health-check` on port 5000 and do not run schema synchronization on restart.

| Component | Compatible revision and contract |
| --- | --- |
| Postiz | Use the full six-setting release SHA from the handoff. The release uses Prisma schema blob `fb85c09867060c0be1fc13c14c76cf4fe9236c5a`. It adds private comment upload metadata and the `remote` attachment state since `f32e36d32fccbd3dacb7e3b59bb5640d5d7152a9`. The [offline rehearsal](social-comment-acceptance.md#reproduce-offline) uses the release parent `1af0ed203eabc324d7a0f9222ea72bc2539a9e9b` for the pre-feature schema. Verify the actual deployed revision separately before rollout. |
| FBR dev | `40cd782e0d98c856948e62d1910c64ca3ba3f318`, `azure/dev/kube/resource/app/postiz/04-postiz.yml`. Six string values default to `"false"` in `postiz-config`. The container imports `postiz-config`, then `postiz-secret`. This is a source change only. Check live overrides separately. |
| Packaging | Historical root build scripts, Node 22.24.0, pnpm 10.6.1, Prisma 6.5.0. The image runs nginx, backend, frontend and orchestrator together. Use a single immutable build for all three processes. |
| Services | Existing Postiz PostgreSQL writer (rehearsed on 17), Redis (7), Temporal namespace and a worker on queue `main`. Preserve storage, identity, encryption and signing settings. Require a trusted public HTTPS endpoint for webhooks and a synchronized clock. |

**Owner boundary.** All release, FBR, provider and recovery actions below are for the environment owner or their DBA. Local verification used only fixtures. No live environment or provider changes were made. Keep unapproved features off. Stop at the first unexpected result.

[Target and backup](#1-identify-the-target-and-establish-a-recovery-point) · [Schema](#2-inspect-the-database-before-any-startup) · [Configuration and release](#3-configure-and-deploy-with-optional-features-off) · [Readiness](#4-verify-readiness-and-enable-approved-capabilities) · [Webhooks](#webhook-setup-and-recovery) · [Startup recovery](#startup-recovery) · [Rollback](#resume-disable-or-recover)

## 1. Identify the target and establish a recovery point

**Owner, on an authorized workstation.** Set each shell variable to the approved value and replace braced asset identifiers before running any command. `POSTIZ` and `FBR` are clean local checkouts. `RELEASE` is the full handoff SHA. `CTX` and `NS` identify the approved cluster and namespace. The manifest reviewed here is for `dev` only. Use a separate release record and reviewed configuration for any other environment. Keep tracing off and credentials in the approved secret manager, outside shell arguments, tickets and logs.

```bash
cd "$POSTIZ" || exit 1
checkout_state=$(git status --porcelain) || exit 1
test -z "$checkout_state" || exit 1
git rev-parse HEAD
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
SCHEMA_BLOB=fb85c09867060c0be1fc13c14c76cf4fe9236c5a
test "$(git rev-parse HEAD)" = "$RELEASE" || exit 1
test "$(git rev-parse "$RELEASE:$schema")" = "$SCHEMA_BLOB" || exit 1
test "$(git -C "$FBR" rev-parse HEAD)" = 40cd782e0d98c856948e62d1910c64ca3ba3f318 || exit 1
kubectl config current-context
postiz_kubectl() { kubectl --context "${CTX:?approved context required}" -n "${NS:?approved namespace required}" "$@"; }
postiz_kubectl get deployment postiz -o custom-columns='NAME:.metadata.name,REPLICAS:.spec.replicas,STRATEGY:.spec.strategy.type,IMAGE:.spec.template.spec.containers[0].image'
postiz_kubectl get pods -l app.kubernetes.io/name=postiz -o custom-columns='POD:.metadata.name,IMAGE_ID:.status.containerStatuses[0].imageID,RESTARTS:.status.containerStatuses[0].restartCount'
```

Require clean Postiz HEAD equal to `RELEASE`, the reviewed schema blob at that revision, the reviewed FBR revision, intended context and one `Recreate` replica for this dev procedure. Resolve any mismatch first. Record the old image digest, matching source SHA (`OLD`), config and secret **versions**, provider settings from [Webhook setup and recovery](#webhook-setup-and-recovery), running workflows, active rules, pending sends and last known good publishing and messaging behavior. Plan downtime and prevent concurrent rollout or autoscaling. Coordinate a write freeze and draining with the owners of all clients, workers and jobs before taking the final backup. Recreate can interrupt callbacks. Keep retry windows and the expected recovery point in the change record.

**DBA, in the release root on a protected database administration host.** Use a preconfigured `PGSERVICE` for the exact writer and a separate `RESTORE_SERVICE` for an empty isolated recovery database. Confirm host, port, database, schema and role against the approved inventory and the target of the application's injected `DATABASE_URL`. Require matching TLS policy and server identity. Verify that the application writer and diagnostic service select the same schema. Never print the URL. Use an encrypted restricted backup directory and a **new** file `BACKUP`. Confirm the configured target, source counts and access with the preflight in step 2 before creating the backup. If relying on managed snapshots, record the snapshot ID, recovery timestamp and successful isolated restore instead.

```bash
export PGSERVICE="${PGSERVICE:?approved writer service required}"
test -n "${RESTORE_SERVICE:?isolated restore service required}" && test "$RESTORE_SERVICE" != "$PGSERVICE"
pg_isready -d "service=$PGSERVICE"
psql -X -v ON_ERROR_STOP=1 -c 'SELECT current_database(),current_user,current_schema(),pg_is_in_recovery()'
umask 077
test ! -e "${BACKUP:?new restricted path required}" && pg_dump -Fc -f "$BACKUP"
pg_restore --list "$BACKUP" >/dev/null
PGSERVICE="$RESTORE_SERVICE" psql -X -c 'SELECT current_database(),count(*) FROM pg_tables WHERE schemaname=current_schema()'
# Only after confirming the separate empty restore target and required roles
pg_restore --exit-on-error --single-transaction -d "service=$RESTORE_SERVICE" "$BACKUP"
PGSERVICE="$RESTORE_SERVICE" psql -X -v ON_ERROR_STOP=1 -f k8s/social-comment-preflight.sql
```

Expect accepting connections, correct identity, a writable primary, a successful new backup, zero tables on the restore target **before** restoring, and a successful restore with source counts. Preserve required cluster roles and grants separately. A readable archive list alone is insufficient. If any check fails, keep the rollout stopped and involve the DBA.

## 2. Inspect the database before any startup

**DBA, from the release root with a prepared pinned CLI.** Use the intended schema first on the psql search path and the same schema in Prisma. Use a secure environment with `DATABASE_URL` injected for that target, no developer env files and no debug logging. Check the CLI options in the [Prisma diff reference](https://www.prisma.io/docs/orm/v6/reference/prisma-cli-reference#migrate-diff). These flags are for the bundled 6.5.0 CLI.

```bash
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
prior=$(mktemp -d)/prior.prisma
git show "$OLD:$schema" > "$prior"
git diff "$OLD" "$RELEASE" -- "$schema"
psql -X -v ON_ERROR_STOP=1 -f k8s/social-comment-preflight.sql
# Compare declared changes, then inspect the real database against both versions.
corepack pnpm exec prisma migrate diff --from-schema-datamodel "$prior" --to-schema-datamodel "$schema"
compare_schema() {
  corepack pnpm exec prisma migrate diff --from-schema-datasource "$schema" \
    --to-schema-datamodel "$1" --exit-code
}
compare_schema "$prior"
compare_schema "$schema"
```

Run comparisons individually. Exit `0` means no detected difference, `2` means differences to review, and `1` means inspection failed. From any of the three historical baselines below, expect `0` against the prior schema and `2` against the release schema. An already converged installation returns `0` against the release schema. The startup schema push runs even when all six features are disabled. Check the applicable change list below. Keep the human-readable output. Never pipe it to an executor. Also check DBA-managed objects that Prisma does not model.

[Preflight SQL](../k8s/social-comment-preflight.sql) runs read-only. Confirm the writer, schema, TLS and actual startup role. Check CONNECT, schema USAGE and CREATE, REFERENCES on `Integration`, owner privileges for each table to alter and owner privileges for `DirectAttachmentState` before adding `remote`. Recheck as the startup role if a different diagnostic account ran it. Investigate blockers, invalid indexes, unvalidated constraints, timeouts or count mismatches. Count queries can be expensive, so use an approved window or equivalent DBA checks.

**Starting from the pre-feature schema at `1af0ed203` (also rehearsed at `281743500`)**

- [Release schema](../libraries/nestjs-libraries/src/database/prisma/schema.prisma) adds seven **nullable** `AutomationRun` fields. `ruleName`, `replyState`, `replyReason`, `messageState` and `messageReason` are text. `replyDecidedAt` and `messageDecidedAt` are timestamps. The new `(integrationId, replyId)` index is nonunique. Plan time and free space for building it on existing runs. `Integration` gains Prisma reverse relations only.
- Expect 18 new tables. The `SocialComment` family comprises the base table, Archive, Block, Checkpoint, Cutoff, Delivery, Lookup, Mute, Post, Quota, Template, Upload and Write. The others are `SocialMention`, `SocialMentionAction`, `SocialMentionResponse`, `TikTokAppSubscription` and `TikTokHighIntent`. New required fields, unique keys and foreign keys apply to new records. Existing preview `Comments`, DM rows and posts need no backfill. The DM enum change below applies.
- **No manual DDL, backfill or repair is required on the tested baseline.** Leave legacy action outcomes null. Before the first upgrade expect none of the new fields, tables or index. After a successful push expect all 18 tables, seven nullable columns and a valid, nonunique `AutomationRun_integrationId_replyId_idx`. If partially present, use [startup recovery](#startup-recovery) before another attempt.

**Starting from the earlier comment release `71e3ec87d`**

The 17 tables, seven action columns and index already exist. In addition to the upload and enum changes below, expect two new columns on `SocialCommentArchive`. Prisma adds `mentionNeedsManagementConsent` as a required boolean with default `false` and `mentionReactions` as nullable `jsonb` with no default. Existing rows start with `false` and SQL `NULL`. The next successful Mentions access check records whether consent is missing and, for Instagram via Facebook Login, the independent like and unlike grants. No manual backfill is needed.

**Starting from `f32e36d32`, or in addition to either earlier upgrade**

- Before startup expect no `SocialCommentUpload` table or indexes. The existing `DirectAttachmentState` enum must contain `pending`, `retryable`, `stored`, `sourceExpired`, `retentionExpired` and `storyRemoval`. Expect zero remote attachments and `owner_privileges = true` for the enum. Stop if its row is missing or privileges are insufficient.
- Prisma creates `SocialCommentUpload` for private comment image metadata. Require ten non-null columns. The text columns are `id`, `organizationId`, `integrationId`, `userId`, `providerIdentifier`, `internalId`, `mimeType` and `digest` plus integer `byteSize` and timestamp `expiresAt`. Require a valid unique `SocialCommentUpload_pkey` on `id` and valid nonunique `SocialCommentUpload_expiresAt_id_idx` on `("expiresAt", id)`. There is no foreign key to a channel so cleanup can finish after unlinking.
- Prisma adds `remote` to `DirectAttachmentState` for platform-hosted DM media. After startup require the seven labels as a set. A fresh install and an upgrade can order the labels differently. Existing states stay unchanged. No manual DDL, data conversion or backfill is needed.
- Keep private media storage accessible to the backend and cleanup worker. Protect it with the database recovery point. The upload table stores no image bytes. Drafts expire after 24 hours or on confirmation. Never resend an uncertain comment to replace a missing draft. Use **Check delivery** with the original send key.

**DBA, for all paths.** Supplement the preflight with these read-only checks in `psql` as the startup role before and after synchronization.

```sql
SELECT tablename, pg_has_role(current_user, tableowner, 'USAGE') AS owner_privileges
FROM pg_tables
WHERE schemaname = current_schema() AND tablename = 'SocialCommentArchive';

SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = current_schema() AND table_name = 'SocialCommentArchive'
  AND column_name IN ('mentionNeedsManagementConsent', 'mentionReactions')
ORDER BY column_name;
```

Before upgrading from either older baseline, expect no column rows. Starting from `f32e36d32`, expect both columns already present. The archive table is absent on the pre-feature baseline. If the table already exists, verify owner privileges before changing it. After startup, require both columns with the definitions above and `compare_schema "$schema"` returning `0`. Stop and use [startup recovery](#startup-recovery) on any unexpected result.

## 3. Configure and deploy with optional features off

**Owner, configuration repository.** Preserve the working Postiz configuration, including `FRONTEND_URL`, `NEXT_PUBLIC_BACKEND_URL` (public API origin and prefix), `DATABASE_URL`, `REDIS_URL`, existing JWT and encryption settings, storage, provider credentials and Temporal connectivity. `TEMPORAL_ADDRESS` and `TEMPORAL_NAMESPACE` default to `localhost:7233` and `default`. Use the actual shared service and namespace. Preserve `TEMPORAL_TLS` and `TEMPORAL_API_KEY` where required. Do not exclude `main` via `EXCLUDE_QUEUE`. Use the existing secret store for sensitive entries. A later Secret key or explicit container variable can override a ConfigMap key. Check names for collisions through the owner’s configuration inventory.

**[Six inbox settings](../libraries/helpers/src/utils/automations.enabled.ts).** All default to false. Only `true` (case-insensitive) or `1` after trimming enables one. Use the strings `"true"` and `"false"` as in the [public template](../.env.example). Set identical values on frontend, backend and orchestrator across all replicas and restart all three. The frontend reads the settings on the server. No public build variables are required.

| Setting | What it enables | Required approval and effective access |
| --- | --- | --- |
| `META_COMMENTS_ENABLED` | Comments and Mentions together on Facebook Pages and both Instagram logins, including on-demand access. Requests `pages_read_user_content` for Facebook and `pages_manage_metadata` on both Facebook-based paths. Checks and extends asset subscriptions. | F1–F3, I1–I2 and D1–D2 as applicable, app fields and current asset rights. Direct Instagram needs no new Page grant. |
| `INSTAGRAM_COMMENT_LIKES_ENABLED` | Requests `instagram_manage_engagement` and `pages_read_user_content` for linked Instagram. Enables eligible comment and mention likes and unlikes. | Meta enabled, I3 grants, current owner and user credential. Unavailable on direct Instagram. |
| `TIKTOK_COMMENTS_ENABLED` | Requests both `comment.list` and `comment.list.manage` and handles `COMMENT` subscription setup. Enables eligible reads, collection and management. | Approve T1 and T2 before rollout. An account with read alone keeps its reads and eligible collection. Missing or denied management leaves it read-only and offers reauthorization. |
| `TIKTOK_MENTIONS_ENABLED` | Requests `biz.brand.insights` and `user.account.type` and handles `BRAND_MENTION` setup independently. | T3 with advanced access or verified business eligibility. Captions work alone. Comment mentions need TikTok comments and T1 access. Replies also need T2. |
| `TIKTOK_COMMENT_TO_MESSAGE_ENABLED` | Allows high-intent capture and one eligible private response. | TikTok comments, T1, T4, full TikTok DMs (`DIRECT_MESSAGES_ENABLED=true`, `DIRECT_MESSAGES_TIKTOK_ENABLED=true`, `DIRECT_MESSAGES_WEBHOOKS_ONLY=false`), an eligible visitor root, signed high-intent evidence and the 48-hour deadline. Automation also needs a matching rule. |
| `COMMENT_INBOX_ALERTS_ENABLED` | Creates eligible bell alerts and permits their display and navigation. New visitor events group by channel. Cron produces at most one nonempty daily summary after 24 hours unhandled. | Enabled, accessible, subscribed comments. No mention or import alerts. Switching alerts off leaves comment collection independent. |

**Migrating an existing configuration**

1. Inventory the live settings and preserve their previous versions for rollback. Start with all six false. Remove obsolete keys from each injection source. There are no runtime aliases.
2. Replace `META_COMMENT_CONSENT_ENABLED` and `META_COMMENT_SUBSCRIPTIONS_ENABLED` with `META_COMMENTS_ENABLED` only after reviewing both logins using Facebook and the direct Instagram login. Existing grants alone no longer allow on-demand inbox access. Remove `INSTAGRAM_COMMENT_ADS_READ_ENABLED`. For an explicit Business Manager restriction, ask the Page owner for direct Page access. Postiz does not request advertising permissions for this inbox.
3. Remove `TIKTOK_COMMENT_MANAGEMENT_ENABLED`, `TIKTOK_COMMENT_SUBSCRIPTIONS_ENABLED` and `TIKTOK_MENTION_SUBSCRIPTIONS_ENABLED`. Reassess even unchanged `TIKTOK_COMMENTS_ENABLED` and `TIKTOK_MENTIONS_ENABLED` values before upgrading. Comments now request both scopes. Each resource can install its own callback after a verified empty, unfiltered lookup. There is no read-only deployment setting or separate installation switch. Existing channels keep only actual grants.
4. Keep existing DM and automation settings separate. Check grants, callback ownership and item filters before enabling each approved resource. Retire `TIKTOK_COMMENTS_APP_QPM` if present.
5. Rename `AUTOMATIONS_VERIFY_TOKEN` to `META_WEBHOOK_VERIFY_TOKEN` in every environment and secret store that sets it. There is no runtime alias: leaving only the old name silently disables the Meta webhook GET handshake (HTTP 403) and comment-triggered automations UI and rules (`commentAutomationsEnabled()` becomes false), and returns POST 404 for Meta webhooks unless `DIRECT_MESSAGES_ENABLED` or `META_COMMENTS_ENABLED` keeps intake open. The public callback path also moved from `/public/automations/<platform>` to `/public/webhooks/<platform>` with no alias; re-register existing Meta and TikTok subscriptions against the new path.

**TikTok [request limits](../libraries/nestjs-libraries/src/database/prisma/social-comments/comment-limits.ts).** The API and workers allow up to 40 requests per rolling minute for each authorized account and Accounts API endpoint. TikTok sets the combined app allowance by [app tier](https://business-api.tiktok.com/portal/docs/accounts-api-rate-limits/v1.3). There is no local app-wide request cap to configure. If TikTok reports an app-wide limit, all workers and foreground requests for that app share the cooldown.

**Existing switches to check before making any change**

- `META_WEBHOOK_VERIFY_TOKEN` is a server-side verification secret. A nonempty value also enables existing comment automation unless `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY=true`. To introduce verification alone, set that guard first. Preserve active rules and opt-out handling where already used. `DIRECT_MESSAGES_ENABLED=true` with `DIRECT_MESSAGES_WEBHOOKS_ONLY=false` enables full messaging for the Meta providers. With the latter true it allows intake only. TikTok messaging additionally requires `DIRECT_MESSAGES_TIKTOK_ENABLED=true` (set identically on frontend, backend and orchestrator); without it TikTok channels stay out of the inbox, probes, recovery and media work while the other providers run normally. Both features default inactive without their enabling key. Existing settings can affect navigation, consent and execution. Either full mode can add Meta messaging permissions. Check [shared consent and rule effects](platform-app-review-guide.md#which-settings-can-contact-visitors) before the next login.
- `RUN_CRON=true` on the backend registers [recurring work](../libraries/nestjs-libraries/src/temporal/infinite.workflow.register.ts). Absent or empty does not register it. Exact lowercase `false` or `0` suppress the inbox dispatcher and subscription check but are nonempty for some legacy jobs. Preserve the original scheduler policy. TikTok mentions alone can start the dispatcher. Do not enable unrelated grants to arrange this.

**Owner, release workstation.** Confirm all six settings are absent or false on the first release and prior messaging and automation settings are retained. Inventory all existing callbacks before enabling installation. FBR dev already uses the image entrypoint. The reviewed ConfigMap explicitly sets all six to false. Applying configuration remains an owner action. To stage an approved configuration change now or later, prepare `CONFIG_ONLY` as the reviewed complete `dev/postiz-config` ConfigMap alone, with all prior nonsecret settings preserved and any approved flag changes as strings. Never apply the whole five-object file for a flag update. Its Deployment image can differ from the running digest.

```bash
postiz_kubectl diff -f "$CONFIG_ONLY"
# Apply only a reviewed ConfigMap diff
postiz_kubectl apply -f "$CONFIG_ONLY"
```

Expect diff exit 0 for no change or 1 for a displayed difference. Stop on other statuses, any sensitive value or unrelated change. Record the approved configuration revision. Apply any separately approved secret changes through the existing owner process. Pods [read this environment at startup](https://kubernetes.io/docs/concepts/configuration/configmap/). For a config-only change repeat the backup and schema checks, then `postiz_kubectl rollout restart deployment/postiz` and `postiz_kubectl rollout status deployment/postiz --timeout=300s`. For an image change the next step creates the new pod.

**Historical rollout.** This release used a separately published image digest and a single Recreate replica. The manual publisher has been retired. For an investigation, recover the approved source revision, deployed image digest and rollout records from the original handoff. Use the [current Web guide](../k8s/README.md) for any new release.

**Automatic, every container start.** The [entrypoint](../var/docker/entrypoint.sh) runs `pnpm run prisma-db-push` from `/app`, which runs `prisma db push --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma`. Success continues through runtime script preparation, nginx and [PM2](../var/docker/ecosystem.config.cjs) with backend, frontend and orchestrator. Failure exits with the failing status before those processes start. Partial changes may already exist. On failure, timeout or restarts go directly to [startup recovery](#startup-recovery).

## 4. Verify readiness and enable approved capabilities

**Owner.** Confirm one ready pod with the intended image ID and no continuing restarts. Assign its name to `POD`. The dev readiness and liveness probes use `/api` on port 5000. Verify the image’s `/api/` endpoint separately, then the worker. Run `compare_schema "$schema"` and the preflight again as in step 2. Expect exit 0, preserved old counts under the freeze, 18 inbox tables, both valid upload indexes and all seven attachment labels from step 2. Verify existing stored attachments still open and a remote attachment can be displayed on an approved test channel before resuming normal traffic.

```bash
postiz_kubectl get pod "$POD" -o custom-columns='IMAGE_ID:.status.containerStatuses[0].imageID,READY:.status.containerStatuses[0].ready,RESTARTS:.status.containerStatuses[0].restartCount'
postiz_kubectl exec "$POD" -c postiz -- node -e '
(async () => {
  for (const path of ["5000/api/", (process.env.ORCHESTRATOR_PORT || 3002) + "/health/status"]) {
    const r = await fetch("http://127.0.0.1:" + path)
    console.log(path, r.status)
    if (r.status !== 200 || (path.endsWith("/status") && (await r.json()).status !== "ok")) process.exit(1)
  }
})()'
```

The [worker health route](../apps/orchestrator/src/health.controller.ts) checks namespace access. Also inspect [pollers](https://docs.temporal.io/cli/command-reference/task-queue) using the approved Temporal CLI profile and `TEMPORAL_NAMESPACE`, or Temporal UI → namespace → task queue `main`. Expect active workflow and activity pollers. Restore traffic only after readiness and an authorized smoke check of inbox visibility, a scheduled post and its analytics, a preview annotation, DM read state and the intended automation settings. Use owner-controlled test assets. Do not trigger customer contact.

**Owner, inbox visibility.** With all three main settings off, expect no Comments menu and a redirect from `/social-comments` to `/launches`. With a resource enabled, verify only eligible channels and tabs appear, including after opening a saved link. A single available tab needs no switcher. For TikTok Mentions alone, verify caption mentions without comment access. A disabled resource must deny direct API access even to an old archive. Confirm that disabled actions and alerts cannot be reached by stale links.

**Owner, open inbox sessions.** Ask users to preserve any unsent text before reloading. Saved posts, discussions and interaction history use new signed pagination cursors. A cursor issued by `71e3ec87d` can return HTTP 400 after rollout. Reopen the affected view from page one and verify that paging continues if a teammate handles or withdraws the previous page’s last item. Leave import and reconciliation checkpoints intact.

**Owner, activation.** Use the [approval checklist](platform-app-review-guide.md), one approved change at a time, following the config-only procedure above. Configure and verify the callback and fields below before allowing automatic account installation. Reauthorize only missing approved grants on the same channel. Verify actual reads and writes per channel. Enable optional Instagram likes, rules, TikTok high-intent responses and alerts separately. Repeat readiness and regression checks after every change.

```bash
temporal task-queue describe --namespace "$TEMPORAL_NAMESPACE" --task-queue main
temporal workflow describe --namespace "$TEMPORAL_NAMESPACE" --workflow-id social-comment-dispatch
temporal workflow describe --namespace "$TEMPORAL_NAMESPACE" --workflow-id social-comment-subscriptions
```

**Automatic, when scheduled intake is enabled.** On `main`, expect `social-comment-dispatch` every minute and `social-comment-subscriptions` daily at 03:30 UTC. The daily workflow runs `reconcileSocialSubscriptions` in batches of 20 active channels. For a limited resource expect a Temporal timer until the provider reset or waits of 1, 2 and 4 minutes without a reset. Only failed resources are retried. Checks on the same channel run serially. Review `reconcileSocialSubscriptions` warnings after four outbound attempts. Other channels can complete while a timer is pending. With pending work, check Temporal UI for successful `scheduleSocialComments` and `pendingSocialComments` activities and child `social-comment-import-facebook` (Page plus linked Instagram), `social-comment-import-instagram-standalone` or `social-comment-import-tiktok-business`. Inspect `importSocialComments` completion and visible imported results. Idle channels need no child. Missing dispatch requires checking flags, API startup warnings for `socialCommentSchedule`, namespace and queue exclusions. A previous cron can outlive a configuration change.

**DBA, optional diagnosis for one authorized channel.** Set psql variable `channel` to the internal Postiz integration ID using `\set channel 'approved-id'`. Run only after schema convergence. Do not copy IDs into tickets.

```sql
BEGIN READ ONLY;
SELECT "providerIdentifier", read, manage, subscribed, "mentionSubscribed",
       cardinality("coveredPosts") AS video_scope_size,
       cardinality("mentionCoveredPosts") AS mention_scope_size,
       "importedAt", "routineDay", "reconciliationAt", "recoveryPending",
       "mentionAttempts", "mentionRetryAt", "mentionCommentAttempts", "mentionCommentRetryAt",
       "mentionComplete", "mentionCommentComplete", "backlogDay"
FROM "SocialCommentArchive" WHERE "integrationId"=:'channel';
SELECT resource, complete, attempts, "failureReason", count(*),
       max("lastSuccessAt"), min("retryAt")
FROM "SocialCommentCheckpoint" JOIN "SocialCommentArchive" USING (generation)
WHERE "integrationId"=:'channel'
GROUP BY resource, complete, attempts, "failureReason";
COMMIT;
```

Confirm flags against the provider readback. No row can mean no probe yet. Incomplete imports serve saved pages progressively. A verified unrestricted TikTok subscription has no video filter. Missing subscription does not confer coverage. Checkpoint times should advance when work is due. Owned reconciliation uses one daily start per channel in the first six hours of the Los Angeles day, including DST transitions, and a recent 30-day window. Restored read access with a verified subscription can queue incremental recovery. While the initial import is unfinished, resources prefixed with `check:` advance independently of the original cursors. If yesterday’s check still has an unfinished page, today’s run uses `check:<start-milliseconds>:` positions so its directory can start at page one. A missing Instagram item on a completed edge queues an object check. Only a confirmed restriction withdraws the content.

Respect provider reset times, then fallback waits of 1, 2 and 4 minutes, four attempts total. For an exhausted mention import, inspect caption and comment counters separately. The next eligible daily run or verified restoration of access can resume from the saved cursor, including for a mention-only subscription. A longer provider cooldown still applies. Do not clear leases, retry budgets or cursors. There is no deployed manual sync route. Escalate repeated failures with redacted timing, resource and reason.

## Webhook setup and recovery

### Record and protect the working subscriptions

**Owner, before editing any flags or fields.** In the [Meta dashboard](https://developers.facebook.com/apps) or [TikTok API for Business → My Apps](https://business-api.tiktok.com/portal), match the environment's app ID and approved assets with the owner inventory. For each app, login and asset record the active callback, API version, selected fields, account subscription, content filters, enabled rules, consumers and time of the last good message. Record the verify-token **version** only. Use a restricted operator record for asset identifiers. Verify the same signed message still arrives on a controlled asset before proceeding.

Use an authorized API client with query, header, payload and request logging disabled for the reads below. Supply credentials from its protected settings. Access tokens, app secrets and webhook verification values must stay out of URLs copied into logs, shell history, screenshots and support records. Stop on a partial list, conflicting callback, unknown consumer, unexpected post filter or wrong environment. Coordinate with existing owners before touching a shared destination.

### Select the callback and fields

**Owner.** Build `BASE` from the externally reachable HTTPS API base used for `NEXT_PUBLIC_BACKEND_URL` in that environment. Remove trailing slashes, keep any ingress prefix and append the path in the table. The [image proxy](../var/docker/nginx.conf) strips `/api/` on forwarding. For example `https://dev.example.test/api` gives `https://dev.example.test/api/public/webhooks/facebook`. Repeat with the production domain and matching production app. Do not point production events at a local fixture. Do not replace the separate privacy callbacks.

**Meta handshake, manual then automatic.** Set `META_WEBHOOK_VERIFY_TOKEN` securely in the backend environment before configuration, preserving prior automation behavior as in step 3. Enter that same value as **Verify token** beside **Callback URL**, enable **Include Values** and choose **Verify and save** or **Save**. The backend [verifies](../apps/backend/src/api/routes/public.controller.ts) a GET with `hub.mode=subscribe` and matching `hub.verify_token` and returns the plain `hub.challenge` with HTTP 200. Confirm the saved state and response status without logging the query. An incorrect token yields 403. Use the [Meta webhook procedure](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/). Preserve existing settings if the endpoint is already shared.

| Login and deployed API settings | Manual console or API path and asset | Required subscription and independent readback |
| --- | --- | --- |
| Facebook Page · `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` · `BASE/public/webhooks/facebook` | Select the Facebook app → Webhooks → Page → Subscribe to this object or edit the existing subscription. Select the connected Page with the correct role and Page token. | Choose [`feed` and singular `mention`](https://developers.facebook.com/docs/graph-api/webhooks/reference/page/). Owned changes are `feed` with `item=comment`. External references arrive on `mention`. Verify app object `page` and `GET graph.facebook.com/v27.0/{page-id}/subscribed_apps?fields=id,subscribed_fields` for this app. [Page installation](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/) requires Page access, `pages_show_list` and `pages_manage_metadata`. |
| Instagram via Facebook Login · same Facebook settings · `BASE/public/webhooks/instagram` | Select the Facebook app → Instagram → API setup with Facebook login → Webhooks → Instagram. Confirm the linked Page and its public professional Instagram account. | Select `comments` and plural `mentions`. Verify the app's Instagram fields in the dashboard, then read the linked Page's `subscribed_apps` as above. Webhook entry ID must match the Instagram professional account. `feed` is insufficient. |
| Instagram via Instagram Login · `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` · `BASE/public/webhooks/instagram-standalone` | Select the app with that Instagram product ID → Instagram → API setup with Instagram login → Configure webhooks → Configure → Save → Manage. Select the direct public professional account. | Choose `comments`, which [includes mentions](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields). No separate mention or Page field. Verify the dashboard manually and `GET graph.instagram.com/v27.0/me/subscribed_apps?fields=id,subscribed_fields` with its Instagram user credential. Match `me.user_id`. |
| TikTok Business · `TIKTOK_BUSINESS_CLIENT_ID`, `TIKTOK_BUSINESS_CLIENT_SECRET`, `NEXT_PUBLIC_BACKEND_URL` · `BASE/public/webhooks/tiktok-business` | Select the exact Business developer app → App Detail → Basic Information. Confirm the authorized business account's `open_id`. Use the [Accounts webhook API](https://business-api.tiktok.com/portal/docs/accounts-api-webhooks-guide/v1.3) below. | Check `COMMENT`, `BRAND_MENTION` and `DIRECT_MESSAGE` separately. No Verify Token. When the route is enabled and client settings are present the backend echoes a valid GET `challenge`. |

**Instagram caveat.** The [Instagram setup guide](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup) directs linked users to the Page edge. The [Page reference](https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps) and [app reference](https://developers.facebook.com/docs/graph-api/reference/app/subscriptions/) restrict Instagram configuration. Postiz checks the app and attempts the linked Page operation. Always configure the dashboard first and confirm signed delivery for both fields on the actual account. A Page-only response cannot prove coverage. Keep to authorized on-demand reads if coverage cannot be established. The two Instagram paths form a shared signature-verification group. Coordinate one existing Instagram object destination where applicable and verify each signing identity. Confirm actual direct-login mention payloads independently.

### Install or renew the asset subscription

**Automatic in Postiz.** With the appropriate gates enabled, Postiz checks and saves access and subscriptions when connecting an account, selecting an asset or saving new credentials. Switching channels reuses verified results for the current binding. Missing or outdated records trigger a fresh check. Live directories and on-demand views still request content from the provider. The daily check also covers accounts without a working subscription and attempts repairs using the same provider checks as account connection. A token refresh cannot acquire missing permissions. For confirmed missing consent, the owner uses **Reauthorize** on the same channel with its original login. Verify grants, Page tasks, account identity and eligibility separately. Do not unlink to refresh authorization. The dispatcher consumes verified coverage. Use the relevant tab after a configuration change to check again. For Comments inspect the authenticated response to `GET /social-comments/{integrationId}/capabilities` for `read`, `manage` and `mode`. For Mentions inspect `GET /social-comments/{integrationId}/mentions` and compare the saved generation and coverage with step 4. Use only the owner’s authorized session and retain no response bodies.

- [Page](../libraries/nestjs-libraries/src/database/prisma/social-comments/facebook.ts) and [Instagram](../libraries/nestjs-libraries/src/database/prisma/social-comments/instagram.ts) inspect the relevant asset's `/me/subscribed_apps`. Facebook-based logins also inspect active app fields via `GET graph.facebook.com/v27.0/{app-id}/subscriptions`. Postiz reads the matching app's fields, unions them with the required field, POSTs `subscribed_fields` when needed and reads back. Page and linked Instagram share that Page. Confirm the union still includes all original fields such as `messages`, `messaging_postbacks` and fields used by rules. A transient error may preserve previously verified saved results. An invalid or missing profile ID can trigger HTTP 502. Retry verification before changing consent. A confirmed different identity or revoked read grant stops saved reads and intake for the affected binding. Check current delivery separately.
- **Owner, TikTok inventory.** In the protected client use `GET https://business-api.tiktok.com/open_api/v1.3/business/webhook/list/` with `app_id`, `secret` and one `event_type` per request. Require HTTP success, business `code=0`, exact app/type and the intended HTTPS callback. Check any `item_list` against the recorded videos. A restriction limits collection. Observe it even if other videos are readable on demand.
- **TikTok readback failure.** If the read times out, fails, returns malformed data or identifies another app or event, stop installation. No new `BRAND_MENTION` subscription has been verified. A still-authorized binding can continue receiving events for its previous verified scope. Retry readback and reconcile any mismatch before changing the configuration.
- **Installation follows the enabled resource.** The [TikTok adapter](../libraries/nestjs-libraries/src/integrations/social/tiktok.subscription.ts) may install `COMMENT` with TikTok comments or `BRAND_MENTION` with TikTok mentions after an exact successful lookup with omitted, null or empty callback and no item restriction. It reads back after installation. For manual setup, keep the resource off until the owner has verified the callback. Under the same empty and unfiltered conditions, use `POST https://business-api.tiktok.com/open_api/v1.3/business/webhook/update/` with JSON fields `app_id`, `secret`, `event_type` and `callback_url` from the table. Require code zero and repeat all three reads. Never attempt to clear filters by omitting them. A failed or ambiguous lookup is a stop condition.

| TikTok record | Delivery to verify on the same callback |
| --- | --- |
| [COMMENT](https://business-api.tiktok.com/portal/docs/create-or-update-a-tiktok-account-webhook-configuration/v1.3) | [`comment.update`](https://business-api.tiktok.com/portal/docs/comment-update-event/v1.3) for a covered owned video. Verify the account, video and comment ID. A new visitor top-level insert can qualify for a public rule. |
| [BRAND_MENTION](https://business-api.tiktok.com/portal/docs/subscribe-to-mentions-via-webhooks-api/v1.3) | `brand.mention.event` for a caption or comment. Match `content.open_id_of_mentioned_user`. Allow up to three hours for events and independently allow 24 hours after authorization before judging history. |
| [DIRECT_MESSAGE](https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3) | Preserve `im_receive_msg` and `im_send_msg`. Full TikTok DM mode (`DIRECT_MESSAGES_ENABLED=true`, `DIRECT_MESSAGES_TIKTOK_ENABLED=true`, `DIRECT_MESSAGES_WEBHOOKS_ONLY=false`) can install this record. Confirm `im_receive_high_intent_comment` separately if approved. Neither a normal comment nor a mention grants private eligibility. |

### Trace, diagnose and roll back

**Local evidence.** The [release test](../tests/social-comment-release.test.ts) validates a synthetic challenge, signed DM delivery before and after a simulated field change and its reversal, and a real local Temporal import. The [TikTok suite](../tests/social-comment-tiktok.test.ts) checks three distinct records, scope conflicts, failed reads and ordinary messages with comment and mention flags disabled again. See [reproduction](social-comment-acceptance.md). No provider-side changes occur in these checks.

**Optional live check, owner only.** Use a consenting test visitor on an approved disposable asset. Disable customer-facing rules on that asset unless they are the feature being checked. Record UTC time, environment, login, object/field, a pseudonymous event reference and status. Generate one new owned comment and one eligible external mention separately. Confirm the provider's delivery history and ingress request status. [Postiz](../libraries/nestjs-libraries/src/database/prisma/automations/automation.service.ts) verifies the unmodified body, resolves signing provider and account and checks the active channel binding and permissions. Confirm the authorized channel in **Comments** or **Mentions** and open the original. Check existing DM delivery independently. A replay of the identical provider event should yield one message, no extra rule response and no double alert. For example, a safe trace can read `10:15Z dev / facebook / feed.comment / sample-A / POST 200 / expected channel / one discussion / replay unchanged`. Keep real account IDs, bodies, URLs with query strings and signature material out of diagnostic records.

| Observation | Stop, inspect and recover |
| --- | --- |
| Verification fails or route is absent | Check public HTTPS and trusted chain, proxy prefix, GET/POST routing and matching app. Compare the Meta token versions securely. TikTok requires its client settings and active intake. A disabled POST route can yield 404. Re-verify before selecting fields. |
| 403 on POST | Check the app secret version, correct login and untouched body and headers. Meta uses `X-Hub-Signature-256` over raw bytes. TikTok uses `tiktok-signature` with timestamp, period and raw bytes, within 300 seconds. Check clock skew and proxy rewrites. The rejected-webhook log is rate-limited. Never bypass verification. |
| 400 or 500 | Invalid signed JSON can give 400. Processing failure can give 500 and `[automations] could not process signed webhook`. Inspect service readiness and the first internal failure, correct it, then check provider retries. Avoid resending a write whose outcome is unknown. |
| 200 but no row | Acknowledgement alone is insufficient. Check publication and permissions, app and asset fields, verified signer, connected account, content scope, privacy, worker status and channel access. Inspect archived mode and checkpoints in step 4. Recheck quotas before retrying a failed read. Restore missing grants only when confirmed. |
| Duplicates | Compare the pseudonymous app, event and channel across ingress retries and competing subscriptions. Check that repeated deliveries update one authorized item. Pause affected outbound rules and escalate repeated writes with timestamps and redacted evidence. Do not erase deduplication state. |

**Owner rollback, one resource at a time**

1. Pause the new rule or feature. Disable the affected resource before changing provider fields. Meta affects all three logins. For TikTok disable Comments and Mentions independently as needed. Restart under step 3 and confirm the effective configuration. Keep existing DM, automation, opt-out and privacy routes running.
2. Re-read the inventory. Remove only fields added by this change with no remaining consumers. Retain any fields added independently since the snapshot. In Meta Webhooks use **Unsubscribe** beside the individual new field, never the shared object. On an asset supporting replacement, use the same authorized `POST /v27.0/{asset-id}/subscribed_apps` with the complete retained `subscribed_fields` union and read it back. Preserve `feed` or `comments` where rules still use them. Direct Instagram has no separate mention removal. If replacement is unsupported, ambiguous or would leave no fields, stop and coordinate with the app owner. Do not delete the shared app subscription.
3. For TikTok, use the official [delete account webhook](https://business-api.tiktok.com/portal/docs/delete-a-tiktok-account-webhook-configuration/v1.3) or [delete mention webhook](https://business-api.tiktok.com/portal/docs/delete-a-mentions-webhook-configuration/v1.3) operation only for a newly created record. Require the current API form to target exactly the intended app plus `COMMENT` or `BRAND_MENTION`. Stop if the operation is broader. Leave `DIRECT_MESSAGE` intact. Restore a previously changed callback and its exact original scope only through the approved update procedure. Confirm all three reads again.
4. Restore any prior callback and verification settings with all consumers' agreement. Repeat the handshake if changed. Verify a new DM and the original automation behavior, then confirm the retired event no longer creates inbox work. Save a redacted before/after comparison. If a shared consumer regresses, restore its recorded fields immediately and leave the new feature disabled.

## Startup recovery

### Stop the loop and find the first error

**Owner.** If deployment stalls, suspend other release attempts and keep the write freeze. Before scaling down, collect the pod name, namespace, timestamp, container ID, configured image, resolved digest, matched source SHA and config version. Use [current and previous logs](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_logs/) in a protected console. Do not forward raw logs. Store them only in `INCIDENT`, a private restricted directory under the incident retention policy. Disable command tracing.

```bash
umask 077
postiz_kubectl get pod "$POD" -o custom-columns='POD:.metadata.name,IMAGE:.spec.containers[0].image,DIGEST:.status.containerStatuses[0].imageID,EXIT:.status.containerStatuses[0].lastState.terminated.exitCode,RESTARTS:.status.containerStatuses[0].restartCount'
postiz_kubectl logs "$POD" -c postiz --timestamps > "$INCIDENT/current.log"
postiz_kubectl logs "$POD" -c postiz --previous --timestamps > "$INCIDENT/previous.log"
for file in "$INCIDENT/current.log" "$INCIDENT/previous.log"; do
  awk '/\[startup-sync\] cwd=/{active=1}
       active && /P[0-9][0-9][0-9][0-9]|Error:|ERROR:|FATAL:|[Ww]arn|data loss|permission denied|must be owner/ {
         print FILENAME, "first diagnostic line", NR
         exit
       }' "$file"
done
```

A missing previous container is normal on a first attempt. If the pod disappeared, use the approved log archive for that pod UID and digest. Inspect the indicated line and preceding context locally. Capture only the error code, relation, operation, time and redacted cause. The final `ELIFECYCLE` and `[startup-sync] schema sync FAILED` lines are consequences. `refusing to start` confirms the gate blocked the application. If sync already reported success, investigate runtime preparation, nginx, PM2 and dependency readiness separately.

For the reviewed single-replica deployment, with downtime approved and reconcilers paused, use `postiz_kubectl scale deployment/postiz --replicas=0` and verify `postiz_kubectl get pods -l app.kubernetes.io/name=postiz` shows no active instance. A rollout pause alone does not stop a crash loop. If another controller restores the pod or other writers remain, stop and coordinate. Preserve the failed database and the pre-release backup independently. Re-run the read-only checks in step 2 against the actual attempted database.

### Diagnose before retrying

| First problem | Owner or DBA command and expected result | Corrective action and stop condition |
| --- | --- | --- |
| Connectivity, wrong database, authentication or TLS, for example P1001, P1000 or P1011 | From the same network boundary use `pg_isready -d "service=$PGSERVICE"`, then `psql -X -v ON_ERROR_STOP=1 -f k8s/social-comment-preflight.sql` as the startup identity. Expect correct primary, database, role, schema and TLS policy. Readiness alone does not authenticate. | Correct routing, DNS, port, binding, secret version or trust chain with the owner. Recheck the exact `DATABASE_URL` target through secure configuration. Do not weaken TLS. Stop if database identity is uncertain. |
| Insufficient privilege or `must be owner of table AutomationRun` | Preflight must confirm schema USAGE and CREATE, actual owner privileges on `AutomationRun` and REFERENCES on `Integration`. When upgrading an existing comment release, verify ownership of `SocialCommentArchive` with the step 2 query. Compare target table owners with the approved baseline. | Restore the intended startup role or have the DBA restore its specific missing rights. SELECT or ordinary DML grants do not confer ALTER rights. Do not grant blanket superuser access. On the disposable fixture, `denied / viewer` lacked CREATE and ownership. Switching the fixture connection back to its original owner fixed the issue. |
| `must be owner of type DirectAttachmentState` or missing enum privileges | Check the preflight type owner, `owner_privileges` and labels under the startup role. Compare the upload table and its indexes with step 2 in case the push partially completed. | Stop and have the DBA restore the approved type-owner role for startup. A schema CREATE or type USAGE grant alone is insufficient. Recheck the role and both diffs, then follow the controlled resume procedure. Leave all existing labels and rows intact. |
| Lock wait, timeout, deadlock or competing rollout | Recheck [locks](https://www.postgresql.org/docs/17/monitoring-locks.html) and `pg_blocking_pids` in preflight. In psql run `SHOW lock_timeout; SHOW statement_timeout;` and inspect `SELECT pid,phase,blocks_done,blocks_total FROM pg_stat_progress_create_index WHERE datname=current_database();`. | Identify the competing client with its owner. Let valid work finish and schedule an adequate index-build window. Confirm no blocker, invalid index or conflicting process before one retry. Escalate unidentified or persistent locks. Do not terminate sessions blindly. |
| Existing null, duplicate, relation or constraint failure, for example P2002 or P2003 | Use the checks below on the implicated object. Expect zero invalid rows or groups. No manual backfill is required. The new consent flag defaults to false for existing archives. | Treat violations as evidence of another revision, drift or partial state. Preserve the data. Escalate ambiguous identity, ownership or duplicate choices. Never infer prior private or public sends. |
| Data-loss prompt, unexpected drift, interrupted DDL or partial sync | Run both `compare_schema` checks and inventory tables, columns and indexes using preflight. Compare with `git diff "$OLD" "$RELEASE" -- "$schema"` and verify backup restoration. | Stop on warnings, lossy changes, invalid objects or unexplained differences. If only an understood subset of additive work remains, rehearse the same startup on an isolated copy first. Otherwise require reviewed forward repair or database recovery. |

**DBA, read-only constraint investigation.** Run only the relevant queries after confirming the tables and columns exist. The first two examples check keys introduced on new tables. The last checks a new relation to an existing table. For another constraint, inspect its actual definition and use its exact key columns and parent. Use count-only results. Review sensitive rows privately with the data owner if counts are nonzero.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT count(*) AS missing_required
FROM "SocialComment" WHERE "generation" IS NULL OR "platformCommentId" IS NULL;
SELECT count(*) AS duplicate_groups FROM (
  SELECT 1 FROM "SocialComment" GROUP BY "integrationId","platformCommentId"
  HAVING count(*)>1
) AS conflicts;
SELECT count(*) AS missing_integration FROM "SocialCommentArchive" a
LEFT JOIN "Integration" i ON i.id=a."integrationId" WHERE i.id IS NULL;
SELECT conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid='"SocialCommentArchive"'::regclass;
COMMIT;
```

If unexpected data needs repair, freeze writers and reproduce on a restored isolated copy. Have the DBA and owner approve a mapping from authoritative records for every affected row. Stage any newly required values in a nullable expansion first, preserve original rows, reconcile keys and parent links in reviewed bounded batches, then check totals, zero violations and validated constraints. Require a reviewed repair specific to the observed drift and a successful full startup rehearsal before touching the original. This release requires **no** staged backfill script. There is no automatic choice of a surviving duplicate or missing parent.

### Resume, disable or recover

**Controlled resume.** After the cause is fixed, backup verified, competitors cleared and schema differences explained, confirm the deployment still names the intended digest. If scaled down under this procedure, `postiz_kubectl scale deployment/postiz --replicas=1` then `postiz_kubectl rollout status deployment/postiz --timeout=300s`. Allow one controlled attempt. Expect a successful startup-sync message. Stop again if it fails. Repeat step 4, check preserved counts, access boundaries, subscriptions, job progress, ordinary publishing, analytics and messages. Restore frozen writers and controllers only when the checks pass.

**Feature disablement.** Turn off the affected resource in step 3 while retaining the compatible image and data. After restart, the inbox blocks new and saved reads, writes, webhook processing for that resource and scheduled or queued inbox work. It keeps grants, provider subscriptions and archived data. In-flight sends cannot be recalled. A shared webhook or Temporal cron can still serve other consumers. Check messaging, publishing and independent automation separately. Pause affected rules explicitly and use [webhook rollback](#trace-diagnose-and-roll-back) if needed. Never clear queues or history to silence a feature.

**Application rollback.** Every image restart runs that image's own schema push. Compare the real schema against the proposed rollback revision *before* changing the image. Rehearse that entrypoint on an isolated current copy, including populated new tables, application compatibility and in-flight workflows. Require a non-destructive result and preserved data. An image from `f32e36d32` or earlier can try to remove `SocialCommentUpload` or rebuild the enum without `remote`. It cannot interpret remote attachment rows. Check the preflight count of remote attachments and, only when the table exists, run `SELECT count(*) FROM "SocialCommentUpload"` under the freeze. Even zero counts do not authorize dropping the table or enum value. Preserve the private objects, unconfirmed sends and cleanup metadata. The pre-feature image can also propose removing other new tables or columns. The earlier `71e3ec87d` image can also propose dropping the two new archive columns and cannot resume the newer pagination format. Treat that rollback as unsafe. Prefer a compatible forward fix. Only after successful review set `IMAGE` to the approved compatible digest, restore its matched config, repeat the image rollout in step 3 and verify step 4.

**Database recovery.** If data integrity is uncertain, keep all writers stopped. Preserve the failed instance. Restore a verified [backup](https://www.postgresql.org/docs/17/app-pgdump.html) or point-in-time snapshot to a separate isolated target as in step 1, with the [matching roles and restore checks](https://www.postgresql.org/docs/17/app-pgrestore.html). Reconcile subsequent writes, publishing receipts, rule and DM outcomes, privacy withdrawals and Temporal state before reconnecting anything. Require owner approval of the recovery point, reconciled data and compatible image. Switch the database binding through the managed secret process only after isolated verification. Repeat steps 2–4. Stop on any unresolved delivery or data discrepancy.

**Never force a reset, accept data loss, drop data, skip startup synchronization or start the services behind a failed gate.**
