# 13: Preserve scheduled media and platform publishing settings

**What to build:** Keep existing media and scheduled attachments usable, and submit the publishing settings the merchant saved before upgrading.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Open existing Azure media and a narrated video through the normal media entry points with local storage. Verify the assets remain playable or retrievable and usable as post attachments.
- [x] Replace an attachment on a scheduled recurring post. Verify the post identity, recurrence and exact scheduled timestamp down to milliseconds, and confirm the publishing substitute receives the replacement.
- [x] Load a historical Instagram draft and in-flight publishing data. Verify the saved AI Disclosure, Collaborators and Location in the applicable provider requests. Restore offline English and Chinese AI Disclosure translation checks.
- [x] Exercise Instagram account lookup diagnostics using a local provider substitute. Observe the expected diagnostic on lookup failure and a functioning supported success path.
- [x] Verify Mastodon delivery and its persisted receipt through the existing local workflow or provider suite. Keep viewer-visible presentation on real platforms for external acceptance.

## Local results

The media library listed two historical Azure records in PostgreSQL 17. Their status URLs returned ready, and anonymous reads from the local Blob service returned a decodable PNG and an MP4 with H.264 video and AAC narration. Replacing the image through `PUT /public/v1/posts/:id/attachments` preserved the post ID, seven-day recurrence and the entire scheduled timestamp including the `.678` fraction. The running `postWorkflowV112` uploaded the replacement MP4 byte for byte, submitted a single Mastodon status and saved the platform receipt. A fresh calendar request returned `PUBLISHED`, release ID `receipt-13`, and the synthetic instance’s status URL. The rehearsal stopped the test workflow after this first recurring publication. [Two end-to-end cases](../evidence/13/ca926d49e-workflow.log) · [Rehearsal](../rehearsals/13/media.spec.ts)

The calendar returned the historical Instagram draft’s normalized AI disclosure with its collaborators and location. The Facebook Login feed request carried all three. The in-flight carousel fixture also preserved both collaborator handles and the location on the parent container. The English and Chinese disclosure labels were “Made with AI” and “由 AI 制作”. All 132 cases in the nine focused suites passed. Viewer-visible presentation with real platform accounts remains pending external acceptance. [Focused suites](../evidence/13/ca926d49e-guards.log)

Instagram Standalone previously returned an undefined account ID after Graph rejected the account lookup. Authentication and refresh now require an account ID. On a rejected account lookup, diagnostics include the HTTP status and Graph error code. The existing missing-scope diagnostic still records the limited account lookup response. The success cases resolved an account on authorization and refreshed its token. [Failure on the original candidate](../evidence/13/instagram-lookup-red.log) · [Verified cases](../../../tests/instagram-account-lookup.test.ts)

The SHA-pinned security runner passed 16 release cases, all 15 legacy assertions, and 6 Chromium cases. [Summary](../evidence/security/ca926d49eca9ad45fb4d818ef676c3d704579c6b/summary.txt) · [Release](../evidence/security/ca926d49eca9ad45fb4d818ef676c3d704579c6b/v2262.log) · [Legacy](../evidence/security/ca926d49eca9ad45fb4d818ef676c3d704579c6b/legacy.log) · [Chromium](../evidence/security/ca926d49eca9ad45fb4d818ef676c3d704579c6b/browser.log)

The integration merge `06ee5f6eec563ecf4553325ad454116655eae0a0` also passed both end-to-end scenarios and the 16 release, 15 legacy and 6 Chromium checks. [Workflow and draft](../evidence/13/06ee5f6ee-workflow.log) · [Security rerun](../evidence/security/06ee5f6eec563ecf4553325ad454116655eae0a0/summary.txt)

## Reproducing the rehearsal

From the repository root with installed dependencies and a generated Prisma Client, use a dedicated local PostgreSQL database and installed Temporal CLI. The sample uses the cached PostgreSQL 17 image. The test starts its own ephemeral Temporal server and HTTPS Blob service. The checked-in video contains the synthetic spoken phrase “A blue slide.” The test reads the codecs with `ffprobe`.

```sh
docker run --pull=never -d --name postiz-v2262-13-pg -p 127.0.0.1:55413:5432 -e POSTGRES_USER=postiz -e POSTGRES_PASSWORD=synthetic-local -e POSTGRES_DB=postiz_v2262_13 postgres:17-alpine
export DATABASE_URL='postgresql://postiz:synthetic-local@127.0.0.1:55413/postiz_v2262_13'
export TEMPORAL_CLI="$TMPDIR/temporal-sdk-typescript-1.15.0"
pnpm exec prisma db push --skip-generate --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma
pnpm exec vitest run --maxWorkers=1 --reporter=verbose --config .scratch/postiz-v2.26.2-implementation/rehearsals/13/vitest.config.mts media.spec.ts
pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/azure-narrated-slides.test.ts tests/replace-scheduled-attachments.test.ts tests/instagram-ai-disclosure.test.ts tests/instagram-location.test.ts tests/instagram-location-settings.test.tsx tests/instagram-ai-settings.test.tsx tests/instagram-account-lookup.test.ts tests/i18n-made-with-ai.test.ts tests/mastodon-delivery.test.ts
```

[Parent specification](../spec.md)
