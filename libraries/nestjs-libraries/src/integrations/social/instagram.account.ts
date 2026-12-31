// Account IDs are decimal. Meta also uses composite IDs for posts and
// comments, which cannot establish that a different account is connected.
export function instagramAccountId(value: unknown): string | undefined {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return;
  const id = String(value);
  return /^[0-9]{1,40}$/.test(id) ? id : undefined;
}
