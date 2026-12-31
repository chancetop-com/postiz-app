'use client';

import SafeImage from '@gitroom/react/helpers/safe.image';
import { Fragment, useState } from 'react';
import { messagePlaceholder } from './message.placeholder';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  MediaViewer,
  ViewerMedia,
} from '@gitroom/frontend/components/ui/media.viewer';
import { PlayIcon } from '@gitroom/frontend/components/ui/icons';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { InlineSticker } from './message.attachments';
import { hint } from './drawer.hint';
import type { Message } from './use.inbox';

function webLink(value?: string) {
  if (
    !value ||
    !/^https?:\/\/[^\s/\\]/i.test(value) ||
    /[\s\\\u0000-\u001f]/u.test(value)
  )
    return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url;
  } catch {
    // Preserve malformed links as plain text.
  }
}

const external = { target: '_blank', rel: 'noopener noreferrer' };

export function MessageText({ text }: { text: string }) {
  return text
    .split(/(https?:\/\/[^\s<>"'，。！？；、（）【】「」“”‘’]+)/gi)
    .map((part, i) => {
      if (i % 2 === 0) return part;
      const label = part
        .replace(/[.,!?;:…]+$/u, '')
        .replace(/\)$/, (match) => (part.includes('(') ? match : ''));
      const url = webLink(label);
      if (!url) return part;
      return (
        <Fragment key={i}>
          <a
            href={url.href}
            {...external}
            className="underline underline-offset-2"
          >
            {label}
          </a>
          {part.slice(label.length)}
        </Fragment>
      );
    });
}

function Story({
  url,
  kind,
}: {
  url?: string;
  kind?: Message['display']['storyKind'];
}) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const label = t('dm_instagram_story', 'Instagram Story');
  const [open, show] = useState(false);
  const [tryVideo, setTryVideo] = useState(false);
  const path = url?.split(/[?#]/, 1)[0] ?? '';
  const video = tryVideo || /\.(mp4|mov|webm|m4v)$/i.test(path);
  return (
    <figure className="w-52 max-w-full overflow-hidden rounded-xl border border-newTableBorder bg-newBgColorInner text-sm">
      {!url || failed ? (
        <div className="p-3 text-newTextColor/75">
          {messagePlaceholder(
            t('dm_story_expired', 'Story expired or unavailable')
          )}
        </div>
      ) : (
        <>
          <button
            type="button"
            aria-label={label}
            className="group relative grid h-52 w-full place-items-center bg-newBgColor focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary"
            onClick={() => show(true)}
          >
            {video ? (
              <>
                <VideoFrame
                  url={url}
                  label={label}
                  className="absolute size-full object-contain"
                  onError={() => setFailed(true)}
                />
                <span
                  aria-hidden="true"
                  className="relative grid size-10 place-items-center rounded-full bg-black/60 text-white group-hover:bg-black/75"
                >
                  <PlayIcon size={22} />
                </span>
              </>
            ) : (
              <SafeImage
                src={url}
                loading="lazy"
                alt={label}
                referrerPolicy="no-referrer"
                className="absolute size-full object-contain"
                onError={() =>
                  /\.(png|jpe?g|webp|gif|avif)$/i.test(path)
                    ? setFailed(true)
                    : setTryVideo(true)
                }
              />
            )}
          </button>
          {open && (
            <MediaViewer
              label={label}
              kind={video ? 'video' : 'image'}
              onClose={() => show(false)}
            >
              <ViewerMedia
                src={url}
                kind={video ? 'video' : 'image'}
                ephemeral
                onError={() => setFailed(true)}
              />
            </MediaViewer>
          )}
        </>
      )}
      <figcaption className="px-3 py-2 text-xs font-medium">
        {kind === 'mention'
          ? t('dm_story_mention', 'Mention in an Instagram Story')
          : kind === 'story'
          ? label
          : t('dm_story_reply', 'Reply to an Instagram Story')}
      </figcaption>
    </figure>
  );
}

function StickerImage({
  url,
  stickerId,
}: {
  url?: string;
  stickerId?: string;
}) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const valid = !failed ? webLink(url) : undefined;
  if (valid)
    return (
      <InlineSticker
        src={valid.href}
        label={t('dm_sticker', 'Sticker')}
        onError={() => setFailed(true)}
      />
    );
  return (
    <span className="max-w-full rounded-lg bg-btnSimple px-3 py-1.5 text-sm [overflow-wrap:anywhere]">
      {stickerId === '369239263222822' ? (
        <span
          className="text-3xl"
          role="img"
          aria-label={t('dm_sticker', 'Sticker')}
        >
          👍
        </span>
      ) : (
        messagePlaceholder(
          [t('dm_sticker', 'Sticker'), stickerId].filter(Boolean).join(' ')
        )
      )}
    </span>
  );
}

function UnavailableCard() {
  const t = useT();
  return messagePlaceholder(
    t(
      'dm_unavailable_card',
      'This card cannot be displayed here. View it in the original app.'
    )
  );
}

function CardImage({
  url,
  onlyContent,
}: {
  url: string;
  onlyContent: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return onlyContent ? (
      <div className="px-3 pt-3">
        <UnavailableCard />
      </div>
    ) : null;
  return (
    <SafeImage
      src={url}
      onError={() => setFailed(true)}
      loading="lazy"
      referrerPolicy="no-referrer"
      alt=""
      className="max-h-48 w-full object-contain"
    />
  );
}

export function RichContent({
  message,
  locate,
}: {
  message: Message;
  locate: (id: string) => void;
}) {
  const t = useT();
  const { story, quote, display } = message;
  const original = !quote?.unavailable && quote?.id;
  const Quote = original ? 'button' : 'blockquote';
  const labels = {
    post: t('dm_shared_post', 'Shared post'),
    reel: t('dm_reel', 'Reel'),
    link: t('dm_link', 'Shared link'),
    location: t('dm_location', 'Location'),
    card: t('dm_card', 'Message card'),
    product: t('dm_product', 'Product'),
    qa: t('dm_qa', 'Q&A'),
  };
  return (
    <>
      {story ? (
        <Story key={story.url} url={story.url} kind={display?.storyKind} />
      ) : (
        quote && (
          <Quote
            {...(original
              ? {
                  type: 'button' as const,
                  onClick: () => locate(original),
                  ...hint(t('dm_go_to_original', 'Go to original message')),
                }
              : {})}
            className={
              'max-w-full border-s-2 border-btnPrimary bg-newBgColor px-3 py-1.5 text-start text-sm text-newTextColor/80 [overflow-wrap:anywhere]' +
              (original
                ? ' hover:bg-boxFocused focus-visible:ring-2 focus-visible:ring-btnPrimary'
                : '')
            }
          >
            {quote.text && (
              <span className="block text-xs font-semibold">
                {t('dm_quoted_message', 'Quoted message')}
              </span>
            )}
            {quote.text ||
              messagePlaceholder(
                quote.unavailable
                  ? t('dm_quote_unavailable', 'Quoted message unavailable')
                  : t('dm_quoted_media', 'Quoted media')
              )}
          </Quote>
        )
      )}
      {message.type === 'sticker' &&
        !message.attachments?.some(
          (file) => file.state === 'stored' || file.state === 'remote'
        ) && (
          <StickerImage
            key={display?.stickerUrl}
            url={display?.stickerUrl}
            stickerId={message.stickerId}
          />
        )}
      {display?.cards?.map((card, index) => {
        const url = !card.unavailable ? webLink(card.url) : undefined;
        const Card = url ? 'a' : 'div';
        return (
          <div
            key={index}
            className="w-72 max-w-full overflow-hidden rounded-xl border border-newTableBorder bg-newBgColorInner text-sm [overflow-wrap:anywhere]"
          >
            <Card
              {...(url && { ...external, href: url.href, title: url.hostname })}
              className={
                url
                  ? 'block transition-colors hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary'
                  : undefined
              }
            >
              {!card.unavailable && card.imageUrl && (
                <CardImage
                  key={card.imageUrl}
                  url={card.imageUrl}
                  onlyContent={
                    !card.title &&
                    !card.subtitle &&
                    !card.buttons?.length &&
                    !url
                  }
                />
              )}
              <div className="space-y-1 p-3">
                <div className="text-xs text-newTextColor/70">
                  {labels[card.kind]}
                </div>
                {card.unavailable ? (
                  <div>
                    {card.kind === 'post' ||
                    card.kind === 'reel' ||
                    card.kind === 'link' ? (
                      messagePlaceholder(
                        t(
                          'dm_unavailable_share',
                          'Private, deleted or unavailable'
                        )
                      )
                    ) : (
                      <UnavailableCard />
                    )}
                  </div>
                ) : (
                  <>
                    {card.title && (
                      <div className="font-semibold">{card.title}</div>
                    )}
                    {card.subtitle && <div>{card.subtitle}</div>}
                  </>
                )}
              </div>
            </Card>
            {!card.unavailable &&
              card.buttons?.map((button, i) => {
                const title =
                  typeof button === 'string' ? button : button.title;
                const link = typeof button !== 'string' && webLink(button.url);
                const className =
                  'block border-t border-newTableBorder px-3 py-2 text-center font-medium';
                return link ? (
                  <a
                    key={i}
                    {...external}
                    href={link.href}
                    className={
                      className +
                      ' text-btnPrimary hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary'
                    }
                  >
                    {title}
                  </a>
                ) : (
                  <div key={i} className={className}>
                    {title}
                  </div>
                );
              })}
          </div>
        );
      })}
      {display?.marketing && (
        <small>{t('dm_marketing', 'Marketing message')}</small>
      )}
      {display?.automation && (
        <small>
          {t('dm_platform_automation', 'Platform automation')} ·{' '}
          {display.automation}
        </small>
      )}
    </>
  );
}
