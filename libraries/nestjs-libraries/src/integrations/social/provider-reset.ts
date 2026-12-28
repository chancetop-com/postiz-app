function metaUsage(headers: Headers, accountId: string) {
  try {
    const entries = JSON.parse(
      headers.get('x-business-use-case-usage') ?? '{}'
    )[accountId];
    if (Array.isArray(entries))
      return entries.map(
        (entry) =>
          Date.now() + Number(entry?.estimated_time_to_regain_access) * 60000
      );
  } catch {
    // A missing or malformed usage header cannot override a valid reset.
  }
  return [];
}

export function providerReset(headers: Headers, accountId: string) {
  const retry = headers.get('retry-after');
  const reset = Number(headers.get('x-ratelimit-reset'));
  const remaining = Number(headers.get('ratelimit-reset'));
  const times = [
    retry &&
      (/^\d+$/.test(retry)
        ? Date.now() + Number(retry) * 1000
        : Date.parse(retry)),
    reset >= 1e12 ? reset : reset * 1000,
    remaining >= 1e9 ? remaining * 1000 : Date.now() + remaining * 1000,
    ...metaUsage(headers, accountId),
  ];
  return Math.max(
    0,
    ...times
      .map(Number)
      .filter((time) => time > Date.now() && Number.isFinite(+new Date(time)))
  );
}
