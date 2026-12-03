const migratedProviders = new Set([
  'instagram',
  'instagram-standalone',
  'tiktok',
  'tiktok-business',
]);

export function usesCanonicalAiDisclosure(provider: string | undefined) {
  return !!provider && migratedProviders.has(provider);
}

// Incoming API fields may not opt a post in through a retired wire name.
export function normalizeAiDisclosure(
  provider: string | undefined,
  settings: Record<string, any>,
  fromStorage: boolean
) {
  if (
    !usesCanonicalAiDisclosure(provider) ||
    !settings ||
    typeof settings !== 'object' ||
    !('is_ai_generated' in settings || 'video_made_with_ai' in settings)
  )
    return settings;
  const { is_ai_generated, video_made_with_ai: _wire, ...rest } = settings;
  if (
    fromStorage &&
    rest.made_with_ai === undefined &&
    is_ai_generated !== undefined
  )
    rest.made_with_ai = is_ai_generated;
  return rest;
}

export function normalizeStoredAiDisclosure(
  provider: string | undefined,
  settings: Record<string, any>
) {
  return normalizeAiDisclosure(provider, settings, true);
}
