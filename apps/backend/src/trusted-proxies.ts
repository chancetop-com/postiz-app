import type { Express } from 'express';

// The image's nginx connects over loopback and appends the peer it observed.
// Extra entries identify upstream ingress proxies whose appended hop is trusted.
export function configureTrustedProxies(
  app: Express,
  upstream = process.env.POSTIZ_TRUSTED_PROXIES || ''
) {
  app.set('trust proxy', [
    'loopback',
    ...upstream
      .split(',')
      .map((cidr) => cidr.trim())
      .filter(Boolean),
  ]);
}
