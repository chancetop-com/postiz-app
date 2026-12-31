'use client';

import {
  FiCheck,
  FiCopy,
  FiCornerUpLeft,
  FiAlertCircle,
} from '@meronex/icons/fi';
import { hint } from './drawer.hint';
import { EmojiIcon } from '@gitroom/frontend/components/ui/icons';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { reactionEmojis } from '@gitroom/helpers/utils/direct-message-reactions';
import type { ReplyPolicy } from './reply.composer';
import { useEffect, useRef, useState } from 'react';
import { messagePlaceholder } from './message.placeholder';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Message } from './use.inbox';

function AiEmoji({ url }: { url: string }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <span>
        {messagePlaceholder(t('dm_ai_emoji_missing', 'AI emoji unavailable'))}
      </span>
    );
  return (
    <SafeImage
      src={url}
      referrerPolicy="no-referrer"
      alt={t('dm_ai_emoji', 'AI emoji')}
      width={20}
      height={20}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

const actionStyle =
  'pointer-events-auto flex size-7 items-center justify-center rounded-full bg-newBgColorInner text-newTextColor/70 shadow-sm transition-opacity hover:bg-btnSimple focus-visible:ring-2 focus-visible:ring-btnPrimary opacity-0 group-hover/message:opacity-100 focus:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100 [@media(any-pointer:coarse)]:opacity-100';

function CopyText({ text }: { text: string }) {
  const t = useT();
  const [result, setResult] = useState<'success' | 'failed'>();
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(undefined), 1600);
    return () => clearTimeout(timer);
  }, [result]);
  const label =
    result === 'success'
      ? t('dm_text_copied', 'Copied')
      : result === 'failed'
      ? t('dm_copy_failed', 'Could not copy text')
      : t('dm_copy_text', 'Copy text');
  const Icon =
    result === 'success'
      ? FiCheck
      : result === 'failed'
      ? FiAlertCircle
      : FiCopy;
  return (
    <button
      type="button"
      aria-label={label}
      {...hint(label)}
      className={
        actionStyle +
        (result === 'success'
          ? ' !opacity-100 !text-green-600'
          : result === 'failed'
          ? ' !opacity-100 !text-red-600'
          : '')
      }
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setResult('success');
        } catch {
          setResult('failed');
        }
      }}
    >
      <Icon size={16} aria-hidden="true" />
      {result && (
        <span role="status" className="sr-only">
          {label}
        </span>
      )}
    </button>
  );
}

interface ReactionProps {
  onQuote?: () => void;
  message: Message;
  enabled: boolean;
  integrationId: string;
  conversationId: string;
  onResult: (policy: ReplyPolicy, message?: Message) => void;
}

export function MessageReactions(props: ReactionProps) {
  const t = useT();
  const { message, enabled } = props;
  const canReact =
    enabled && message.reactionTarget && message.direction === 'inbound';
  const copy = message.type === 'text' && message.text;
  if (!message.reactions?.length && !canReact && !props.onQuote && !copy)
    return null;
  const quoteLabel = t('dm_quote_reply', 'Quote reply');
  return (
    <>
      {!!message.reactions?.length && (
        <span
          className={
            'absolute -bottom-1.5 z-10 inline-flex items-center gap-1 rounded-full border border-newTableBorder bg-newBgColorInner px-1.5 py-0.5 text-xs shadow-sm ' +
            (message.direction === 'inbound' ? 'end-1' : 'start-1')
          }
        >
          {message.reactions.map(({ actor, emoji, aiEmojiUrl }) => (
            <span
              key={actor + (emoji || aiEmojiUrl)}
              title={
                actor === 'merchant'
                  ? t('dm_our_reaction', 'Your reaction')
                  : t('dm_customer_reaction', 'Customer reaction')
              }
            >
              {aiEmojiUrl ? <AiEmoji url={aiEmojiUrl} /> : emoji}
            </span>
          ))}
        </span>
      )}
      {canReact && <ReactionPicker {...props} />}
      {(props.onQuote || copy) && (
        <span
          className={
            'absolute top-1/2 z-20 flex -translate-y-1/2 gap-1 ' +
            (message.direction === 'outbound'
              ? 'end-full flex-row-reverse ' +
                (message.sendState === 'failed' ? 'me-7' : 'me-1')
              : canReact
              ? 'start-full ms-9'
              : 'start-full ms-1')
          }
        >
          {props.onQuote && (
            <button
              type="button"
              className={actionStyle}
              aria-label={quoteLabel}
              {...hint(quoteLabel)}
              onClick={props.onQuote}
            >
              <FiCornerUpLeft aria-hidden="true" size={16} />
            </button>
          )}
          {copy && <CopyText text={copy} />}
        </span>
      )}
    </>
  );
}

function ReactionPicker({
  message,
  integrationId,
  conversationId,
  onResult,
}: ReactionProps) {
  const t = useT();
  const fetch = useFetch();
  const trigger = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLSpanElement>(null);
  const [open, show] = useState(false);
  const [below, setBelow] = useState(false);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!area.current?.contains(event.target as Node)) show(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const chosen = message.reactions?.find(
    (item) => item.actor === 'merchant'
  )?.emoji;
  const label = t('dm_react', 'React');

  async function choose(emoji: string) {
    if (busy) return;
    show(false);
    setError(false);
    setBusy(true);
    try {
      const response = await fetch(
        '/direct-messages/conversations/' +
          encodeURIComponent(conversationId) +
          '/reactions?' +
          new URLSearchParams({ integrationId }),
        {
          method: 'POST',
          body: JSON.stringify({
            messageId: message.id,
            emoji,
            operation: emoji === chosen ? 'remove' : 'add',
          }),
        },
        { returnHandledResponse: true }
      );
      const data = await response.json();
      if (data?.eligibility)
        onResult(
          data,
          data.message?.id === message.id ? data.message : undefined
        );
      if (!response.ok || !data.message) setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      trigger.current?.focus({ preventScroll: true });
    }
  }
  return (
    <span
      ref={area}
      className="pointer-events-none absolute inset-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) show(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          show(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        {...(!open && hint(label))}
        aria-label={label}
        ref={trigger}
        className={
          actionStyle +
          ' absolute top-1/2 z-20 -translate-y-1/2 start-full ms-1'
        }
        disabled={busy}
        aria-expanded={open}
        onClick={() => {
          const bubble = area.current;
          const log = bubble?.closest('[role="log"]');
          if (!open && bubble && log) {
            setBelow(
              bubble.getBoundingClientRect().top -
                log.getBoundingClientRect().top <
                52
            );
          }
          setError(false);
          show(!open);
        }}
      >
        <EmojiIcon size={16} />
      </button>
      {open && (
        <span
          role="group"
          aria-label={label}
          className={
            'pointer-events-auto absolute start-0 z-30 inline-flex w-max gap-1 rounded-full border border-newTableBorder bg-newBgColorInner p-1 shadow-menu ' +
            (below ? 'top-full mt-2' : 'bottom-full mb-2')
          }
        >
          {reactionEmojis.map((emoji) => (
            <button
              type="button"
              key={emoji}
              aria-pressed={emoji === chosen}
              className="size-8 rounded-full text-base transition-transform hover:scale-125 focus-visible:ring-2 focus-visible:ring-btnPrimary aria-pressed:bg-boxFocused"
              onClick={() => void choose(emoji)}
            >
              {emoji}
            </button>
          ))}
        </span>
      )}
      {error && (
        <span
          role="alert"
          className="absolute start-0 top-full z-20 mt-1 w-max max-w-[65vw] rounded-lg bg-newBgColorInner px-2 py-1 text-xs text-red-500 shadow-sm"
        >
          {t('dm_reaction_failed', 'Could not update the reaction.')}
        </span>
      )}
    </span>
  );
}
