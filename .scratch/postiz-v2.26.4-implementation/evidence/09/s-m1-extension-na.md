# Ticket 09: S-M1 Browser Extension (`not-applicable`)

- **Disposition**: `not-applicable` for this deployment (Security Ledger item S-M1; Wayfinder Ticket 07 decision).
- **Production-configuration basis**:
  1. `EXTENSION_ID` is absent (unconfigured) in `/Users/chancetio/Desktop/Java/fbr-env-project/azure/dev/kube/resource/app/postiz/04-postiz.yml` (`ConfigMap` `postiz-config`, namespace `dev`, and `Deployment` `postiz`).
  2. In `apps/frontend/src/app/{(app),(provider),(extension)}/layout.tsx`, `extensionId` defaults to `process.env.EXTENSION_ID || ''`, leaving Chrome extension-backed channels (Skool) disabled/unconnectable in deployment.
  3. Zero fork customization or distribution of `apps/extension`:
     - `git diff v2.26.2 f937f05e7 -- apps/extension/` is empty (0 changed lines).
     - Root `package.json` `build` script builds only `./apps/frontend`, `./apps/backend`, and `./apps/orchestrator`.
     - `k8s/Dockerfile` only copies `apps/extension/package.json` for workspace lockfile resolution (`k8s/tests/docker-context.test.sh` excludes `apps/extension/src/**`) and packages only `apps/backend/dist`, `apps/orchestrator/dist`, and `apps/frontend/.next`.
- **Upstream `onlyU` file status**:
  - `apps/extension/manifest.dev.json`
  - `apps/extension/manifest.json`
  - `apps/extension/package.json`
  - `apps/extension/src/background.ts`
  - Verified `git diff v2.26.4 HEAD -- apps/extension/` is empty: all 4 upstream-only v2.26.4 extension hardening files arrived intact from `v2.26.4` via Ticket 01 (`stage/postiz-v2.26.4`).
  - No runtime extension messaging surface is distributed or configured; future distribution would require explicit fork-domain allowlisting and a separate ticket.
