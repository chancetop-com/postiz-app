import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { languages } from '@gitroom/react/translation/i18n.config';

const root = fileURLToPath(
  new URL('../libraries/react-shared-libraries/src/translation/locales/', import.meta.url)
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

describe('localized merchant controls', () => {
  // Bengali and Georgian also ship catalogs but are not in the language menu.
  it.each([...new Set([...languages, 'bn', 'ka_ge'])])(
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
        'facebook_made_with_ai',
        'choose_upload_without_posting_description',
        ...(locale === 'ka_ge' ? [] : pickerKeys),
        ...(languages.includes(locale)
          ? ['collaboration_invitations', 'calendar_previous_month']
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
    }
  );
});
