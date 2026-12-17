# 27: Complete the operator and review guides

**What to build:** The operator can prepare a staged release from verified local results. The application owner can review the configuration, perform the first apply and request only the access demonstrated by the implemented product.

**Blocked by:** [26 Verify the complete release locally](26-local-release-acceptance.md)

**Status:** resolved

- [x] Update the existing permission guide for each Meta login with incremental permissions, Advanced Access and Business Verification prerequisites, English reviewer notes and an uninterrupted login-to-human-reply demonstration ending in the native client. Include recovery, data handling, deletion, annual review and separate optional BAUPA and Human Agent demonstrations.
- [x] Keep TikTok application status and intended markets unverified until the owner checks them. Link the application-status checklist, separate DSPR from additional USDSR, Addendum and applicant eligibility checks, and require an authorized test grant to confirm machine scope names before merchant enablement. Do not submit applications or change platform settings.
- [x] Complete the deployment runbook with the observed schema result, safe failure recovery, exact settings and read times, previous-name removal release, worker names and registration gates, subscription readback, callback addresses, safe log markers, operator assignments and verification steps. Document rollback from Human Agent to sending to intake, retaining subscriptions unless explicitly retired by the owner.
- [x] Prepare the non-secret staged Postiz configuration in fbr-env-project for receive-only intake, with Human Agent off and optional retention disabled by default. Check the proposed settings locally against the rehearsed release and preserve the independent comment configuration.
- [x] In fbr-env-project, edit files and commit locally only. Do not push, apply manifests, trigger a rollout or change live secrets. The owner handles the first apply and live secrets.
- [x] Use offline checks for the manifest. Do not run kubectl apply, kubectl rollout or any command that changes a live environment. Never read or write real secret values.
- [x] Record committed, pushed and applied as three independent states with evidence for each. Identify the local configuration commit and distinguish future owner or operator steps from work performed. A local commit is never evidence of a push or a running change.
- [x] Keep real-platform verification separate from local acceptance. List remaining checks for subscription fields, Instagram folders, Graph ordering and batch support, TikTok grants, webhook and deletion behavior, profile access, media and receipts. Leave unknowns explicitly unverified.
- [x] Cross-check the guides against the local release evidence and walk through each proposed reviewer journey with simulated providers. Confirm that no live recording, deployment, approval or secret is required to complete the handoff.

[Spec · Further Notes](../../direct-message-management/spec.md#further-notes) · [User stories 49–52](../../direct-message-management/spec.md#user-stories)

## Comments

- `4bf8902a1` delivered the [operator runbook](../../direct-message-management/deployment.md), [reviewer guide](../../direct-message-management/permission-requests.md) and [manual checklist](../../direct-message-management/manual-verification.md). `7b86c498a` aligned the TikTok read marker with the tested send grant. The live mapping is unverified.
- 192 simulated reviewer cases and offline YAML, link and database checks passed. The FBR configuration is committed locally at `1d5d4ab456b3ddd535573ee6d98044238330a471`. It has not been pushed or applied. The owner handles first application and live secrets.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
