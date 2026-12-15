# Ticket 06 Pre-Coding Check: `STRIPE_PUBLISHABLE_KEY` Configuration

- **Checked at**: pre-coding phase (before editing product code on `ticket/06-oauth-org-permissions`)
- **Policy constraint**: Only non-secret manifests and repository configuration templates were read (`secrets/` and `.env` were not accessed).

## 1. Deployment Infra Check (`fbr-env-project`)

- **Target file**: `/Users/chancetio/Desktop/Java/fbr-env-project/azure/dev/kube/resource/app/postiz/04-postiz.yml` (`ConfigMap` `postiz-config`, `namespace: dev`, and `Deployment` `postiz`)
- **Result**: `STRIPE_PUBLISHABLE_KEY` (and all other `STRIPE_*` keys) are **absent** from `postiz-config` and `04-postiz.yml`.
  - Active keys in `postiz-config`: `FRONTEND_URL`, `FRAME_ANCESTORS_EXTRA`, `NEXT_PUBLIC_BACKEND_URL`, `BACKEND_INTERNAL_URL`, `RUN_CRON`, `BROWSER_PUBLISHING_DISCOVERY`, `SAU_GATEWAY_URL`, `IS_GENERAL`, `STORAGE_PROVIDER`, `AZURE_CONTAINER`, `AZURE_BASEPATH`, `TEMPORAL_ADDRESS`, `SSO_SERVER_URL`.
- **Cross-check across non-secret `fbr-env-project` Postiz & Jenkins build files**:
  - `grep -rn --exclude-dir='secrets' --exclude='*.env*' 'STRIPE_PUBLISHABLE_KEY' /Users/chancetio/Desktop/Java/fbr-env-project` returned **0 matches**.

## 2. Candidate Repository Environment & Build/Runtime Templates

- `.env.example:231-234`: `STRIPE_PUBLISHABLE_KEY=""`, `STRIPE_SECRET_KEY=""`, `STRIPE_SIGNING_KEY=""`, `STRIPE_SIGNING_KEY_CONNECT=""` (all empty).
- `docker-compose.yaml:102-105`: `STRIPE_PUBLISHABLE_KEY: ''` (and all other `STRIPE_*` keys empty).
- `docker-compose.dev.yaml`, `k8s/`, `var/docker/`: no `STRIPE_PUBLISHABLE_KEY` configured.
- Runtime gate behavior (`apps/backend/src/services/auth/permissions/permissions.service.ts` + `apps/frontend/src/app/(app)/layout.tsx`):
  - When `STRIPE_PUBLISHABLE_KEY` is unset/empty, `billingEnabled` is `false`, `PermissionsService.check()` takes the no-billing early-return branch (granting `Sections.AUTO_POST` while withholding `Sections.ADMIN` from non-ADMIN/non-SUPERADMIN users per S-V10), and `getPackageOptions()` falls back to `PRO` (`pricing.PRO.autoPost === true`).

## 3. Conclusion & Pre-Authorized Branch Note

- Stripe is **disabled** in both the deployment ConfigMap (`04-postiz.yml`) and candidate environment defaults.
- Therefore, adopting the upstream `Sections.AUTO_POST` gate in upstream code shape (Wayfinder Ticket 05 Q3 / Spec Implementation Decisions) is **authorized** and remains **inert** in production while Stripe is disabled.
- **Pre-authorized future rule**: If `STRIPE_PUBLISHABLE_KEY` is ever enabled while merchants are billed via the parent application (causing SSO organizations without Stripe subscriptions to fall back to `FREE`, where `pricing.FREE.autoPost === false`), a separate implementation ticket must map `Sections.AUTO_POST` to the merchant entitlement source before enabling Stripe.
- **Acceptance test obligation**: Production inertness does not exempt code acceptance — Ticket 06 tests explicitly stub `STRIPE_PUBLISHABLE_KEY` to enable the gate and prove S-V6 (`create`, `update`, `activate` rejected without Auto Post; `active: false` pause allowed; all pass with Auto Post), alongside no-billing tests proving S-V10.
