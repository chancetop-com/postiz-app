/**
 * Parses and validates extra allowed framing origins from FRAME_ANCESTORS_EXTRA
 * and builds the site-wide CSP `frame-ancestors` directive.
 */
export function buildFrameAncestorsCsp(raw?: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return "frame-ancestors 'self'";
  }

  const origins: string[] = [];
  for (const token of trimmed.split(/\s+/)) {
    if (!token || token.includes('*') || /[;,]/.test(token)) {
      continue;
    }
    try {
      const url = new URL(token);
      if (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        !url.username &&
        !url.password &&
        url.origin !== 'null' &&
        url.origin === token &&
        !origins.includes(url.origin)
      ) {
        origins.push(url.origin);
      }
    } catch {
      // Ignore invalid origin tokens; fail closed to valid origins only.
    }
  }

  return `frame-ancestors ${["'self'", ...origins].join(' ')}`;
}
