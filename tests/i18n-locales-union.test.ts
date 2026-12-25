import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { languages } from '@gitroom/react/translation/i18n.config';

const root = fileURLToPath(
  new URL(
    '../libraries/react-shared-libraries/src/translation/locales/',
    import.meta.url
  )
);

const pickerKeys = [
  'telegram_channel_tab',
  'telegram_group_tab',
  'telegram_option_qr',
  'telegram_option_link',
  'telegram_option_search_channel',
  'telegram_option_search_group',
  'telegram_search_risk',
  'telegram_open_in_telegram',
  'telegram_bot_added',
  'telegram_still_waiting',
  'play',
  'stop',
  'tiktok_music_library_only',
  'tiktok_music_preview_unavailable',
  'instagram_audio_preview_unavailable',
] as const;

const upstreamV2310Keys = [
  'link_preview_url',
  'billing_team_members_lose_access',
  'billing_yearly_to_monthly_credit',
  'connect_confirm_title',
  'connect_confirm_trust',
  'connect_confirm_workspace',
  'connect_confirm_continue',
  'label_paid_partnership',
  'billing_cancel_unpaid_confirmation',
  'reconnect_suggested',
  'reconnect_suggested_title',
  'reconnect_suggested_description',
  'reconnect_for_updates',
  'impersonating',
  'impersonated_user',
  'email',
  'organization',
  'role',
  'plan',
  'auth_method',
  'send_deletion_link',
  'send_deletion_link_confirm',
  'yes_send_deletion_link',
  'could_not_send_deletion_link',
  'deletion_link_sent',
  'no_email_for_deletion_link',
  'delete_account',
  'deletion_link_valid_until',
  'deletion_link_expired',
  'deletion_link_account',
  'account_deleted',
  'could_not_delete_account',
  'go_to_dashboard',
  'account_already_deleted',
  'reconnect_to_fix_note',
  'link_preview_cards',
  'auto_link_preview',
  'auto_link_preview_description',
  'auto_link_preview_note',
  'settings_update_failed',
  'sign_in_failed_try_again',
] as const;

const kaGeRequiredKeys = [
  'social_comments_newest_post',
  'social_comments_discussion_title',
  'settings_update_failed',
  'sign_in_failed_try_again',
] as const;

describe('localized merchant controls', () => {
  const shipped = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  // Keep checking the active languages even if a catalog goes missing.
  it.each([...new Set([...languages, 'bn', 'ka_ge', ...shipped])])(
    '%s has an unambiguous catalog and translated controls',
    (locale) => {
      const raw = readFileSync(
        path.join(root, locale, 'translation.json'),
        'utf8'
      );
      // JSON.parse silently overwrites duplicate keys. Check the same document
      // with a duplicate-aware parser as well as the runtime JSON parser.
      const translations = JSON.parse(raw);
      parse(raw, { schema: 'json', uniqueKeys: true });

      const required = [
        'made_with_ai',
        'facebook_made_with_ai',
        'choose_upload_without_posting_description',
        ...(locale === 'ka_ge' ? kaGeRequiredKeys : [...pickerKeys, ...upstreamV2310Keys]),
        ...(languages.includes(locale)
          ? [
              'collaboration_invitations',
              'collaboration_nav',
              'calendar_previous_month',
            ]
          : []),
        ...(['en', 'zh'].includes(locale)
          ? [
              'info_emails',
              'info_emails_description',
              'merchant_profiles_title',
              'review_ask_title',
              'credit_usage_source',
              'channel_popup_blocked',
              'facebook_collaborators_note',
            ]
          : []),
      ];
      for (const key of required) {
        expect(translations[key], key).toMatch(/\S/);
        expect(translations[key].trim(), key).not.toBe(key);
      }
      if (locale === 'he')
        expect(translations.collaboration_nav).not.toBe(translations.orders);
      if (locale === 'en')
        expect(translations.made_with_ai).toBe('Made with AI');
      if (locale === 'zh') expect(translations.made_with_ai).toBe('由 AI 制作');
    }
  );

  it('has i18n.lock checksums matching the merged en catalog', () => {
    const enRaw = readFileSync(path.join(root, 'en', 'translation.json'), 'utf8');
    const en = JSON.parse(enRaw) as Record<string, string>;
    const lockPath = fileURLToPath(new URL('../i18n.lock', import.meta.url));
    const lock = parse(readFileSync(lockPath, 'utf8')) as {
      version: number;
      checksums: Record<string, Record<string, string>>;
    };
    const hashString = (value: string) =>
      createHash('md5').update(`string:${value.length}:${value}`).digest('hex');
    const bucketHash = hashString(
      'libraries/react-shared-libraries/src/translation/locales/[locale]/translation.json'
    );

    expect(lock.version).toBe(1);

    const expected = Object.fromEntries(
      Object.entries(en).map(([key, value]) => [key, hashString(value)])
    );
    expect(lock.checksums[bucketHash]).toEqual(expected);
  });
});
