import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import type { CommentCapabilities } from '@gitroom/helpers/utils/social-comments';

export function TikTokAccess({
  channel,
  access,
  inline = false,
}: {
  channel: Integrations;
  access?: CommentCapabilities;
  inline?: boolean;
}) {
  const t = useT();
  if (
    channel.identifier !== 'tiktok-business' ||
    !access?.read ||
    access.manage
  )
    return null;
  const prompt = access.reason === 'missing_consent';
  if (inline && !prompt) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 bg-newTableHeader px-4 py-3 text-sm">
      {!inline && (
        <span role="status">
          {t(
            'social_comments_tiktok_read_only',
            'You can read comments. Managing them is disabled.'
          )}
        </span>
      )}
      {prompt && (
        <ReconnectChannel channel={channel} inline purpose="social-comments" />
      )}
    </div>
  );
}
