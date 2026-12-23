'use client';

import { FiHeart, FiChevronDown } from '@meronex/icons/fi';
import { subscribeToChannelUpdates } from '@gitroom/frontend/components/launches/channel.popup';
import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from 'react';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type {
  CommentCapabilities,
  Discussion,
  SocialPost,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';

export type ReactionRequest = {
  key: string;
  postId: string;
  targetId: string;
  liked: boolean;
};

export const ReactionScope = createContext<{
  channel: Integrations;
  post: SocialPost;
  rows: Discussion[];
  version?: string;
  access?: CommentCapabilities;
  send: (
    request: ReactionRequest
  ) => Promise<{ status: 'confirmed' | 'uncertain' }>;
  refresh: () => Promise<unknown>;
  block: (status: number) => void;
} | null>(null);

type Attempt = {
  request: ReactionRequest;
  pending: boolean;
  confirmed?: true;
  failed?: boolean;
  prior: SocialComment['reaction'];
};
const History = createContext<{
  denied: Set<string>;
  deny: (binding: string) => void;
  attempts: Map<string, Attempt>;
  save: (address: string, attempt?: Attempt) => void;
} | null>(null);

// Keep unresolved requests under the member's workspace, across navigation.
export function ReactionHistory({ children }: { children: ReactNode }) {
  const [denied, update] = useState(() => new Set<string>());
  const deny = (binding: string) =>
    update((previous) => new Set(previous).add(binding));
  useEffect(
    () => subscribeToChannelUpdates(() => update(new Set<string>())),
    []
  );
  const [attempts, set] = useState(() => new Map<string, Attempt>());
  function save(address: string, attempt?: Attempt) {
    set((previous) => {
      const next = new Map(previous);
      if (attempt) next.set(address, attempt);
      else next.delete(address);
      return next;
    });
  }
  return (
    <History.Provider value={{ attempts, save, denied, deny }}>
      {children}
    </History.Provider>
  );
}

// Some Instagram reads omit the account's reaction. Keep an explicit
// unlike action available without pretending we know the current state.
export function ReactionAlternative({ children }: { children: ReactNode }) {
  const [open, toggle] = useState(false);
  const t = useT();
  const label = t(
    'social_comments_reaction_unknown',
    'The reaction from this channel is unknown.'
  );
  return (
    <span
      className="inline-flex items-center"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          toggle(false);
          e.currentTarget.querySelector('button')?.focus();
        }
      }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        onClick={() => toggle(!open)}
        className="rounded p-1 hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
      >
        <FiChevronDown aria-hidden="true" />
      </button>
      {open && children}
    </span>
  );
}

export function useReactionFailureToast() {
  const t = useT();
  const toast = useToaster();
  return () =>
    toast.show(
      t('social_comments_reaction_failed', 'Could not update the reaction.'),
      'warning'
    );
}

export function CommentReaction({ item }: { item: SocialComment }) {
  const t = useT();
  const showFailure = useReactionFailureToast();
  const [other, setOther] = useState<SocialComment>();
  const scope = useContext(ReactionScope);
  const store = useContext(History);
  if (
    !scope ||
    !store ||
    item.hidden ||
    item.blocked ||
    scope.post.access !== 'owner'
  )
    return null;
  const { channel, post, access, send, refresh, block } = scope;
  const { attempts, save, denied, deny } = store;
  const binding = JSON.stringify([channel.id, channel.internalId]);
  const address = JSON.stringify([
    channel.id,
    channel.internalId,
    post.id,
    item.id,
  ]);
  const saved = attempts.get(address);
  const attempt = saved?.confirmed ? undefined : saved;
  const reaction = attempt ? attempt.prior : item.reaction ?? saved?.prior;
  const instagram = channel.identifier === 'instagram';
  const liked = reaction === 'like';
  const desiredLike = attempt?.request.liked ?? !liked;
  const needsCheck = attempt && !attempt.failed && !attempt.pending;
  const action = needsCheck
    ? t('social_comments_check_reaction', 'Check reaction')
    : !desiredLike
    ? t('social_comments_unlike', 'Unlike')
    : t('social_comments_like', 'Like');
  const tiktok = channel.identifier === 'tiktok-business';
  const permission =
    tiktok && access?.manage
      ? 'allowed'
      : access?.actions?.[desiredLike ? 'like' : 'unlike'];
  async function submit(desired: boolean) {
    if (attempt?.pending) return;
    const request = attempt?.request ?? {
      key: crypto.randomUUID(),
      postId: post.id,
      targetId: item.id,
      liked: desired,
    };
    const record = { request, prior: reaction, pending: true };
    save(address, record);
    try {
      const response = await send(request);
      if (response.status !== 'confirmed') {
        save(address, { ...record, pending: false });
        return;
      }
      save(
        address,
        instagram && access?.mode === 'on-demand'
          ? {
              request,
              prior: request.liked ? 'like' : 'none',
              pending: false,
              confirmed: true,
            }
          : undefined
      );
      void refresh().catch(() => {});
    } catch (error) {
      if (error instanceof Response && error.status < 500) {
        const result = await error.json().catch(() => undefined);
        const different = result?.reason === 'other_reaction';
        if (
          instagram &&
          error.status === 422 &&
          result?.reason === 'missing_consent'
        )
          deny(binding);
        if (different) setOther(item);
        const failed = error.status === 400 && !different;
        if (failed) showFailure();
        save(
          address,
          failed ? { ...record, pending: false, failed: true } : undefined
        );
        if (error.status === 403 || error.status === 409) block(error.status);
        if (error.status === 422) void refresh().catch(() => {});
      } else save(address, { ...record, pending: false });
    }
  }
  if (
    !tiktok &&
    channel.identifier !== 'facebook' &&
    !(instagram && permission)
  )
    return null;
  if (
    instagram &&
    (permission === 'missing_consent' ||
      (permission === 'allowed' && denied.has(binding)))
  )
    return (
      <span className="flex flex-wrap gap-2 text-sm">
        <span>
          {t(
            'social_comments_like_consent',
            'Likes need additional permission.'
          )}
        </span>
        <ReconnectChannel inline channel={channel} purpose="social-comments" />
      </span>
    );
  if (reaction === 'other' || other === item)
    return (
      <span className="block text-xs">
        {t('social_comments_other_reaction', 'This Page has another reaction.')}
      </span>
    );
  return (
    <span className="relative inline-flex flex-wrap items-center gap-2 text-[13px]">
      {instagram && needsCheck && (
        <span role="status">
          {t(
            'social_comments_check_instagram',
            'Reaction unconfirmed. Check on Instagram.'
          )}
        </span>
      )}
      {!reaction &&
        !(instagram && permission === 'allowed' && access?.manage) &&
        permission !== 'missing_consent' && (
          <span>
            {t(
              'social_comments_reaction_unknown',
              'The reaction from this channel is unknown.'
            )}
          </span>
        )}
      {reaction && permission === 'role' && (
        <span>
          {t(
            'social_comments_reaction_role',
            'Your Page role does not allow this action.'
          )}
        </span>
      )}
      {liked && (
        <span
          className={
            permission === 'allowed' && access?.manage ? 'sr-only' : undefined
          }
        >
          {t('social_comments_liked', 'Liked by this channel')}
        </span>
      )}
      {permission === 'allowed' && access?.manage && (
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded py-1.5 hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60"
          disabled={attempt?.pending}
          onClick={() => submit(desiredLike)}
          aria-label={action}
        >
          <FiHeart
            aria-hidden="true"
            size={16}
            className={liked ? 'fill-current text-rose-600' : ''}
          />
          {needsCheck
            ? action
            : item.likeCount != null && item.likeCount > 0
            ? item.likeCount
            : null}
        </button>
      )}
      {instagram &&
        permission === 'allowed' &&
        access?.manage &&
        !attempt &&
        !reaction &&
        access.actions?.unlike === 'allowed' && (
          <ReactionAlternative>
            <button
              type="button"
              className="rounded text-[13px] hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary"
              onClick={() => submit(false)}
            >
              {t('social_comments_unlike', 'Unlike')}
            </button>
          </ReactionAlternative>
        )}
    </span>
  );
}
