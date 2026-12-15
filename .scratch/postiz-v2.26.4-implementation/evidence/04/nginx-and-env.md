# Ticket 04: Nginx Tightening & `fbr-env-project` ConfigMap Record

## 1. Nginx Configuration Alignment

- **Tracked image nginx config (`var/docker/nginx.conf`)**:
  - Removed `add_header Content-Security-Policy "frame-ancestors *;" always;` from `location /` (previously line 90), making the frontend `proxy.ts` response header the single source of truth.
  - Preserved `location /uploads/` `add_header Content-Security-Policy "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'none'; script-src 'none'; frame-ancestors 'none'; sandbox" always;` untouched.
- **Untracked legacy copy (`/Users/chancetio/Desktop/Web/postiz-app/k8s/var/docker/nginx.conf`)**:
  - Verified absent from the isolated worktree (`/tmp/postiz-v2264-wt/04-anti-framing`) and gitignored via `.gitignore:67:/k8s/var/docker/`.
  - On disk in the main checkout (`/Users/chancetio/Desktop/Web/postiz-app/k8s/var/docker/nginx.conf`, stale pre-Nov-23 packaging copy), removed line 75 `add_header Content-Security-Policy "frame-ancestors *;" always;` without adding or tracking the gitignored file in Git, while preserving its `/uploads/` `frame-ancestors 'none'` rule.
  - Container image builds (`k8s/Dockerfile:173`, `k8s/lib/build-cache.sh:65`) copy only tracked `var/docker/nginx.conf`.

## 2. `fbr-env-project` ConfigMap Configuration (Committed Only — Not Applied)

- **Repository**: `/Users/chancetio/Desktop/Java/fbr-env-project`
- **File**: `azure/dev/kube/resource/app/postiz/04-postiz.yml` (`ConfigMap` `postiz-config`, `namespace: dev`)
- **Added key**:
  ```yaml
  FRAME_ANCESTORS_EXTRA: "https://merchant.connexup-dev.net"
  ```
- **Local commit SHA on `main`**: `e0836c9f83a50d7ef2e4c4da431ae484ab590e94` (`dev(postiz): set FRAME_ANCESTORS_EXTRA allowlist for merchant parent embed`)
- **Deployment status**:
  - **Configuration committed locally** in `fbr-env-project` (`e0836c9f83a50d7ef2e4c4da431ae484ab590e94`); **NOT pushed**.
  - **Live injection NOT yet applied** to any cluster (`kubectl apply` was NOT run); pending user deployment and frontend pod restart/rollout.
