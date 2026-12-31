import SafeImage from '@gitroom/react/helpers/safe.image';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useState } from 'react';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import {
  profileByUsername,
  SocialProfileLink,
} from '@gitroom/frontend/components/ui/social.profile.link';
import { sourceLabel } from './message.context';
import type { Conversation } from './use.inbox';
export type Profile = Pick<
  Conversation,
  'name' | 'username' | 'correspondentId' | 'picture' | 'platform'
>;
export function identity(row: Profile) {
  return (
    row.name ||
    (row.username ? '@' + row.username.replace(/^@/, '') : row.correspondentId)
  );
}

export function Avatar({
  row,
  decorative = false,
  source = 'conversation',
  size = 'md',
}: {
  row: Profile;
  decorative?: boolean;
  source?: 'conversation' | 'comment';
  size?: 'sm' | 'md';
}) {
  const [failed, setFailed] = useState<string>();
  const canShowPicture =
    row.platform === 'facebook' ||
    (source === 'comment' && row.platform === 'tiktok-business');
  const initials = (row.name || row.username || row.correspondentId)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden={decorative || undefined}
      className={
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-btnSimple font-semibold text-btnText ' +
        (size === 'sm' ? 'size-7 text-xs' : 'size-11 text-sm')
      }
    >
      {canShowPicture && row.picture && failed !== row.picture ? (
        <SafeImage
          className="size-full object-cover"
          src={row.picture}
          alt={identity(row)}
          referrerPolicy="no-referrer"
          onError={() => setFailed(row.picture)}
        />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
    </span>
  );
}

function platformName(platform: string) {
  if (platform === 'facebook') return 'Facebook';
  if (platform === 'tiktok-business') return 'TikTok';
  return 'Instagram';
}

type Sender = Profile &
  Pick<Conversation, 'adReferral' | 'mutualFollow' | 'entrySource'>;

export function ConversationSource({
  row,
  showHandle,
}: {
  row: Sender;
  showHandle?: boolean;
}) {
  const t = useT();
  const handle = row.username?.replace(/^@/, '');
  const distinct =
    showHandle &&
    row.name &&
    handle &&
    handle !== row.correspondentId &&
    row.name.replace(/^@/, '') !== handle;
  const source = row.entrySource
    ? sourceLabel(row.entrySource, t)
    : row.adReferral
    ? t('dm_ad_referral', 'Ad referral')
    : row.platform === 'facebook'
    ? 'Messenger'
    : row.platform === 'tiktok-business'
    ? t('dm_source_tiktok', 'TikTok DM')
    : 'Instagram Direct';
  return (
    <span className="block truncate text-xs font-normal text-newTextColor/70">
      {distinct && <span>@{handle} · </span>}
      <span>{source}</span>
    </span>
  );
}

function SendingAccount({
  platform,
  name,
  send,
}: {
  platform: string;
  name: string;
  send?: boolean;
}) {
  const t = useT();
  const { directMessagesAutomations } = useVariables();
  const access = !directMessagesAutomations
    ? t(
        'direct_messages_read_only',
        'Read-only. You can view messages, but replies and changes are disabled.'
      )
    : send === true
    ? t('dm_access_send', 'Messaging permission granted')
    : send === false
    ? t('dm_access_blocked', 'Sending unavailable for this channel')
    : t('dm_access_unknown', 'Sending permission not confirmed');
  const info = [
    t('dm_reply_account', 'Your account'),
    name,
    platformName(platform),
    access,
  ].join(' · ');
  return (
    <span
      role="img"
      aria-label={info}
      className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-btnSimple px-2 py-1 text-xs font-medium"
    >
      <PlatformIcon identifier={platform} size={15} className="shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}

export function Correspondent({
  row,
  channelName,
  send,
}: {
  row: Sender;
  channelName?: string;
  send?: boolean;
}) {
  const t = useT();
  const { platform, username, name, mutualFollow } = row;
  const handle = username?.replace(/^@/, '');
  const profile = profileByUsername(platform, username, row.correspondentId);
  return (
    <span className="block">
      <span className="flex flex-wrap items-center gap-1">
        {name && <span className="truncate">{name}</span>}
        {handle ? (
          <span className="max-w-full truncate">
            <SocialProfileLink {...profile}>@{handle}</SocialProfileLink>
          </span>
        ) : (
          !name && row.correspondentId
        )}
        {channelName && (
          <SendingAccount platform={platform} name={channelName} send={send} />
        )}
      </span>
      <span className="flex flex-wrap items-center gap-x-2 text-xs font-normal text-newTextColor/75">
        <ConversationSource row={row} />
        {(name || handle) && (
          <span className="truncate" title={row.correspondentId}>
            {row.correspondentId}
          </span>
        )}

        {typeof mutualFollow === 'boolean' && (
          <span>
            {mutualFollow
              ? t('dm_mutual_follow', 'Following each other')
              : t('dm_not_mutual', 'No mutual follow')}
          </span>
        )}
      </span>
    </span>
  );
}

export function MessageTime({ value }: { value: string }) {
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const date = new Date(value);
  return (
    <time
      dateTime={value}
      title={date.toLocaleString(locale)}
      className="text-xs text-newTextColor/70"
    >
      {date.toLocaleString(locale, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })}
    </time>
  );
}
