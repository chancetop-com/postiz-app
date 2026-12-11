# Historical fixture corrections

The root suite on `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b` ran all 1,380 cases. Eleven failed across two files. The corrections were prepared on its documentation-only child `0c311c23c87c50e805b20b584a9f6051f9b6d37e`.

| Entry point | Before | After |
| --- | --- | --- |
| YouTube login and page avatar | The synthetic provider omitted the page access token. The real page-selection service returned 409 before the second avatar could be checked. [Failing case](avatar-red.log) | The provider fixture returns its incoming login token, as the YouTube provider does. Both organization-owned URLs served the expected PNG bytes, and page selection created a distinct object. All eight generated-media tests passed. [Media suite](avatar-green.log) |
| Channel discovery | Earlier workflow cases created two ordinary channels in the same organization. The test expected exactly one channel in the workspace. [Failing discovery and delivery cases](sau-red.log) | The owning merchant sees both channels from the test binding when discovery is enabled. With discovery disabled the merchant still sees the ordinary channel. An invited member also sees the ordinary channel with discovery enabled. Both restricted results exclude the two fixture channels and every browser provider. [Browser suite](sau-green.log) |
| Browser publishing and rescheduling | Nine normal publishing scenarios used an invited member to create a merchant browser post. Each request stopped at the organization access check. [Failing delivery cases](sau-red.log) | The channel owner creates and edits posts in the publishing, recovery, revocation and recurrence scenarios. An owner attempting an edit during upload still receives 409. The separate member and foreign-organization denial cases pass. All 40 HTTP, workflow and editor cases passed with zero skips. [Browser suite](sau-green.log) |

The browser run used local PostgreSQL 17 on port 55428 with separate application and Gateway databases, an in-memory Temporal server on port 57228, and the paired CLI fixture. The Gateway and desktop worker used checkout `c198e0246ea8cc2f3938609ebffad8fc76c76a6a`. The scan-recovery scenario starts the cron registrar in a worker that exports only its fixture workflows. Temporal logged a missing `automationCleanupWorkflow` export in that worker. The production workflow index exports it, and all three independent recurring-maintenance registration checks passed. [Maintenance suite](maintenance.log)

After setting the tracer environment listed in [ticket 11](../../issues/11-queued-post-rescheduling.md), the root commands for the three passing suites were

```sh
pnpm test --maxWorkers=1 --reporter=verbose tests/azure-generated-media.test.ts
pnpm test --maxWorkers=1 --reporter=verbose tests/browser-publishing-http.test.ts tests/browser-publishing-editor.test.tsx
pnpm test --maxWorkers=1 --reporter=verbose tests/recurring-maintenance-workers.test.ts
```
