# 08: Manage team access and recover failed invitations

**What to build:** Let an organization owner manage ordinary member roles and finish inviting a teammate when the email service fails.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] From team settings, an organization SUPERADMIN can change an ordinary member from USER to ADMIN and back. Verify the stored role and the role shown after refreshing.
- [x] Requests by ineligible members, changes targeting a SUPERADMIN, and attempts to assign SUPERADMIN through ordinary role editing are rejected. Check that the merchant shared account retains its owner membership.
- [x] Verify offline that a USER sees neither the Agents / Dev tab nor its content. An eligible role with the required existing entitlement can access both.
- [x] Simulate an invitation email failure with a local mail substitute. The response and UI expose the usable invitation URL so the intended member can complete acceptance. Also verify the ordinary successful email flow.

[Parent specification](../spec.md)

## Local verification

Product commit `373a59c7b45799b81718f7d32b9bc2832d3ed426` confirms delivery with the configured mail provider before answering a team invitation or role update. A failed invite keeps its signed URL visible and selectable in the Add Member dialog. The provider receives up to three attempts using the existing mail sender. The original red checks caught the API reporting success after queue submission and the URL disappearing when clipboard access failed. [API red log](../evidence/08/provider-red.log) · [UI red log](../evidence/08/clipboard-red.log)

The final ticket run used merge `a5ae89c2854e41ef3b562f3119fce759398041b6`, including integration tip `a62e8006047f61db6842644bba754b483e7591ed`. It ran a Nest HTTP server with the production controllers, auth middleware, policy guard, validation and Prisma repositories. Chromium loaded the production team form, confirmation dialog, roster and session fetch wrapper. PostgreSQL held a synthetic shared merchant owner, ordinary members and a separate recipient organization. A local mail provider accepted or rejected each requested delivery. [Fixture](../rehearsals/08/team-access.spec.ts) · [Browser and HTTP log](../evidence/08/a5ae89c2854e41ef3b562f3119fce759398041b6/browser-team.log)

| Entry point and input | Observed result |
| --- | --- |
| Change a member from USER to ADMIN, then back, through the confirmation dialog. Reject the notification email on demotion. | Both writes returned 200. Each PostgreSQL row and freshly reloaded selector showed the requested role. Demotion reported the notification failure and kept the saved USER role. |
| Submit ordinary role changes as USER and ADMIN, edit the shared merchant owner, or request SUPERADMIN. | Each request returned 400. A fresh roster retained the merchant owner as SUPERADMIN and the original roles of the other users. |
| Request `?tab=agents` as USER, as ADMIN without the public API entitlement, and as an entitled ADMIN. Change that last session to USER. | USER and the unentitled ADMIN landed on general settings. Only the entitled ADMIN saw the tab and API content. Both disappeared after the role changed. |
| Request an invitation with the provider failing, then send a second invitation with the provider accepting mail. | Both requests returned 201. The failed-email response included `emailFailed: true` and the same URL that Chromium displayed. The healthy provider received the intended address and signed URL once, and the UI confirmed delivery. Each invited recipient presented their link to `POST /user/join-org` and received the merchant organization in `showorg`. |

All four Chromium/HTTP/PostgreSQL scenarios passed. The combined offline and Temporal run passed ten cases, including the API-tab and clipboard guards, existing three-attempt delivery behavior, and all five browser notification cases. The product SHA passed frontend and backend typechecking. Both the product SHA and ticket merge passed 16 policy/channel checks, six Chromium checks and all 15 prior security assertions. [Offline and Temporal log](../evidence/08/a5ae89c2854e41ef3b562f3119fce759398041b6/mail-and-settings.log) · [Frontend types](../evidence/08/373a59c7b45799b81718f7d32b9bc2832d3ed426/typecheck-frontend.log) · [Backend types](../evidence/08/373a59c7b45799b81718f7d32b9bc2832d3ed426/typecheck-backend.log) · [Security matrix](../security-acceptance-matrix.md#product-revision-history)

Set `TEAM_SETTINGS_DATABASE_URL` to the disposable loopback database containing the delivery schema. Set `BROWSER_TRACER_TEMPORAL` to the local Temporal development server for the notification checks. Run both commands from the repository root.

```sh
pnpm exec vitest run --reporter=verbose \
  --config .scratch/postiz-v2.26.2-implementation/rehearsals/08/vitest.config.mts \
  .scratch/postiz-v2.26.2-implementation/rehearsals/08/team-access.spec.ts
pnpm exec vitest run --maxWorkers=1 --reporter=verbose \
  tests/browser-notification-workflow.test.ts tests/team-settings.test.tsx \
  tests/agents-dev-settings.test.tsx tests/fault-recovery.test.ts
```
