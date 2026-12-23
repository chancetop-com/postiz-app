import { HandlingSelect, InboxSelect } from './comment.order';
import { FilterDialog } from './inbox.dialog';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type {
  MentionFilters,
  MentionType,
} from '@gitroom/helpers/utils/social-mentions';

export function MentionControls({
  types,
  labels,
  filters,
  change,
  dismiss,
}: {
  types: MentionType[];
  labels: Record<MentionType, string>;
  filters: MentionFilters;
  change: (filters: MentionFilters) => void;
  dismiss: () => void;
}) {
  const t = useT();
  const all = t('all', 'All');
  return (
    <FilterDialog
      kind="mentions"
      query={filters}
      apply={change}
      dismiss={dismiss}
    >
      {(filters, change) => {
        const selectFilter = (
          key: keyof MentionFilters,
          label: string,
          options: Record<string, string>
        ) => (
          <label>
            {label}
            <InboxSelect
              aria-label={label}
              value={filters[key] ?? ''}
              onChange={(e) =>
                change({ ...filters, [key]: e.target.value || undefined })
              }
            >
              {Object.entries(options).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </InboxSelect>
          </label>
        );
        return (
          <>
            {selectFilter('type', t('label_type', 'Type'), {
              '': all,
              ...Object.fromEntries(types.map((type) => [type, labels[type]])),
            })}
            <HandlingSelect
              value={filters.handling}
              onChange={(handling) => change({ ...filters, handling })}
            />
            {selectFilter('reply', t('reply', 'Reply'), {
              '': all,
              yes: t('social_mentions_reply', 'Can reply here'),
              no: t('social_mentions_external', 'Reply on the platform'),
            })}
            {selectFilter(
              'order',
              t('social_mentions_order', 'Mention order'),
              {
                '': t('social_mentions_latest', 'Latest mentions'),
                oldest: t('social_mentions_earliest', 'Earliest mentions'),
              }
            )}
          </>
        );
      }}
    </FilterDialog>
  );
}

export function MentionSort({
  filters,
  change,
}: {
  filters: MentionFilters;
  change: (filters: MentionFilters) => void;
}) {
  const t = useT();
  return (
    <>
      <HandlingSelect
        className="max-w-[38%]"
        value={filters.handling}
        onChange={(handling) => change({ ...filters, handling })}
      />
      <InboxSelect
        plain
        className="max-w-[40%]"
        aria-label={t('social_mentions_order', 'Mention order')}
        value={filters.order ?? ''}
        onChange={(event) =>
          change({
            ...filters,
            order:
              event.currentTarget.value === 'oldest' ? 'oldest' : undefined,
          })
        }
      >
        <option value="">
          {t('social_mentions_latest', 'Latest mentions')}
        </option>
        <option value="oldest">
          {t('social_mentions_earliest', 'Earliest mentions')}
        </option>
      </InboxSelect>
    </>
  );
}
