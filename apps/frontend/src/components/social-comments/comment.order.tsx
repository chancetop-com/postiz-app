'use client';

import type { HandlingFilter } from '@gitroom/helpers/utils/social-comments';
import type { ComponentPropsWithoutRef } from 'react';
import { SelectControl } from '@gitroom/react/form/select';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export function InboxSelect({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SelectControl>) {
  return (
    <SelectControl
      picker
      className={className ?? 'w-full max-w-full'}
      {...props}
    />
  );
}

export function HandlingSelect({
  value,
  onChange,
  className,
}: {
  value?: HandlingFilter;
  onChange: (value?: 'handled' | 'unhandled') => void;
  className?: string;
}) {
  const t = useT();
  const label = t('social_comments_handling', 'Handling status');
  const select = (
    <InboxSelect
      plain={!!className}
      className={className}
      aria-label={label}
      value={value ?? 'all'}
      onChange={(event) => {
        const next = event.currentTarget.value;
        onChange(next === 'handled' || next === 'unhandled' ? next : undefined);
      }}
    >
      <option value="all">{t('billing_all_statuses', 'All statuses')}</option>
      <option value="unhandled">
        {t('social_comments_unhandled', 'Unhandled')}
      </option>
      <option value="handled">{t('social_comments_handled', 'Handled')}</option>
    </InboxSelect>
  );
  return className ? (
    select
  ) : (
    <label>
      {label}
      {select}
    </label>
  );
}

export function CommentOrder({
  outlined,
  posts,
  orders,
  order,
  onChange,
}: {
  outlined?: boolean;
  posts?: boolean;
  orders: readonly string[];
  order?: string;
  onChange: (order: string) => void;
}) {
  const t = useT();
  if (orders.length < 2) return null;
  const newest = t('social_comments_order_newest', 'Newest first');
  const oldest = t('social_comments_order_oldest', 'Oldest first');
  const labels: Record<string, string> = {
    latest: t('social_comments_latest', 'Latest activity'),
    earliest: t('social_comments_earliest', 'Earliest activity'),
    activity: t('social_comments_latest', 'Latest activity'),
    priority: t('social_comments_priority', 'Unanswered first'),
    waiting: t('social_comments_waiting', 'Longest waiting'),
    comments: t('social_comments_most', 'Most comments'),
    default: t('social_comments_order_default', 'Platform default'),
    chronological: oldest,
    reverse_chronological: newest,
    newest: posts
      ? t('social_comments_newest_post', 'Newest published')
      : newest,
    oldest: posts
      ? t('social_comments_oldest_post', 'Oldest published')
      : oldest,
    smart: t('social_comments_order_smart', 'Smart order'),
    likes: t('social_comments_order_likes', 'Most likes'),
    replies: t('social_comments_order_replies', 'Most replies'),
    original: t('social_comments_order_original', 'Original order'),
  };
  return (
    <InboxSelect
      plain
      className={
        outlined
          ? 'max-w-[48%] border border-newTableBorder ps-1'
          : 'max-w-[48%]'
      }
      aria-label={t('social_comments_order', 'Comment order')}
      value={order ?? orders[0]}
      onChange={(event) => onChange(event.target.value)}
    >
      {orders.map((value) => (
        <option value={value} key={value}>
          {labels[value]}
        </option>
      ))}
    </InboxSelect>
  );
}
