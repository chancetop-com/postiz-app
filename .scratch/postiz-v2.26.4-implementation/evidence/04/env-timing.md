# Ticket 04: `FRAME_ANCESTORS_EXTRA` Build-Time vs Runtime Empirical Measurement

## Verdict

- **`next.config.js` `headers()` is evaluated and baked at build time** into `.next/routes-manifest.json`; `next start` ignores runtime `FRAME_ANCESTORS_EXTRA` changes when headers are defined in `next.config.js`.
- **Adopted Option A (runtime emission in `apps/frontend/src/proxy.ts`)**: `FRAME_ANCESTORS_EXTRA` is read **at request/runtime** via `process.env.FRAME_ANCESTORS_EXTRA` in `proxy()`. Updating `postiz-config` and restarting the pod/frontend takes effect with **no image rebuild**.

---

## 1. Negative Measurement: `next.config.js` `headers()` Bakes at Build Time

1. Configured `apps/frontend/next.config.js` `baseNextConfig.headers()` to read `process.env.FRAME_ANCESTORS_EXTRA` and return `Content-Security-Policy: frame-ancestors ...`.
2. Built with `FRAME_ANCESTORS_EXTRA` unset:
   ```bash
   env -u FRAME_ANCESTORS_EXTRA NODE_OPTIONS="--max-old-space-size=4096" pnpm --filter ./apps/frontend run build
   ```
   - Next.js `16.4.6` (Turbopack) exited `0`.
   - Inspected `apps/frontend/.next/routes-manifest.json`:
     ```json
     [
       {
         "source": "/:path*",
         "headers": [
           { "key": "Document-Policy", "value": "js-profiling" },
           { "key": "Content-Security-Policy", "value": "frame-ancestors 'self'" }
         ],
         "regex": "^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$"
       }
     ]
     ```
3. Started that built output with runtime `FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net"`:
   ```bash
   FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net" pnpm --filter ./apps/frontend exec next start -p 14204
   ```
   - `next start` logged `✓ Running next.config.js took 126ms`, yet HTTP responses served the baked manifest value:
     - `GET /`: `307 Temporary Redirect`, `Content-Security-Policy: frame-ancestors 'self'` (no `X-Frame-Options`)
     - `GET /oauth/authorize`: `200 OK`, `Content-Security-Policy: frame-ancestors 'self'` (no `X-Frame-Options`)
     - `GET /modal/dark/all`: `200 OK`, `Content-Security-Policy: frame-ancestors 'self'` (no `X-Frame-Options`)
   - Note on CLI invocation: `pnpm --filter ./apps/frontend run start -- -p 14204` exits `1` because `apps/frontend/package.json`'s `start` script (`dotenv -e ../../.env -- next start -p 4200`) passes `-- -p 14204` literally to `next start`; production (`var/docker/ecosystem.config.cjs`) runs `next start -p 4200` directly, matching `pnpm --filter ./apps/frontend exec next start -p 14204`.

---

## 2. Positive Measurement: Runtime Emission in `apps/frontend/src/proxy.ts`

1. Reverted `apps/frontend/next.config.js` `baseNextConfig.headers()` to emit ONLY `Document-Policy: js-profiling` on `/:path*` (no `Content-Security-Policy`, no `X-Frame-Options`, no `/modal/:style/all` `docs.postiz.com` exception).
2. Added `buildFrameAncestorsCsp(raw?: string)` in `apps/frontend/src/utils/frame-ancestors.ts` and wrapped `proxy(request: NextRequest)` in `apps/frontend/src/proxy.ts` so every response path sets `Content-Security-Policy: buildFrameAncestorsCsp(process.env.FRAME_ANCESTORS_EXTRA)` and deletes `X-Frame-Options`.
3. Built **once** with `FRAME_ANCESTORS_EXTRA` unset:
   ```bash
   env -u FRAME_ANCESTORS_EXTRA NODE_OPTIONS="--max-old-space-size=4096" pnpm --filter ./apps/frontend run build
   ```
   - Inspected `apps/frontend/.next/routes-manifest.json` `headers`:
     ```json
     [
       {
         "source": "/:path*",
         "headers": [
           { "key": "Document-Policy", "value": "js-profiling" }
         ],
         "regex": "^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$"
       }
     ]
     ```
4. Started **that same build twice** (no rebuild between runs) on port `14204`:

   - **Run A (`FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net"`)**:
     - `GET /`:
       - `HTTP/1.1 307 Temporary Redirect`
       - `Document-Policy: js-profiling`
       - `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net`
       - `location: /analytics`
       - `X-Frame-Options`: absent
     - `GET /oauth/authorize`:
       - `HTTP/1.1 200 OK`
       - `Document-Policy: js-profiling`
       - `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net`
       - `X-Frame-Options`: absent
     - `GET /modal/dark/all`:
       - `HTTP/1.1 200 OK`
       - `Document-Policy: js-profiling`
       - `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net`
       - `X-Frame-Options`: absent

   - **Run B (`env -u FRAME_ANCESTORS_EXTRA`)**:
     - `GET /`:
       - `HTTP/1.1 307 Temporary Redirect`
       - `Document-Policy: js-profiling`
       - `content-security-policy: frame-ancestors 'self'`
       - `location: /analytics`
       - `X-Frame-Options`: absent
     - `GET /oauth/authorize`:
       - `HTTP/1.1 200 OK`
       - `Document-Policy: js-profiling`
       - `content-security-policy: frame-ancestors 'self'`
       - `X-Frame-Options`: absent
     - `GET /modal/dark/all`:
       - `HTTP/1.1 200 OK`
       - `Document-Policy: js-profiling`
       - `content-security-policy: frame-ancestors 'self'`
       - `X-Frame-Options`: absent
