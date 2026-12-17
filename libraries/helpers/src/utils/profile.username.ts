export function isFacebookUsername(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 5 &&
    value.length <= 50 &&
    /[a-z]/i.test(value) &&
    /^[a-z0-9]+(?:\.[a-z0-9]+)*$/i.test(value) &&
    !/\.php$/i.test(value)
  );
}

export function isInstagramUsername(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.]{0,29}$/.test(value)
  );
}

export function isTikTokUsername(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[a-zA-Z0-9_.]{0,23}[a-zA-Z0-9_]$/.test(value)
  );
}
