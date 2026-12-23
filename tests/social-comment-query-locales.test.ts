import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { languages } from '@gitroom/react/translation/i18n.config';

it.each([...new Set([...languages, 'bn'])])(
  'translates comment query controls and result quantities in %s',
  (language) => {
    const catalog = JSON.parse(
      readFileSync(
        new URL(
          '../libraries/react-shared-libraries/src/translation/locales/' +
            language +
            '/translation.json',
          import.meta.url
        ),
        'utf8'
      )
    );
    const keys =
      'view_unhandled bulk_hide bulk_impact bulk_empty bulk_confirm bulk_failed bulk_preview_failed bulk_result manage_rules manage_rules_for blocked_users no_blocks block unblock confirm_block block_effect blocked mute mute_title mute_effect unmute muted_only unmuted_only mute_filter search latest earliest priority waiting most needs unanswered answered followup by_channel reply_unknown all_time week month start end invalid_range manual automated reply_status origin by_commenter by_publication select_discussions confirm_all send_handle_next queue_end check_handling'.split(
        ' '
      );
    for (const key of keys) {
      const name = 'social_comments_' + key;
      expect(catalog[name], name).toMatch(/\S/);
      expect(catalog[name]).not.toBe(name);
    }
    for (const category of new Intl.PluralRules(language).resolvedOptions()
      .pluralCategories) {
      for (const kind of ['new', 'backlog']) {
        const name = 'social_comments_alert_' + kind + '_' + category;
        expect(catalog[name], name).toContain('{{value}}');
      }
      const counts = catalog['social_comments_counts_' + category];
      expect(counts).toContain('{{total}}');
      expect(counts).toContain('{{visible}}');
      const quantity = catalog['social_comments_selected_total_' + category];
      expect(quantity).toContain('{{value}}');
      expect(quantity).toContain('{{total}}');
      expect(catalog['social_comments_results_' + category]).toContain(
        '{{value}}'
      );
    }
    for (const field of ['hidden', 'failed', 'skipped'])
      expect(catalog.social_comments_bulk_result).toContain(
        '{{' + field + '}}'
      );
    expect(catalog.social_comments_manage_rules_for).toContain('{{name}}');
    expect(catalog.select_all).toMatch(/\S/);
    expect(catalog.social_comments_since).toContain('{{date}}');
    expect(catalog.social_comments_until).toContain('{{date}}');
    expect(catalog.social_comments_last_activity).toContain('{{time}}');
    expect(catalog.social_comments_remove).toContain('{{value}}');
    expect(catalog.direct_messages_clear_filters).toMatch(/\S/);
  }
);
