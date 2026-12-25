# Social comment release · Local acceptance

**Version 1.5 · Squashed release and upgrade checks** · [Platform App Review Guide](platform-app-review-guide.md) · [Deployment and Recovery Guide](social-comment-deployment-and-recovery.md)

The release is a single commit on top of the reviewed `main` revision. Use the full release SHA from the handoff. A depth-two checkout of that SHA includes everything the [offline checks](#reproduce-offline) need from Git. The earlier Postiz revisions below identify historical runs and may be absent from a fresh clone.

| Revision | What was checked |
| --- | --- |
| `1af0ed203eabc324d7a0f9222ea72bc2539a9e9b` | Release parent and upgrade fixture. Its Prisma schema is identical to the one rehearsed at `281743500be18bbad5b6af10a51024db32e10271`. |
| `71e3ec87d2e8ba80b8f84bb1fbd78c8cc23a0d8e` | Earlier handoff used to reproduce the 14 review cases and rehearse an upgrade of an existing comment archive. |
| `f32e36d32fccbd3dacb7e3b59bb5640d5d7152a9` | Historical test results below. The current release adds `SocialCommentUpload` and `DirectAttachmentState.remote`. |
| FBR `60af84b84c04a1bece8e47d5d881347ac51b89c7` | Earlier dev ConfigMap with 17 keys. This was the baseline for the original rehearsal. |
| FBR `40cd782e0d98c856948e62d1910c64ca3ba3f318` | New dev ConfigMap with six explicit false values. [Static check](#static-fbr-check) only. No cluster changes. |

## Verify the six inbox settings

Use the [deployment contract](social-comment-deployment-and-recovery.md#3-configure-and-deploy-with-optional-features-off) and the full Postiz release SHA in the handoff. Record actual results and skips for that SHA separately from the historical counts below. Check these cases with local provider fixtures and disposable services.

| Configuration | Expected result |
| --- | --- |
| All resources off, even with optional settings or old grants | No menu. A direct page visit redirects to `/launches`. Disabled requests, saved links, callbacks and queued work cannot access the resource. Grants, saved data and independent message delivery survive. |
| Meta only | Page and both Instagram logins support Comments and Mentions with effective grants. Verify the extra Page consent, asset field union, direct Page role guidance and optional linked Instagram likes. |
| TikTok comments only | Both comment scopes are requested together. Missing management keeps authorized reads, intake and a reauthorization prompt. Existing filters and other callback settings survive. |
| TikTok mentions only | Only eligible caption mentions appear. No comment actions, switcher or comment alerts. The dispatcher can run. |
| Both TikTok resources | Comment mentions and replies require their actual grants. Verify the selected tab on a saved link. Test high-intent private replies with full TikTok messaging (`DIRECT_MESSAGES_ENABLED=true`, `DIRECT_MESSAGES_TIKTOK_ENABLED=true`, `DIRECT_MESSAGES_WEBHOOKS_ONLY=false`) and independent bell settings. |

## Reproduce offline

Use a clean disposable checkout of the release and its parent, a private generated Prisma client, existing project dependencies, cached Corepack pnpm 10.6.1 and an installed Chromium executable. Do not use developer env files or inherited service settings. Use the local Docker socket `/var/run/docker.sock` with cached `postgres:17-alpine`, `redis:7-alpine` and `temporalio/admin-tools:1.28.1-tctl-1.18.4-cli-1.4.1` images. The historical run at `f32e36d32` used Node 22.22.3, below the 22.23.4 image pin, Prisma 6.5.0, Vitest 4.1.12 and local Chrome. The Node mismatch emitted a warning. No packages or images were downloaded.

In a fresh Bash session, set `RELEASE` to the approved full Postiz SHA and run the checks from the root of a clean repository. Run each group serially if using one checkout. Each runs the [same script](../k8s/tests/social-comment-release.sh) against its own disposable services, generates the local client during startup and removes its containers on exit. Omitting the group runs both with separate database copies. Do not generate concurrently in the same checkout.

```bash
set -eo pipefail
BASE=1af0ed203eabc324d7a0f9222ea72bc2539a9e9b
test "$(git rev-parse HEAD)" = "${RELEASE:?full Postiz release SHA required}" || exit 1
test "$(git rev-list --parents -n 1 "$RELEASE")" = "$RELEASE $BASE" || {
  echo "Expected the release and its single parent $BASE. Check the SHA and checkout depth." >&2
  exit 1
}
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
test "$(git rev-parse "$RELEASE:$schema")" = fb85c09867060c0be1fc13c14c76cf4fe9236c5a || exit 1
checkout_state=$(git status --porcelain)
test -z "$checkout_state" || exit 1
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export COREPACK_ENABLE_NETWORK=0 NPM_CONFIG_USERCONFIG=/dev/null
export CHECKPOINT_DISABLE=1 PRISMA_GENERATE_SKIP_AUTOINSTALL=1
node .scratch/local-ui-mock/smoke.cjs
corepack pnpm run prisma-generate
for group in comments regressions; do
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" CHROME_PATH="$CHROME_PATH" \
    bash k8s/tests/social-comment-release.sh "$group" || exit 1
done
corepack pnpm run typecheck:backend
corepack pnpm run typecheck:orchestrator
corepack pnpm run typecheck:frontend
git diff --name-only -z --diff-filter=ACMR "$BASE" "$RELEASE" -- '*.ts' '*.tsx' | \
  xargs -0 corepack pnpm exec eslint
git diff --check "$BASE" "$RELEASE"
```

The [preview smoke check](../.scratch/local-ui-mock/smoke.cjs) runs in memory and should report zero network calls. It checks Meta fields, separate TikTok comment and mention subscription readback and preservation of the message callback. The release script prints the checkout SHA and tool versions. Verify no unexpected skips. A standalone Vitest invocation without the fixture addresses, browser and Temporal settings can silently omit integration coverage. The test harness signs synthetic callbacks and drives authenticated NestJS HTTP requests against loopback PostgreSQL and Redis. Provider responses and time are controlled locally. Browser fixtures exercise rendered components in Chromium. Background tests drive production activities, and the release test bundles the actual orchestrator workflows on local Temporal.

For this release, use the [current schema checks](social-comment-deployment-and-recovery.md#2-inspect-the-database-before-any-startup). The pre-feature upgrade now adds 18 tables including the private upload table and its expiry index. Verify enum ownership before startup and all seven attachment states including `remote` afterwards, regardless of label order. Against `f32e36d32` expect the upload table and indexes and the enum addition only. Require Prisma diff exit 0 after startup and an unchanged snapshot of the original rows. Check the daily Temporal timer after a synthetic provider rate limit and verify that the previous DM subscription fields survive the retry.

## Verification before the squash

The final local run before squashing passed **1,235 Vitest cases across 79 files**, with no failures or skips. The totals include 528 comment, mention and locale cases, 480 direct message cases, 226 continuity cases and one Temporal workflow case. The 42 runtime contract checks passed separately. These runs used isolated services and simulated provider responses. Record the result of a new rehearsal against its own `RELEASE` SHA.

The workspace suite covers page boundaries after hiding, blocking and undoing either action. It also checks that deleted replies stay out of search excerpts during a stalled refresh and that later reply pages update when the platform returns the same cursor.

## Historical results for Postiz `f32e36d32`

**All 1,165 Vitest cases passed in 79 distinct files at `f32e36d32`. There were no failures or skips.** The two groups ran in separate checkouts with private Prisma clients. Both passed the same 42 runtime contracts, counted once outside the Vitest totals.

| Group | Tests | Duration | Observations |
| --- | ---: | ---: | --- |
| [Release workflow and rollback](../tests/social-comment-release.test.ts) | 1 in 1 file | 18.34 s | Verified Meta handshake, field merge, authorized history imported through dispatcher and child on `main`, owner-simulated field restoration, return to on-demand reads and three signed unread DMs in the same thread. |
| All other `social-comment-*`, `social-mentions*` and locale-union tests | 472 in 24 files | 327.19 s | All four logins, browser flows, actions, roles, delivery, archives and scheduling. TikTok cases include separate mention imports, reply verification and signed message delivery after rollback. |
| All `direct-message-*` tests | 468 in 31 files | 206.95 s | Read state, authorization, archive, delivery, recovery, deletion, media, composer, reactions, templates and real local Temporal file workflows. |
| Continuity and upgrade | 224 in 23 files | 50.70 s | Existing publishing, post rescheduling, analytics, preview annotations, channel grants, Meta automation, startup gate, offline DDL and recurring jobs. Exact file patterns are in the script. |

Backend, frontend and orchestrator typechecks passed. ESLint passed on all 42 TypeScript and TSX files changed since `71e3ec87d`. The whitespace check passed. The Next.js pages directory notice and JSDOM media pause warning were non-failing.

### What the matrix covers

| Area | Cases and evidence |
| --- | --- |
| Consent and isolation | [Page](../tests/social-comment-facebook.test.ts), [linked Instagram](../tests/social-comment-instagram-page.test.ts), [direct Instagram](../tests/social-comment-instagram.test.ts), [TikTok Business](../tests/social-comment-tiktok.test.ts) and [workspace](../tests/social-comment-workspace.test.tsx) cover cancellation, new scope requests, read-only archives, task and collaborator restrictions, denied likes, member loss, changing workspaces, expired links and TikTok management denial including HTTP 200 with business code 40001. |
| Delivery and coexistence | [Signed delivery](../tests/social-comment-delivery.test.ts) and provider suites exercise invalid signatures, account routing, delayed ancestors, replay, visibility and deletion, targeted lookup, empty vs missing data, subscription-only loss and independent TikTok app records with restricted scope. Messaging survives simulated Meta field restoration and disabling TikTok comment and mention processing. |
| Discovery, paging and limits | [Imports](../tests/social-comment-import.test.ts), [by post](../tests/social-comment-posts.test.ts) and provider suites check native, calendar and older posts, later-page replies, short continuations, TikTok duplicates beyond 500, actual fixture request counts, the 30-day boundary, both daylight-saving transitions, 429, 80001, 80002 and 40100, reset precedence, cooldowns, 1/2/4-minute fallback, four attempts across restart and incremental recovery. |
| Finding and answering | [Queries](../tests/social-comment-query.test.ts), [navigation](../tests/social-comment-navigation.test.ts), [sends](../tests/social-comment-send.test.ts), [templates](../tests/social-comment-templates.test.ts) and provider suites cover draft and attachment isolation, nickname insertion, uncertain writes, follow-up races, navigation and saved positions. |
| Team handling and moderation | [Handling](../tests/social-comment-handling.test.ts), [bulk hide](../tests/social-comment-bulk-hide.test.ts), [keywords](../tests/social-comment-keywords.test.ts) and Page cases cover concurrent members, manual visitor snapshots versus confirmed current matches, exclusions across pages, exact targets, 42 writes and eight skips from 50 choices, muted and blocked recovery, replay and independent like readback. |
| External references | [Mentions](../tests/social-mentions.test.ts), [workspace](../tests/social-mentions-workspace.test.tsx) and [browser](../tests/social-mentions-browser.test.ts) cover caption, comment and tag targets, access loss, privacy withdrawal, mention-only consent, read-only originals and unavailable previews. |
| Rules, private replies and alerts | [Automation](../tests/social-comment-automation.test.ts), [high intent](../tests/social-comment-high-intent.test.ts), [alerts](../tests/social-comment-alerts.test.ts), [DM read state](../tests/direct-message-read.test.ts) and [existing rules](../tests/meta-automation.test.ts) check independent outcomes, both TikTok event orders, one manual or automated opportunity, expiry and uncertainty, accessible links, default-off alerts, new-message grouping, 23:59 versus 24 hours, repeat summaries and hidden, blocked, muted, handled and inaccessible work. |
| Presentation | [Browser](../tests/social-comment-browser.test.ts), [media viewer](../tests/direct-message-viewer-browser.test.ts), navigation, selection and query suites exercise wide and narrow views, dialogs, keyboard focus, composition events, long input, Arabic RTL, media and zero, singular and plural results. [Catalog quantities](../tests/social-comment-query-locales.test.ts) and [locale union](../tests/i18n-locales-union.test.ts) check translations. |
| Regression defaults | [Publishing](../tests/publish-options-public-api.test.ts), [analytics](../tests/analytics-org-switching.test.ts), [preview annotations](../tests/autopost-preview-comments-ui.test.tsx), DM suites and existing automation checks run without requiring new comment permissions. |

### Review regressions

The original review found **14 failing cases in seven files** at `71e3ec87d`. A separate replay at `f32e36d32` passed all 14 in 45.73 s, including the Chromium case. The name filter excluded 207 unrelated tests. The full release totals count the permanent repository tests once and exclude this replay.

This optional replay needs the original review attachment and a repository that still contains both historical commits. Set these variables only for the replay and use a disposable checkout of `$APP` with its generated client.

```bash
APP=f32e36d32fccbd3dacb7e3b59bb5640d5d7152a9
PRIOR=71e3ec87d2e8ba80b8f84bb1fbd78c8cc23a0d8e
```

1. Export the seven files with `git show "$PRIOR:tests/<file>"` into a temporary `tests/` directory outside the repository. Use `social-comment-{automation,delivery,facebook,handling,import,tiktok}.test.ts` and `social-mentions.test.ts`.
2. Verify `comment-review-tests.patch` against SHA-256 `64f13aff7108de286d02edd08514523e7751a0a5e8a0ef821e25d3e7b3fea706`. In the temporary root, run `git apply --check` and `git apply` on the attachment. Copy the patched files unchanged into the disposable checkout as `tests/audit-*.test.ts`.
3. With a fresh schema, isolated loopback services and Chrome, run `corepack pnpm exec vitest run tests/audit-*.test.ts -t REVIEW`. Verify all 14 case names and outcomes. Keep these temporary files out of the release run.

Permanent regression coverage includes the following cases.

- [Instagram sends](../tests/social-comment-send.test.ts) withdraw restricted media and comments during validation. Signed stale events cannot revive them. A confirmed ID-only receipt waits for provider time from detail or delivery. A later visitor question stays visible. [Automated replies](../tests/social-comment-automation.test.ts) also use the provider timestamp.
- [Imports](../tests/social-comment-import.test.ts) preserve the initial cursor while scanning for new work after reauthorization or at the daily boundary. A visitor found on a later page invalidates an older completion request, even on a root that was already unhandled. [Recovery views](../tests/social-comment-query.test.ts) keep a hidden visitor root out of the channel-only filter.
- [TikTok](../tests/social-comment-tiktok.test.ts) merges both mention feeds in both sort directions, preserves the cursor after four unsuccessful attempts and observes the 1, 2 and 4 minute waits. A saved [mention continuation](../tests/social-mentions.test.ts) costs zero platform calls. Tests for lost reply receipts distinguish a matching signed Instagram echo or a matching public TikTok reply from unrelated evidence and check that no second write occurs.

- [Lifecycle](../tests/social-comment-delivery.test.ts) and [TikTok](../tests/social-comment-tiktok.test.ts) cases check removal of on-demand templates on account revocation, workspace deletion of write and high-intent records, and retention of verified mention coverage when readback fails or identifies another app or event.
- [Mentions](../tests/social-mentions.test.ts) distinguish Page roles, missing consent and reaction grants across saved reads. Disabled intake blocks archived handling for both individual IDs and all matching mentions.
- [Facebook](../tests/social-comment-facebook.test.ts), [handling](../tests/social-comment-handling.test.ts) and [history](../tests/social-comment-navigation.test.ts) cover deleted reply quotes, explicit replies to muted posts, publication order, nested replies and continued paging after a boundary leaves the results. Late arrivals use the original publication time from a detail lookup or later signed event. Daily checks resolve missing authors and timestamps even when a reply precedes its parent.
- Meta access checks for Facebook and both Instagram logins distinguish temporary identity failures from confirmed account changes. Incomplete profiles block the send and preserve authorized saved comments. Confirmed read denial stops saved reads and intake on the affected binding. Target-specific withdrawal and missing messaging consent are checked separately.
- [Daily checks](../tests/social-comment-import.test.ts) exercise a fresh directory alongside an exhausted continuation, confirmation of gaps even at unchanged counts, and missing ancestors on posts beyond the routine window.

### Recovery observations

The baseline rehearsal pushed the `281743500` schema into an empty cluster and seeded one row each for organization, integration, published post, preview annotation, rule, rule run, unread conversation and inbound message. It compared **every original column** before and after. Independent fresh and populated starts used the real container entrypoint with a marker command in place of nginx and PM2.

- A clean start and populated upgrade passed. The [read-only preflight](../k8s/social-comment-preflight.sql) showed 17 new tables, seven nullable columns and a valid nonunique index. Prisma diff returned 0.
- With a fixture role restricted to CONNECT, USAGE and SELECT, startup failed with exit 1 and `must be owner of table AutomationRun`. No marker was created. Preflight confirmed schema CREATE and ownership were absent. Diff against the candidate returned 2.
- Restoring the intended disposable database owner and starting normally succeeded. Repeated startup reported already in sync, diff returned 0 and all eight original rows matched, with legacy delivery states left null. A separate local `pg_dump -Fc` and `pg_restore --exit-on-error --single-transaction` round trip also preserved all eight. The runbook's diagnostic SQL ran on the fixture, including zero missing required keys, duplicate groups or missing parent rows. The revised caption and comment retry queries also ran against an independent disposable copy of the current schema.

**Existing comment archive upgrade.** A separate rehearsal extracted both Prisma schemas with `git show`. It seeded six linked synthetic rows in disposable PostgreSQL 17 at `71e3ec87d` (`Organization`, `Integration`, `SocialCommentArchive`, `SocialCommentPost`, `SocialComment` and `SocialMention`). Two pushes of the `f32e36d32` schema with `--skip-generate` preserved every original column and relationship. No reset or data-loss flags were used. Existing and new archives had `mentionNeedsManagementConsent` set to `false` (required boolean, default false) and `mentionReactions` set to SQL `NULL` (nullable `jsonb`, no default). A transaction verified a JSON round trip and rolled back the trial data. Both schema comparisons returned 0. The second push reported no changes.

## Static FBR check

Set `FBR` to the FBR checkout. From the release workstation, inspect only the tracked nonsecret manifest. This prints no configuration values.

```bash
git -C "$FBR" show 40cd782e0d98c856948e62d1910c64ca3ba3f318:azure/dev/kube/resource/app/postiz/04-postiz.yml | ruby -ryaml -e '
docs = YAML.load_stream(STDIN.read)
def select_resource(docs, kind, name)
  docs.find { |d| d["kind"] == kind && d.dig("metadata","name") == name &&
    d.dig("metadata","namespace") == "dev" }
end
data = select_resource(docs,"ConfigMap","postiz-config").fetch("data")
deployment = select_resource(docs,"Deployment","postiz").fetch("spec")
app = deployment.dig("template","spec","containers").find { |c| c["name"] == "postiz" }
raise unless docs.size == 5 && data.size == 23 && data.values.all? { |v| v.is_a?(String) }
raise unless %w[RUN_CRON NEXT_PUBLIC_BACKEND_URL DIRECT_MESSAGES_ENABLED DIRECT_MESSAGES_WEBHOOKS_ONLY].all? { |k| data.key?(k) }
flags = %w[META_COMMENTS_ENABLED INSTAGRAM_COMMENT_LIKES_ENABLED TIKTOK_COMMENTS_ENABLED
           TIKTOK_MENTIONS_ENABLED TIKTOK_COMMENT_TO_MESSAGE_ENABLED COMMENT_INBOX_ALERTS_ENABLED]
raise unless data.keys.grep(/COMMENT|MENTION/).sort == flags.sort
raise unless flags.all? { |key| data.fetch(key) == "false" }
raise unless app["envFrom"].map(&:keys) == [["configMapRef"], ["secretRef"]]
raise unless app.dig("envFrom",0,"configMapRef","name") == "postiz-config"
raise unless app.dig("envFrom",1,"secretRef","name") == "postiz-secret"
raise if app["command"] || app["args"]
raise unless deployment["replicas"] == 1 && deployment.dig("strategy","type") == "Recreate"
puts "FBR Postiz dev contract passed"
'
```

Expect five objects and 23 string keys in `postiz-config`. Compare with the original 17 at `60af84b84`. The six additional keys must all equal `"false"`. Verify the ConfigMap then Secret order, default entrypoint and one Recreate replica. The owner must verify actual overrides and apply any approved changes separately.

## Historical failures and verification boundaries

- With TikTok mentions alone, startup originally omitted the dispatcher. The [registration test](../tests/recurring-maintenance-workers.test.ts) failed, then passed after using the combined inbox intake gate. No extra comment scope was added.
- During the original rehearsal, the first shell pass stopped between groups after the runner was edited during execution. The committed runner separates the two groups. The first DM run had 23 composer failures. Standalone drawer fixtures lacked the required conversation ID. A focused reaction check reproduced the same issue. Supplying the public prop restored all 36 composer, viewer and reaction tests. Targeted filters excluded unrelated tests during diagnosis. The final counts exclude reruns.
- Local delivery checks use synthetic provider responses. The owner still needs to confirm signed Instagram reply fields and whether TikTok permits scoped readback for a particular external thread. Delivery stays uncertain without conclusive evidence.
- No live platform traffic, app review submission, real credentials, cluster checks, FBR application, image build or deployment. Production throughput, the complete packaged process startup, production Temporal cron timing, actual entitlement and signed deliveries still require owner checks. The reserved manual sync proposal is undeployed. No HTTP endpoint for that proposal was tested.
