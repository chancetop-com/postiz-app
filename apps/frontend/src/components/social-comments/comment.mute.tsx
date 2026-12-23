import { createContext, useContext, useState } from 'react';
import useSWRMutation from 'swr/mutation';
import { FiBellOff, FiLoader } from '@meronex/icons/fi';
import { InboxConfirmation } from './inbox.dialog';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { SocialPost } from '@gitroom/helpers/utils/social-comments';

export const MuteScope = createContext<{
  generation?: string;
  changed: (id: string, muted: boolean) => Promise<unknown>;
} | null>(null);

function useMute(channel: string) {
  const fetch = useFetch();
  return useSWRMutation(
    '/social-comments/' + channel + '/mute',
    async (
      url: string,
      {
        arg,
      }: {
        arg: {
          generation?: string;
          reference?: string;
          postId: string;
          muted: boolean;
        };
      }
    ) => {
      const result = await fetch(
        url,
        { method: 'POST', body: JSON.stringify(arg) },
        { returnHandledResponse: true }
      );
      if (!result.ok) throw result;
      return result.json();
    }
  );
}

export function MutePost({
  channel,
  post,
}: {
  channel: string;
  post: SocialPost;
}) {
  const scope = useContext(MuteScope);
  const { trigger, isMutating } = useMute(channel);
  const [confirming, setConfirming] = useState(false);
  const toast = useToaster();
  const t = useT();
  if (
    !scope ||
    post.access !== 'owner' ||
    !(scope.generation || post.muteReference)
  )
    return null;
  const label = post.muted
    ? t('social_comments_unmute', 'Unmute')
    : t('social_comments_mute', 'Mute post');
  const change = async () => {
    if (isMutating) return;
    const result = await trigger(
      {
        postId: post.id,
        muted: !post.muted,
        ...(post.muteReference
          ? { reference: post.muteReference }
          : { generation: scope.generation }),
      },
      { throwOnError: false }
    );
    setConfirming(false);
    if (!result) {
      toast.show(
        t(
          'social_comments_write_failed',
          'Could not save this change. Try again.'
        ),
        'warning'
      );
      return;
    }
    await scope.changed(post.id, !post.muted).catch(() => {});
  };
  return (
    <>
      <button
        type="button"
        className="relative text-xs hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary"
        disabled={isMutating}
        aria-busy={isMutating}
        aria-label={label}
        aria-haspopup={post.muted ? undefined : 'dialog'}
        onClick={post.muted ? change : () => setConfirming(true)}
      >
        {isMutating && !confirming ? (
          <FiLoader size={14} className="animate-spin" aria-hidden="true" />
        ) : (
          label
        )}
      </button>
      {confirming && !post.muted && (
        <InboxConfirmation
          title={t('social_comments_mute_title', 'Mute this post?')}
          icon={<FiBellOff aria-hidden="true" size={17} />}
          label={label}
          busy={isMutating}
          onConfirm={change}
          dismiss={() => setConfirming(false)}
        >
          <p className="whitespace-pre-line">
            {t(
              'social_comments_mute_effect',
              'You’ll stop receiving alerts for this post. Comments will still appear in the list, and syncing and comment-triggered automations will continue.'
            )}
          </p>
        </InboxConfirmation>
      )}
    </>
  );
}
