/**
 * The channel identifiers the dashboard add-channel surface offers.
 *
 * This is the product contract, matched by exact identifier: provider display
 * names are not unique (`tiktok-business` is also shown as "TikTok") and
 * platform families are broader than the agreed set (`linkedin-page`).
 *
 * Hiding an entry here is a UI decision only. The provider stays registered on
 * the backend, and the same filter hides it from the other variants of this
 * surface: the invite-link and onboarding modals and the mobile add page.
 * Existing bindings keep reconnecting and publishing, and the public Connect
 * Link, public API, enterprise route and MCP still issue links for every
 * linkable provider. YouTube and LinkedIn are not in this list.
 */
export const ALLOWED_ADD_CHANNEL_IDENTIFIERS = [
  'tiktok',
  'tiktok-business',
  'facebook',
  'instagram',
  'instagram-standalone',
] as const;

export const isAllowedAddChannel = (identifier: string) =>
  (ALLOWED_ADD_CHANNEL_IDENTIFIERS as readonly string[]).includes(identifier);
