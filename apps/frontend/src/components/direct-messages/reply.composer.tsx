'use client';
import {
  type ImageObservation,
  type PostIntent,
  useImageAccess,
  OwnPostPicker,
} from './tiktok.composer';
import { ReviewAttempt, type ReplyReview } from './reply.review';
import { TemplatePicker, useTemplateSendAccess } from './template.library';
import type { TemplateRef } from '@gitroom/helpers/utils/message.template';

import { replyTextLimit } from '@gitroom/helpers/utils/direct-message.files';
import { messagePlaceholder } from './message.placeholder';
import { useReplyAttachments } from './reply.attachments';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { hint, toolStyle } from './drawer.hint';
import { AiFillExclamationCircle } from '@meronex/icons/ai';
import { EmojiIcon } from '@gitroom/frontend/components/ui/icons';
import type { Message } from './use.inbox';
import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useState,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';

export interface ReplyPolicy {
  policyVersion?: string;
  instagramReview?: ReplyReview;
  tiktokReview?: ReplyReview;
  serverTime: string;
  observedAt?: number;
  quotaPhase?: 'active' | 'inactive' | null;
  remainingQuota?: number | null;
  inactiveQuota?: number;
  eligibility: {
    allowed: boolean;
    deadline: string | null;
    source?: 'standard' | 'ad' | 'human_agent' | null;
    humanAgentDeadline?: string | null;
    reason: string | null;
  };
  capabilities?: ImageObservation & {
    reactions?: boolean;
    send: boolean;
    typing?: boolean;
  };
}

// Anchor once per server observation so local skew and unrelated renders
// cannot restart the countdown.
export function useReplyWindow(policy?: ReplyPolicy) {
  const { directMessagesAutomations } = useVariables();
  const eligibility = policy?.eligibility;
  const localEnd = (time?: string | null) =>
    time && policy?.observedAt !== undefined
      ? policy.observedAt + Date.parse(time) - Date.parse(policy.serverTime)
      : 0;
  const [expired, setExpired] = useState(0);
  const fallback =
    eligibility?.allowed &&
    eligibility.humanAgentDeadline &&
    expired >= localEnd(eligibility.deadline);
  const deadline = fallback
    ? eligibility.humanAgentDeadline
    : eligibility?.deadline;
  const source = fallback ? 'human_agent' : eligibility?.source;
  const end = localEnd(deadline);
  useEffect(() => {
    const delay = end - Date.now();
    if (!end) return;
    const timer = setTimeout(() => setExpired(end), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [end]);
  // Time alone can replace even an exhausted active allowance. Only
  // transition with a server-provided balance and valid send access.
  const rollover =
    policy?.quotaPhase === 'active' &&
    !!end &&
    expired === end &&
    typeof policy.inactiveQuota === 'number' &&
    policy.capabilities?.send &&
    (policy.eligibility.allowed ||
      ['sending', 'confirmation_pending', 'quota_exhausted'].includes(
        policy.eligibility.reason ?? ''
      ));
  const inactive = policy?.quotaPhase === 'inactive' || rollover;
  const remainingQuota = rollover
    ? policy.inactiveQuota
    : policy?.remainingQuota;
  const reason = !directMessagesAutomations
    ? 'read_only'
    : !rollover && !policy?.eligibility?.allowed
    ? policy?.eligibility?.reason ?? 'unavailable'
    : policy?.quotaPhase && typeof remainingQuota !== 'number'
    ? 'unknown_window'
    : remainingQuota === 0
    ? 'quota_exhausted'
    : inactive
    ? null
    : !end
    ? 'unknown_window'
    : end === expired
    ? 'expired'
    : null;
  return {
    end: inactive ? Infinity : end,
    reason,
    policy,
    remainingQuota,
    inactive,
    deadline: inactive ? null : deadline,
    source,
  };
}

type ReplyWindow = ReturnType<typeof useReplyWindow>;

// Mark only manual sends made from the Human Agent window. If a regular
// send crosses the deadline in flight, the server can still stop it.
function manualReplyBody(reply: ReplyWindow, item: object) {
  return JSON.stringify(
    reply.source === 'human_agent' ? { ...item, inquiryAnswer: true } : item
  );
}

function useReplyRestriction(reply: ReplyWindow, busy = false) {
  const t = useT();
  const reason = useReason(busy ? 'sending' : reply.reason);
  return reply.reason === 'quota_exhausted' && !reply.inactive
    ? t(
        'dm_tiktok_wait',
        'You can send 3 more replies when the countdown ends.'
      )
    : reason;
}

function replyWindowDetails(
  t: ReturnType<typeof useT>,
  { source, remainingQuota, inactive }: ReplyWindow
) {
  if (typeof remainingQuota === 'number') {
    return {
      label:
        (inactive
          ? t('dm_tiktok_additional', 'Additional replies left')
          : t('dm_tiktok_remaining', 'Replies left')) +
        ' · ' +
        remainingQuota +
        (inactive ? ' / 3' : ' / 10'),
      rule: t(
        'dm_tiktok_rule',
        'Each new incoming message resets the allowance to 10 replies for 48 hours. After that, you can send 3 more in total. Unused replies expire. Mutual follows have the same limits.'
      ),
    };
  }
  if (source === 'human_agent')
    return {
      label: t('dm_human_agent', 'Human Agent'),
      rule: t(
        'dm_human_rule',
        'Only a person may answer this inquiry, without promotion or automation, within 7 days of the last qualifying customer action.'
      ),
    };
  if (source === 'ad')
    return {
      label: t('dm_ad_window', 'Ad reply window'),
      rule: t(
        'dm_ad_rule',
        'Up to 7 days from the first message after the ad. Clicking the ad alone does not open this window. Later messages do not restart it.'
      ),
    };
  return {
    label: t('dm_standard_reply', 'Standard reply'),
    rule: t(
      'dm_standard_rule',
      'You can reply for 24 hours after the latest qualifying customer action, such as a message or Get Started. Your own replies do not extend this window.'
    ),
  };
}

export function ReplyDeadline({ reply }: { reply: ReplyWindow }) {
  const t = useT();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const { end, deadline, source, inactive, reason } = reply;
  const [now, tick] = useState(Date.now);
  const blocked = useReplyRestriction(reply);
  const paused = reason && reason !== 'quota_exhausted';
  const closed = reason === 'expired' || reason === 'window_rejected';
  const counting = !paused && !inactive && !!deadline && Number.isFinite(end);
  useEffect(() => {
    const delay = end - Date.now();
    if (!counting || !(delay > 0)) return;
    const timer = setTimeout(() => tick(Date.now()), delay % 1000 || 1000);
    return () => clearTimeout(timer);
  }, [now, end, counting]);
  if (!reply.policy) return null;
  const seconds = counting ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
  const left = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
  const pending = reason === 'sending' || reason === 'confirmation_pending';
  const { label: activeLabel, rule } = replyWindowDetails(t, reply);
  const label = paused
    ? closed
      ? t('dm_window_closed', 'Reply window closed')
      : pending
      ? t('dm_window_pending', 'Reply pending')
      : t('dm_window_blocked', 'Replies unavailable')
    : activeLabel;
  const info = [
    blocked,
    (!paused || closed) && rule,
    deadline &&
      (closed || counting) &&
      new Date(deadline).toLocaleString(locale),
  ]
    .filter(Boolean)
    .join('\n');
  const tone =
    reason && !pending
      ? 'bg-red-500/10 text-red-700 dark:text-red-300'
      : pending || inactive || source === 'human_agent'
      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
      : source === 'ad'
      ? 'bg-boxFocused text-textItemFocused'
      : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300';
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-newTextColor/80">
      <button
        type="button"
        {...hint(info)}
        aria-label={[label, seconds > 0 && left, info]
          .filter(Boolean)
          .join(' · ')}
        onClick={(event) => event.currentTarget.focus()}
        className={
          'rounded-full px-2.5 py-1 font-medium tabular-nums focus-visible:ring-2 focus-visible:ring-btnPrimary ' +
          tone
        }
      >
        {label}
        {seconds > 0 && ' · ' + left}
      </button>
    </div>
  );
}

function Reason({ reason }: { reason: string }) {
  return useReason(reason);
}

function useReason(reason?: string | null) {
  const t = useT();
  if (!reason) return '';
  switch (reason) {
    case 'quote_unavailable':
      return t('dm_quote_unavailable', 'Quoted message unavailable');
    case 'template_changed':
      return t(
        'dm_template_changed',
        'This template changed or was deleted. Select a saved template again.'
      );
    case 'product_unverified':
      return t(
        'dm_product_failed',
        'Could not verify these products in the Page catalog.'
      );
    case 'missing_consent':
      return t('direct_messages_consent', 'Messaging permission required.');
    case 'read_only':
      return t(
        'direct_messages_read_only',
        'Read-only. You can view messages, but replies and changes are disabled.'
      );
    case 'expired':
      return t(
        'dm_reply_expired',
        'The reply window has closed. Wait for a new message.'
      );
    case 'human_agent_rejected':
      return t(
        'dm_human_denied',
        'Meta denied Human Agent access. Wait for a new message or contact your administrator.'
      );
    case 'support_required':
      return t(
        'dm_human_window_changed',
        'The reply window changed. Review your reply and send it again.'
      );
    case 'quota_exhausted':
      return t(
        'dm_tiktok_exhausted',
        'No replies left. Wait for a new message.'
      );
    case 'window_rejected':
      return t('dm_reply_rejected', 'The platform closed this reply window.');
    case 'sending':
      return t('dm_reply_sending', 'Sending…');
    case 'confirmation_closed':
      return t(
        'dm_ig_reviewed',
        'Reviewed. Delivery unconfirmed. Retry disabled.'
      );
    case 'confirmation_pending':
      return t('dm_reply_pending', 'Waiting for confirmation.');
    case 'unknown_window':
      return t('dm_reply_unknown', 'Wait for a message from this customer.');
    case 'unconfirmed':
      return t(
        'dm_reply_unconfirmed',
        'Could not confirm delivery. Try again with the same message.'
      );
    case 'throttled':
      return t(
        'dm_throttled',
        'The platform is limiting requests. Try again later.'
      );
    case 'post_unverified':
      return t('dm_post_unverified', 'Could not verify this account’s posts.');
    case 'image_denied':
      return t('dm_image_denied', 'Images unavailable in this conversation');
    case 'image_unknown':
      return t('dm_image_unknown', 'Image access unknown');
    case 'upload_failed':
      return t('dm_upload_failed', 'Upload failed. Try again.');
    case 'retry_unavailable':
      return t(
        'dm_retry_changed',
        'This reply has changed. Check its latest status.'
      );
    case 'file_expired':
      return t('dm_file_retention', 'Removed by retention policy');
    case 'platform_rejected':
      return t(
        'dm_reply_failed',
        'The platform rejected this reply. Check the message and channel access.'
      );
    default:
      return t(
        'direct_messages_unavailable',
        'Messaging is temporarily unavailable.'
      );
  }
}

type StatusProps = Omit<Props, 'platform' | 'onReviewUnknown'> & {
  message: Message;
  children: (status: ReactNode, indicator?: ReactNode) => ReactNode;
};

function FailedReply({
  children,
  message,
  conversationId,
  integrationId,
  reply,
  onResult,
}: StatusProps) {
  const t = useT();
  const fetch = useFetch();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const blocked =
    !message.attempt ||
    !!reply.reason ||
    message.attachments?.some((file) => file.state !== 'stored');
  async function retry() {
    if (inFlight.current || blocked || Date.now() >= reply.end) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch(
        '/direct-messages/conversations/' +
          encodeURIComponent(conversationId) +
          '/messages?' +
          new URLSearchParams({ integrationId }),
        {
          method: 'POST',
          body: manualReplyBody(reply, {
            retryMessageId: message.id,
            expectedAttempt: message.attempt,
          }),
        },
        { returnHandledResponse: true }
      );
      const data = await response.json();
      if (data?.eligibility) {
        const canonical =
          data.message?.id === message.id ? data.message : undefined;
        onResult(data, canonical);
        if (!canonical) setError(data.reason ?? 'unavailable');
      } else setError('unavailable');
    } catch {
      setError('unconfirmed');
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }
  const reason = busy
    ? 'sending'
    : error || message.failureReason || 'platform_rejected';
  const failed = t('dm_send_failed', 'Failed to send');
  return children(
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      <span role="status" className="min-w-0">
        <Reason reason={reason} />
      </span>
      {!blocked && (
        <button
          type="button"
          onClick={retry}
          disabled={busy}
          className="rounded px-2 py-1 font-medium underline hover:bg-btnSimple focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50"
        >
          {t('collaboration_retry', 'Retry')}
        </button>
      )}
    </span>,
    ![
      'sending',
      'confirmation_pending',
      'confirmation_closed',
      'unconfirmed',
    ].includes(reason) && (
      <span
        role="img"
        aria-label={failed}
        tabIndex={0}
        {...hint(failed)}
        className="mt-3 shrink-0 cursor-help rounded-full text-red-600 focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-red-400"
      >
        <AiFillExclamationCircle size={16} aria-hidden />
      </span>
    )
  );
}

function Receipt({
  explanation,
  time,
  read,
}: {
  explanation: string;
  time: string;
  read?: boolean;
}) {
  const t = useT();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const detail = explanation + ' · ' + new Date(time).toLocaleString(locale);
  return (
    <span
      tabIndex={0}
      aria-description={detail}
      {...hint(detail)}
      className={
        'inline-flex cursor-help items-center rounded-sm focus-visible:ring-2 focus-visible:ring-btnPrimary ' +
        (read ? 'font-medium text-textItemFocused' : 'text-newTextColor/70')
      }
    >
      {read ? t('dm_reply_read', 'Read') : t('dm_reply_unread', 'Unread')}
    </span>
  );
}

export function SendStatus(props: StatusProps) {
  const { message, children } = props;
  if (
    message.direction === 'outbound' &&
    !message.readAt &&
    !message.deliveredAt &&
    message.origin === 'manual' &&
    message.sendState === 'failed' &&
    message.failureReason !== 'confirmation_pending'
  )
    return <FailedReply key={message.attempt} {...props} />;
  return children(<DeliveryStatus message={message} />);
}

function DeliveryStatus({ message }: { message: Message }) {
  const t = useT();
  if (message.direction !== 'outbound') return null;
  if (message.readAt)
    return (
      <Receipt
        read
        time={message.readAt}
        explanation={t('dm_read_tip', 'Read by the recipient')}
      />
    );
  if (message.deliveredAt)
    return (
      <Receipt
        time={message.deliveredAt}
        explanation={t(
          'dm_delivered_tip',
          'Delivered to the recipient. No read receipt yet.'
        )}
      />
    );
  if (message.origin !== 'manual') return null;
  if (message.failureReason)
    return (
      <span>
        <Reason reason={message.failureReason} />
      </span>
    );
  if (message.sendState === 'pending' || message.sendState === 'sending')
    return <Reason reason="sending" />;
  if (message.sendState === 'accepted' && message.acceptedAt)
    return (
      <Receipt
        time={message.acceptedAt}
        explanation={t(
          'dm_accepted_tip',
          'Accepted by the platform. Delivery is not confirmed yet.'
        )}
      />
    );
  return null;
}

interface Props {
  messages?: Message[];
  quoteAction?: React.Ref<(message: Message) => void>;
  platform: string;
  reply: ReplyWindow;
  integrationId: string;
  conversationId: string;
  onReviewUnknown: () => void;
  onResult: (policy: ReplyPolicy, message?: Message) => void;
}

export const SendReconnect = createContext<ReactNode>(null);

export function ReplyComposer(props: Props) {
  const [draft, reset] = useState(0);
  useTemplateSendAccess(
    props.reply.reason === 'missing_consent'
      ? false
      : props.reply.policy?.capabilities?.send
  );
  const conversationPath =
    '/direct-messages/conversations/' +
    encodeURIComponent(props.conversationId);
  const query =
    '?' + new URLSearchParams({ integrationId: props.integrationId });
  const images = useImageAccess(
    props.platform === 'tiktok-business'
      ? conversationPath + '/image-capability' + query
      : null,
    props.reply.policy?.capabilities,
    !props.reply.reason && !!props.reply.policy?.capabilities?.send
  );
  // Explicit discard clears all local selections, previews and upload keys
  // even if a live policy change disabled editing in this tab.
  return (
    <ReplyDraft
      {...props}
      key={draft}
      images={images}
      conversationPath={conversationPath}
      query={query}
      discard={() => reset((id) => id + 1)}
    />
  );
}

function ReplyDraft({
  messages,
  platform,
  quoteAction,
  reply,
  onResult,
  onReviewUnknown,
  discard,
  images,
  conversationPath,
  query,
}: Props & {
  discard: () => void;
  images: ReturnType<typeof useImageAccess>;
  conversationPath: string;
  query: string;
}) {
  const t = useT();
  const fetch = useFetch();
  const reconnect = useContext(SendReconnect);
  const [text, edit] = useState('');
  const [selectedQuote, setQuote] = useState<Message>();
  const liveHistory = messages !== undefined;
  const currentQuote =
    selectedQuote && messages?.find((row) => row.id === selectedQuote.id);
  const quote = messages ? currentQuote : selectedQuote;
  // An uncertain send must not silently turn into a new unquoted request.
  const quoteUnavailable = !!selectedQuote && (!quote || quote.withdrawn);
  const [panel, setPanel] = useState<'emoji' | 'templates'>();
  const emoji = panel === 'emoji';
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const inFlight = useRef(false);
  const key = useRef<{
    text: string;
    quoteMessageId?: string;
    clientIdempotencyKey: string;
  }>(undefined);
  const tiktok = platform === 'tiktok-business';
  const tooLong = Array.from(text).length > replyTextLimit(platform);
  const disabled = !!reply.reason || busy;
  function blocked(policy: ReplyPolicy & { reason?: string }) {
    setError(policy.reason ?? policy.eligibility.reason ?? 'unavailable');
    onResult(policy);
  }
  const restriction = useReplyRestriction(reply, busy);
  const notice = useReason(reply.reason || error);
  const files = useReplyAttachments(platform, disabled, images, restriction);
  const typing =
    reply.source !== 'human_agent' && !!reply.policy?.capabilities?.typing;
  const humanAgentNotice = !reply.reason && reply.source === 'human_agent' && (
    <p
      role="status"
      className="mb-2 flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300"
    >
      <span
        aria-hidden
        className="mt-1.5 size-2 shrink-0 rounded-full bg-amber-500"
      />
      <span>
        {t('dm_human_agent', 'Human Agent')} ·{' '}
        {t(
          'dm_human_notice',
          'Manual replies only. Promotional messages are not allowed.'
        )}
      </span>
    </p>
  );
  const [templateRevision, selectTemplate] = useState('');
  const [postIntent, selectPost] = useState<PostIntent>();
  // Keep quote actions with the keyed draft so switching conversations or
  // discarding the draft clears both the text and the reference.
  useImperativeHandle(
    quoteAction,
    () => (message: Message) => {
      if (inFlight.current) return;
      setQuote(
        liveHistory
          ? {
              id: message.id,
              version: message.version,
              occurredAt: message.occurredAt,
              direction: message.direction,
            }
          : message
      );
      setPanel(undefined);
      selectTemplate('');
      setError(undefined);
      input.current?.focus({ preventScroll: true });
    },
    [liveHistory]
  );
  function cancelQuote() {
    if (inFlight.current) return;
    setQuote(undefined);
    if (error === 'quote_unavailable') setError(undefined);
    input.current?.focus({ preventScroll: true });
  }
  const lastTyping = useRef(0);
  useEffect(() => {
    if (!typing || disabled || !text.trim() || tooLong) return;
    const signal = (active: boolean) =>
      fetch(
        conversationPath + '/typing' + query,
        { method: 'POST', body: JSON.stringify({ active }) },
        { returnHandledResponse: true }
      ).catch(() => {});
    // Coalesce editing bursts and stop after a short pause. A successful
    // send ends the indicator, and Page actions also expire remotely.
    const start = setTimeout(() => {
      if (Date.now() >= reply.end || Date.now() - lastTyping.current < 5000)
        return;
      lastTyping.current = Date.now();
      void signal(true);
    }, 350);
    const stop = setTimeout(() => {
      if (lastTyping.current && Date.now() < reply.end) {
        lastTyping.current = 0;
        void signal(false);
      }
    }, 2300);
    return () => {
      clearTimeout(start);
      clearTimeout(stop);
    };
  }, [
    disabled,
    fetch,
    query,
    reply.end,
    text,
    conversationPath,
    tooLong,
    typing,
  ]);
  const canSend =
    !quoteUnavailable &&
    !templateRevision &&
    !disabled &&
    !tooLong &&
    !files.checking &&
    !(quote && files.signature) &&
    (!!text.trim() || files.ready);

  const proceed = useRef(true);
  async function postItem(item: object) {
    try {
      const response = await fetch(
        conversationPath + '/messages' + query,
        {
          method: 'POST',
          body: manualReplyBody(reply, item),
        },
        { returnHandledResponse: true }
      );
      const data = await response.json();
      if (!data?.eligibility) {
        if (
          data?.reason === 'post_unverified' ||
          data?.reason === 'throttled'
        ) {
          setError(data.reason);
          return false;
        }
        if ([401, 403, 404].includes(response.status)) {
          onResult({
            serverTime: new Date().toISOString(),
            eligibility: {
              allowed: false,
              reason: 'unavailable',
              deadline: null,
            },
          });
          return false;
        }
        throw new Error();
      }
      setError(
        response.ok || !data.eligibility.allowed ? undefined : data.reason
      );
      onResult(data, data.message?.id ? data.message : undefined);
      proceed.current =
        data.eligibility.allowed &&
        data.message?.failureReason !== 'throttled' &&
        data.message?.failureReason !== 'human_agent_rejected';
      return !!(response.ok && data.message?.id);
    } catch {
      // A response can be lost after acceptance. Preserve the original key
      // so an explicitly repeated request will retrieve that same outcome.
      setError('unconfirmed');
      return false;
    }
  }

  function beginAction() {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    return true;
  }

  function releaseAction() {
    inFlight.current = false;
    setBusy(false);
  }

  async function sendSelection(
    item:
      | {
          clientIdempotencyKey: string;
          template: TemplateRef;
        }
      | PostIntent
  ) {
    if (
      disabled ||
      reply.end <= Date.now() ||
      ('template' in item && item.template.revision !== templateRevision) ||
      !beginAction()
    )
      return false;
    try {
      return await postItem(item);
    } finally {
      releaseAction();
    }
  }

  async function send() {
    if (!canSend || reply.end <= Date.now() || !beginAction()) return;
    proceed.current = true;
    setPanel(undefined);
    try {
      if (text.trim()) {
        if (
          key.current?.text !== text ||
          key.current?.quoteMessageId !== quote?.id
        )
          key.current = {
            text,
            clientIdempotencyKey: crypto.randomUUID(),
            ...(quote && { quoteMessageId: quote.id }),
          };
        if (!(await postItem(key.current))) return;
        key.current = undefined;
        edit('');
        if (quote) {
          setQuote(undefined);
          return;
        }
      }
      await files.sendFiles(
        conversationPath + '/uploads' + query,
        () => proceed.current && reply.end > Date.now(),
        postItem,
        blocked
      );
    } finally {
      releaseAction();
    }
  }

  const review = reply.policy?.instagramReview ?? reply.policy?.tiktokReview;
  return (
    <footer
      className="shrink-0 border-t border-newTableBorder p-3"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          (panel || selectedQuote) &&
          !event.defaultPrevented
        ) {
          event.preventDefault();
          if (panel) setPanel(undefined);
          else cancelQuote();
        }
      }}
    >
      {!reply.reason && error && (
        <p role="alert" className="mb-2 text-sm">
          <Reason reason={error} />
        </p>
      )}
      {reply.reason && (
        <p role="status" className="mb-2 text-sm text-newTextColor/80">
          {restriction}
        </p>
      )}
      {reply.policy &&
        review &&
        (reply.reason === 'sending' ||
          reply.reason === 'confirmation_pending' ||
          (reply.reason !== 'read_only' &&
            reply.policy.capabilities?.send &&
            !!reply.policy.tiktokReview?.echoes.length)) && (
          <ReviewAttempt
            key={[
              review.messageId,
              review.attempt,
              review.canCloseUnconfirmed,
              review.echoes[0]?.id,
            ].join(':')}
            review={review}
            discardDraft={
              text ||
              selectedQuote ||
              files.signature ||
              templateRevision ||
              postIntent
                ? discard
                : undefined
            }
            busy={busy}
            beginAction={beginAction}
            releaseAction={releaseAction}
            onReviewUnknown={onReviewUnknown}
            policy={reply.policy}
            conversationPath={conversationPath}
            query={query}
            onResult={onResult}
          />
        )}
      {reply.reason === 'missing_consent' && reconnect}
      {tooLong && (
        <p role="alert">
          {tiktok
            ? t(
                'dm_tiktok_limit',
                'Use up to 6,000 characters, including spaces and emoji.'
              )
            : t('dm_reply_limit', 'Use up to 2,000 characters.')}
        </p>
      )}
      {selectedQuote && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-s-2 border-btnPrimary bg-newBgColor px-3 py-2 text-sm">
          <div className="min-w-0 flex-1" role="status">
            <p className="text-xs font-semibold text-btnPrimary">
              {t('dm_quoted_message', 'Quoted message')}
            </p>
            <p className="truncate">
              {quoteUnavailable
                ? t('dm_quote_unavailable', 'Quoted message unavailable')
                : quote.text ||
                  quote.display?.cards?.[0]?.title ||
                  messagePlaceholder(t('dm_quoted_media', 'Quoted media'))}
            </p>
            {files.signature && (
              <p>
                {t(
                  'dm_quote_text_only',
                  'Remove attachments or cancel the quote to send.'
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            className="size-8 shrink-0 rounded-full text-xl hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
            aria-label={t('dm_cancel_quote', 'Cancel quote')}
            {...hint(t('dm_cancel_quote', 'Cancel quote'))}
            disabled={busy}
            onClick={cancelQuote}
          >
            ×
          </button>
        </div>
      )}
      {files.previews}
      <ReplyInput
        input={input}
        notice={humanAgentNotice}
        text={text}
        edit={(value) => {
          setError(undefined);
          edit(value);
        }}
        emoji={emoji}
        toggleEmoji={(open) => setPanel(open ? 'emoji' : undefined)}
        stickers={!selectedQuote && files.stickers}
        disabled={disabled}
        placeholder={disabled ? restriction : undefined}
        canSend={!!canSend}
        busy={busy}
        send={send}
      >
        {!selectedQuote && files.control}
        {!selectedQuote &&
          (images ? (
            <OwnPostPicker
              path={conversationPath + '/own-posts' + query}
              disabled={disabled}
              intent={postIntent}
              select={selectPost}
              notice={notice}
              send={sendSelection}
            />
          ) : (
            <TemplatePicker
              visible={panel === 'templates'}
              toggle={(value) => setPanel(value ? 'templates' : undefined)}
              disabled={disabled}
              onPreview={selectTemplate}
              postItem={sendSelection}
            />
          ))}
      </ReplyInput>
    </footer>
  );
}

export function ReplyInput({
  input: inputRef,
  notice,
  sendLabel,
  text,
  edit,
  emoji,
  toggleEmoji,
  stickers,
  disabled,
  placeholder,
  label,
  canSend,
  busy,
  send,
  children,
}: {
  input?: React.RefObject<HTMLTextAreaElement | null>;
  notice?: ReactNode;
  sendLabel?: string;
  text: string;
  edit: (value: string) => void;
  emoji: boolean;
  toggleEmoji: (open: boolean) => void;
  stickers?: ReactNode;
  disabled: boolean;
  placeholder?: string;
  label?: string;
  canSend: boolean;
  busy: boolean;
  send: () => Promise<void>;
  children?: ReactNode;
}) {
  const t = useT();
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(inputRef, () => input.current!, []);
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = field.scrollHeight + 'px';
  }, [text]);

  function insert(value: string) {
    const field = input.current!;
    const { selectionStart: start, selectionEnd: end } = field;
    edit(text.slice(0, start) + value + text.slice(end));
    toggleEmoji(false);
    field.focus();
    queueMicrotask(() =>
      field.setSelectionRange(start + value.length, start + value.length)
    );
  }

  return (
    <div className="relative">
      {emoji && !disabled && (
        <div className="mb-2 flex flex-wrap gap-1 rounded-xl bg-btnSimple p-2">
          {[
            '👍',
            '❤️',
            '🙂',
            '😊',
            '🙌',
            '🙏',
            '🎉',
            '✨',
            '😂',
            '👋',
            '🤝',
            '💜',
          ].map((value) => (
            <button
              type="button"
              key={value}
              onClick={() => insert(value)}
              className="size-9 rounded-lg text-xl hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
            >
              {value}
            </button>
          ))}
          {stickers}
        </div>
      )}
      {notice}
      <div className="flex items-center gap-1 mobile:gap-0">
        {children}
        <textarea
          ref={input}
          rows={1}
          value={text}
          disabled={disabled}
          aria-label={label ?? t('reply', 'Reply')}
          placeholder={placeholder ?? t('reply', 'Reply')}
          onChange={(event) => {
            edit(event.target.value);
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
          className="max-h-36 min-h-10 min-w-0 flex-1 resize-none rounded-2xl bg-btnSimple px-4 py-2 text-sm leading-6 text-btnText focus:ring-2 focus:ring-btnPrimary"
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={t('dm_reply_emoji', 'Emoji')}
          {...hint(t('dm_reply_emoji', 'Emoji'))}
          aria-expanded={emoji}
          onClick={() => toggleEmoji(!emoji)}
          className={toolStyle}
        >
          <EmojiIcon size={19} />
        </button>
        <Button
          disabled={!canSend}
          loading={busy}
          onClick={() => void send()}
          className="rounded-full !bg-btnPrimary !px-5 mobile:!px-3"
        >
          {sendLabel ?? t('dm_reply_send', 'Send')}
        </Button>
      </div>
    </div>
  );
}
