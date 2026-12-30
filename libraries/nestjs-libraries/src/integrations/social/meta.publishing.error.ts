function numericCode(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return typeof value === 'number' ? value : undefined;
}

// Graph usually returns an error envelope. Container status may instead be a
// single error object or plain text. Never match a code inside a trace or ID.
export function parseMetaError(body: string) {
  let error;
  try {
    const parsed = JSON.parse(body);
    error = parsed?.error ?? parsed;
  } catch {
    // Non-JSON responses have no structured fields.
  }
  const text =
    error && typeof error === 'object'
      ? [error.message, error.error_user_title, error.error_user_msg]
          .filter((value) => typeof value === 'string')
          .join(' ')
      : body;
  const specs = error?.error_data?.blame_field_specs;
  const fields = new Set(
    Array.isArray(specs)
      ? specs
          .map((path) => (Array.isArray(path) ? path[0] : path))
          .filter((field) => typeof field === 'string')
      : []
  );
  return {
    providerCode: numericCode(error?.code ?? error),
    providerSubcode: numericCode(error?.error_subcode),
    text,
    // Structured field paths take precedence. If a combination was
    // rejected, do not single out one ID or retry without another field.
    singleField(hints: Record<string, boolean>): string | undefined {
      if (fields.size) return fields.size === 1 ? [...fields][0] : undefined;
      // "Param location_id cannot be combined with collaborators" only
      // prefixes the first name. The second still rules out a single ID.
      const names = new Set(text.toLowerCase().split(/\W+/));
      const candidates = Object.keys(hints).filter(
        (field) => hints[field] || names.has(field)
      );
      const [field] = candidates;
      return candidates.length === 1 && hints[field] ? field : undefined;
    },
  };
}
