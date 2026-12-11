# v2.26.2 staged candidate

| Input or artifact | Git object |
| --- | --- |
| Fork `main` at implementation start, intended first parent | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
| Upstream v2.26.2 commit, intended second parent | `4a398a461488914be4322df19af1d489c8c40d9f` |
| Upstream v2.26.1 content base | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` |
| Planning base of `impl/v2262-01` and `integration/postiz-v2.26.2` | `9d300f22f68935c81c6c02897958171e739e97cd` |
| Isolated projection with the fork tree `15e435b83209882152d4ad121d2db163bfffe953` | `39a7edab22a32df25c2a66e481d903fecccd157b` |
| First product commit on `impl/v2262-01` | `1e0c846049485e3c6afd982e7c6e1ab8878d183f` |
| Staged tree, including the original 22 planning files | `3ce63995d71683a8877bb3fac825638d174f2430` |

The staging commit descends from the planning base. Ticket 18 creates the final two-parent delivery commit from the integrated result using the parents above in order.

## Reproducing the content merge

Use a fresh, isolated checkout of the planning base. Git 2.50.1 produced 26 unresolved paths in the first merge and three modify/delete conflicts in the hunk-favored merge. Both `merge-tree` commands returned 1 as expected. The first output line of each contains a tree hash.

```sh
fork=0969bbe39ae9e44006f6eda49e686527a5aa81c0
base=12e34e52bc0dde0bbdcc0f352c06ed6bee49f137
release=4a398a461488914be4322df19af1d489c8c40d9f
projection=$(git commit-tree "$fork^{tree}" -p "$base" -m 'projection: stage the frozen fork tree on upstream v2.26.1')
test "$(git merge-base --all "$projection" "$release")" = "$base"
git merge-tree --write-tree --no-messages --name-only "$projection" "$release"
git merge-tree --write-tree --no-messages --name-only -Xours "$projection" "$release" > staging-tree.txt
staged=$(head -1 staging-tree.txt)
git diff --binary "$fork" "$staged" -- . ':(exclude).github/workflows/**' | git apply --index --whitespace=nowarn
```

`-Xours` preserves nonoverlapping edits in each file. The temporary projection SHA can vary with author and date. The hunk-favored tree from this run was `9e44e85a55f259b277fd55bddc3b824b36c090ac`. Finish the mechanical merges listed below, preserving the project’s existing formatting. For exact byte reproduction, the following tracked-file overlay contains only those eight paths. The two locale files and pinned lock can also be reconstructed by the rules below.

```sh
candidate=1e0c846049485e3c6afd982e7c6e1ab8878d183f
git restore --source="$candidate" --staged --worktree -- \
  .gitignore apps/backend/src/api/routes/{auth,posts}.controller.ts \
  apps/frontend/src/sentry.{edge,server}.config.ts \
  libraries/react-shared-libraries/src/translation/locales/{en,zh}/translation.json \
  pnpm-lock.yaml
test "$(git write-tree)" = 3ce63995d71683a8877bb3fac825638d174f2430
```

- Keep the fork’s `k8s` ignores and update the `fetch-gtm.mjs` comment to cover installation and build. Combine the `TrackService` and `ORG_INVITE_HEADER` imports. Add `SearchPostsDto` while keeping `BrowserScheduleCheck`, `CheckBrowserSchedulePolicy` and `CheckPolicies`.
- In both Sentry configs, prefer `SENTRY_ENVIRONMENT` to `NODE_ENV` and preserve the app version as the third argument.
- The fork and release added 171 and 44 unique translation keys respectively to each of English and Chinese. The initial hunk merge missed 39 upstream keys in each. Append those missing key/value pairs in upstream object order. Both results parse as JSON and have exactly the union of the two parents’ keys (1,307 per locale). `i18n.lock` merged cleanly.
- The integrated `package.json` matches the Wayfinder trial manifest byte-for-byte. Seed the lock from the generated trial lock (`94af7a8e2132ae54245e858778c6ab21531d9a85:pnpm-lock.yaml` in the isolated Wayfinder clone). Running `corepack pnpm install --offline --lockfile-only --ignore-scripts` with the project's pinned pnpm 10.6.1 yielded SHA-256 `0dad862136391e1085cbe33723b8a335c9a3344725a4bcb92b09f30528c5d1db` again. The root `ws` resolves to 8.23.2. The release manifest changes three selectors in total, the direct dependency plus `engine.io-client>ws` and `viem>ws`. The Wayfinder phrase “three overrides” counts the direct dependency. Node was 22.22.3, which produced the project's engine warning for 22.23.4.

## Conflict ownership and clean callers

All 26 conflicts matched the previously observed paths. The table assigns the remaining integration work to the existing implementation tickets. The product rules for these files are in the [parent specification](../../spec.md#implementation-decisions).

| Conflicted paths | Resolution or implementation ticket |
| --- | --- |
| `.github/workflows/{build-containers,build,codeql}.yml` | Preserve removal. `release-from-tag.yml` was an additional clean upstream addition explicitly excluded by the fork decision. |
| `.gitignore`, `auth.controller.ts`, `posts.controller.ts`, both Sentry configs, English and Chinese `translation.json`, `pnpm-lock.yaml` | Mechanical merge described above. |
| `no.auth.integrations.controller.ts`, `integration.service.ts`, `permissions.service.ts`, `continue.integration.tsx` | 03–05 reconcile provider state, the locked dashboard writer and issuer-owned batch selection. |
| `media.controller.ts`, `polonto.tsx`, `generate.image.tool.ts`, `media.service.ts` | 09 combines linked credit IDs with the Azure and generated-media storage paths. |
| `auth.service.ts`, `register.tsx`, `track.service.ts`, `use.track.tsx` | 07 and 15 reconcile the existing merchant and invitation paths with registration and first-payment attribution. |
| `posts.repository.ts`, `posts.service.ts` | 11–13 retain workflow and edit locks, implement calendar search, and preserve scheduled attachments. |
| `notification.service.ts` | 14 integrates eligible review invitations with the fork’s digest deduplication. |

Six paths that merged cleanly accounted for eight TypeScript diagnostics in the earlier whole-file fork-favored trial. They remain necessary review targets even when a candidate typechecks.

| Clean caller | Contract to check | Ticket |
| --- | --- | --- |
| `apps/backend/src/api/routes/integrations.controller.ts` | Batch `saveProviderPages`, organization quota and partial results | 04 |
| `apps/backend/src/api/routes/public.controller.ts` | `identify` and the single-event `track` contract | 15 |
| `apps/backend/src/api/routes/users.controller.ts` | `identify` and the single-event `track` contract | 15 |
| `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` | `createConnectLink` with issued `allowMultiple` | 05 |
| `libraries/nestjs-libraries/src/chat/tools/integration.connect.tool.ts` | The same `allowMultiple` issuance argument | 05 |
| `libraries/nestjs-libraries/src/services/stripe.service.ts` | First-payment delivery outcome and strict retry behavior | 15 |

## Observations at the first product SHA

- The projected comparison counted 131 upstream paths, 1,296 fork paths and 81 touched by both. Excluding planning documents, the staged tree differs from the fork in 123 paths (all in the release delta) and from upstream in 1,295. All 1,215 fork-only paths retain the fork content. 49 of 50 upstream-only paths match upstream exactly. The remaining one is the explicitly removed `release-from-tag.yml`. `git ls-tree -r HEAD .github/workflows` is empty.
- Eight upstream-touched paths equal the fork at this stage. Six are absent Actions workflows (`build-containers`, `build`, `codeql`, `deploy-aws`, `release-from-tag`, `staging-conflicts`). `permissions.service.ts` and `notification.service.ts` are assigned above.
- `prisma migrate diff --from-schema-datamodel <first-parent-schema> --to-schema-datamodel libraries/nestjs-libraries/src/database/prisma/schema.prisma --script` exited 0. It emits three `ALTER TABLE` statements with exactly eight columns. `User.reviewAskCount` is required with default 0. `User.reviewAskedAt`, `reviewBannerClosedAt`, `reviewClickedAt`, `reviewOptOutAt`, `Credits.mediaId`, `Credits.source` and `Post.publishedAt` are nullable. The fork's 97 models and index declarations are preserved. [Generated SQL](schema-diff.sql)
- On this hunk-favored candidate, `corepack pnpm run typecheck:frontend` exited 2 with 7 diagnostics, `typecheck:backend` exited 2 with 17, and `typecheck:orchestrator` exited 2 with 10 (repeated from the backend). The detailed logs identify open integration work in the channel callback and batch UI, registration, media, calendar search and attribution. [Frontend](typecheck-frontend.txt) · [Backend](typecheck-backend.txt) · [Orchestrator](typecheck-orchestrator.txt)
- Ticket 02 ran both batches at this SHA. The first v2.26.2 run passed 10 of 15 non-browser assertions. Five failed across rows 1, 2, 3, 8 and 10. The first legacy run passed 14 of 15. The first browser run stopped at local server setup with `listen EPERM` on 127.0.0.1, before running its assertions. The three process exits were 1. Raw output is in `/private/tmp/postiz-02-security/1e0c846-attempt1/{v2262,legacy,browser}.log`, with `summary.txt` and the test file checksums alongside. After the fixture correction, `/private/tmp/postiz-02-security/1e0c846-attempt2/summary.txt` recorded `v2262=1`, `legacy=0` and `browser=1`. All 15 legacy assertions passed. The five new non-browser failures persisted and both browser cases remained unexecuted. Ticket 02 owns subsequent browser runs and its durable evidence. The intermediate product and setup failures keep release acceptance open.
