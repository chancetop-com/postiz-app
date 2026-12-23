export function assetUrl(raw?: string | null) {
  if (!raw || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    Array.from(url.searchParams.keys()).some((name) =>
      /^(access_token|authorization|appsecret_proof|oauth_token|refresh_token|client_secret)$/i.test(
        name
      )
    )
  )
    return;
  return url.href;
}

// Keep only a provider-owned canonical post path. Strip tracking arguments.
export function originalUrl(
  raw: string | null | undefined,
  domain: string,
  path: RegExp
) {
  const safe = assetUrl(raw);
  if (!safe) return;
  const original = new URL(safe);
  if (
    (original.host === domain || original.host === 'www.' + domain) &&
    path.test(original.pathname)
  )
    return original.origin + original.pathname;
}
