export interface LegacyAiDisclosureSettings {
  made_with_ai?: boolean;
  is_ai_generated?: boolean;
}

/**
 * Resolves whether a post is AI-generated, preferring `made_with_ai` and
 * falling back to the legacy `is_ai_generated` flag.
 */
export function isMadeWithAi(settings?: LegacyAiDisclosureSettings): boolean {
  if (!settings) {
    return false;
  }
  const value =
    settings.made_with_ai !== undefined
      ? settings.made_with_ai
      : settings.is_ai_generated;
  return value === true;
}
