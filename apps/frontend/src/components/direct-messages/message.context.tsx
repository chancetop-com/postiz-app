'use client';

import {
  FiCalendar,
  FiCheck,
  FiClock,
  FiInfo,
  FiLock,
  FiThumbsDown,
  FiThumbsUp,
  FiMessageCircle,
  FiShoppingBag,
  FiLink,
  FiCornerUpLeft,
  FiCommand,
  FiSlash,
} from '@meronex/icons/fi';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import type { MessageCard } from '@gitroom/nestjs-libraries/integrations/social/direct-message-content';
import type { Message } from './use.inbox';
import SafeImage from '@gitroom/react/helpers/safe.image';

const frame =
  'w-72 max-w-full overflow-hidden rounded-2xl border border-newTableBorder bg-newBgColorInner text-sm text-newTextColor [overflow-wrap:anywhere]';
const header =
  'flex items-center justify-between gap-2 border-b border-newTableBorder px-3 py-2.5 text-xs font-semibold';

function bookingStatus(status: string | undefined, t: ReturnType<typeof useT>) {
  const neutral = 'bg-btnSimple text-btnText';
  switch (status) {
    case 'confirmed':
    case 'confirm':
    case 'accepted':
      return {
        label: t('dm_booking_confirmed', 'Confirmed'),
        tone: 'bg-emerald-100 text-emerald-900',
        confirmed: true,
      };
    case 'requested':
    case 'request':
    case 'pending':
      return {
        label: t('dm_booking_requested', 'Requested'),
        tone: 'bg-amber-100 text-amber-900',
      };
    case 'declined':
    case 'decline':
    case 'rejected':
      return {
        label: t('dm_booking_declined', 'Declined'),
        tone: 'bg-red-100 text-red-900',
      };
    case 'cancelled':
    case 'canceled':
    case 'cancel':
      return { label: t('dm_booking_canceled', 'Canceled'), tone: neutral };
    default:
      return { label: status, tone: neutral };
  }
}

export function AppointmentCard({ card }: { card: MessageCard }) {
  const t = useT();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const { start, end, status, timezone } = card.appointment ?? {};
  let timeZone = timezone || 'UTC';
  try {
    new Intl.DateTimeFormat(locale, { timeZone });
  } catch {
    timeZone = 'UTC';
  }
  const format = (at: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(at);
  const clock = (at: number) =>
    format(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const { label, tone, confirmed } = bookingStatus(status, t);
  return (
    <section className={frame}>
      <div className={header}>
        <span className="flex items-center gap-2">
          <FiCalendar size={16} />
          {t('dm_appointment', 'Appointment')}
        </span>
        {label && (
          <span
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] ' +
              tone
            }
          >
            {confirmed && <FiCheck />}
            {label}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3 p-3">
        {start && (
          <div
            aria-hidden="true"
            className="flex min-w-12 shrink-0 flex-col overflow-hidden rounded-lg border border-newTableBorder text-center"
          >
            <span className="bg-btnPrimary px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
              {format(start, { month: 'short' })}
            </span>
            <span className="text-xl font-semibold tabular-nums">
              {
                new Intl.DateTimeFormat(locale, { timeZone, day: '2-digit' })
                  .formatToParts(start)
                  .find((part) => part.type === 'day')?.value
              }
            </span>
          </div>
        )}
        <div className="min-w-0 space-y-1">
          {card.title && <b className="block">{card.title}</b>}
          {start ? (
            <>
              <time
                dateTime={new Date(start).toISOString()}
                className="font-semibold tabular-nums"
              >
                {format(start, { weekday: 'short' })} · {clock(start)}
                {end &&
                  end > start &&
                  ' – ' +
                    (format(end, { dateStyle: 'short' }) !==
                    format(start, { dateStyle: 'short' })
                      ? format(end, { dateStyle: 'short' }) + ' '
                      : '') +
                    clock(end)}
              </time>
              <div className="flex flex-wrap items-center gap-1 text-xs text-newTextColor/70">
                <FiClock aria-hidden="true" />
                {format(start, { dateStyle: 'medium' })} · {timeZone}
              </div>
            </>
          ) : (
            <span className="text-xs text-newTextColor/70">
              {t('dm_booking_no_time', 'Time not provided')}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

export function QuestionCard({
  card,
  automatic,
}: {
  card: MessageCard;
  automatic?: boolean;
}) {
  const t = useT();
  const links = card.qaStyle === 'text';
  return (
    <section className={frame}>
      <div className={header}>
        <span className="flex items-center gap-2">
          <FiMessageCircle size={16} />
          {links ? t('dm_qa_text', 'Text Q&A') : t('dm_qa', 'Q&A')}
        </span>
        {automatic && (
          <span className="rounded-full bg-btnSimple px-2 py-1 text-[11px]">
            {t('dm_automatic', 'Automated')}
          </span>
        )}
      </div>
      <div className="space-y-2 p-3">
        {card.title && <div className="font-semibold">{card.title}</div>}
        {card.subtitle && <div>{card.subtitle}</div>}
        {!card.buttons?.length && (
          <div className="text-xs text-newTextColor/70">
            {t('dm_qa_missing', 'Open TikTok to see the missing choices.')}
          </div>
        )}
        {card.buttons?.map((button, i) => (
          <div
            key={i}
            className={
              'flex items-center gap-2 rounded-lg px-3 py-2 font-medium ' +
              (i === card.selected
                ? (links ? '' : 'justify-center ') + 'bg-btnPrimary text-white'
                : links
                ? 'underline underline-offset-2'
                : 'justify-center bg-btnSimple text-btnText')
            }
          >
            {i === card.selected && (
              <FiCheck aria-label={t('dm_qa_selected', 'Selected answer')} />
            )}
            {typeof button === 'string' ? button : button.title}
          </div>
        ))}
      </div>
    </section>
  );
}

export function MissingAttachment({
  reason,
}: {
  reason: 'restricted' | 'unknown' | 'unavailable';
}) {
  const t = useT();
  const Icon = reason === 'restricted' ? FiLock : FiInfo;
  return (
    <div className={frame + ' flex items-center gap-3 p-3'}>
      <Icon className="shrink-0" size={17} />
      <div>
        <div className="font-semibold">
          {reason === 'restricted'
            ? t('dm_restricted', 'Content restricted by platform')
            : reason === 'unavailable'
            ? t('dm_file_unavailable', 'Attachment unavailable')
            : t('dm_unknown_attachment', 'Unknown attachment format')}
        </div>
        <p className="text-xs text-newTextColor/70">
          {t('dm_view_original', 'View it in the original app.')}
        </p>
      </div>
    </div>
  );
}

export function sourceLabel(source: string, t: ReturnType<typeof useT>) {
  switch (source) {
    case 'ad':
      return t('dm_ad_referral', 'Ad referral');
    case 'shortLink':
      return t('dm_short_link', 'Short link');
    case 'shop':
      return t('dm_shop_source', 'Shop');
    case 'qr':
      return t('dm_qr_source', 'QR code');
    case 'welcome':
      return t('dm_welcome_source', 'Welcome screen');
    default:
      return source;
  }
}

export function MessageContext({ message }: { message: Message }) {
  const t = useT();
  const { display } = message;
  if (!display) return null;
  const Icon = display.source === 'shop' ? FiShoppingBag : FiLink;
  return (
    <>
      {display.source &&
        (!message.adReferral || display.sourceTitle || display.sourceImage) && (
          <div className="flex max-w-full items-center gap-2 rounded-xl border border-newTableBorder bg-newBgColorInner px-3 py-2 text-xs [overflow-wrap:anywhere]">
            {display.sourceImage ? (
              <SafeImage
                src={display.sourceImage}
                alt=""
                referrerPolicy="no-referrer"
                loading="lazy"
                className="size-10 rounded-lg object-cover"
              />
            ) : (
              <Icon />
            )}
            <div>
              {sourceLabel(display.source, t)}
              {display.sourceTitle && (
                <b className="block text-sm">{display.sourceTitle}</b>
              )}
            </div>
          </div>
        )}
      {display.qaResponse && (
        <small className="flex items-center gap-1 text-newTextColor/70">
          <FiCornerUpLeft />
          {t('dm_qa_response', 'Q&A response')}
        </small>
      )}
      {display.commands?.map((name, i) => (
        <small
          className="flex max-w-full items-center gap-1 text-newTextColor/70 [overflow-wrap:anywhere]"
          key={i}
        >
          <FiCommand />
          {t('dm_command', 'Command')} · {name}
        </small>
      ))}
      {display.teamHint && (
        <aside className="max-w-full rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-950 [overflow-wrap:anywhere]">
          <b className="flex items-center gap-1">
            <FiLock />
            {t('dm_team_notice', 'Team only')}
          </b>
          {display.teamHint}
        </aside>
      )}
    </>
  );
}

export function ChangeLabel({ message }: { message: Message }) {
  const t = useT();
  if (message.withdrawn)
    return (
      <span className="flex items-center gap-2 rounded-xl border border-dashed border-newTableBorder px-3 py-2 text-sm text-newTextColor/70">
        <FiSlash />
        {t('dm_withdrawn', 'Message unsent')}
      </span>
    );
  const feedback = message.direction === 'outbound' && message.feedback;
  const positive = feedback === 'positive';
  const Icon = positive ? FiThumbsUp : FiThumbsDown;
  return (
    <>
      {message.edited && (
        <span className="text-xs text-newTextColor/70">
          {t('dm_edited', 'Edited')}
        </span>
      )}
      {(positive || feedback === 'negative') && (
        <span
          className={
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ' +
            (positive
              ? 'bg-emerald-50 text-emerald-900'
              : 'bg-amber-50 text-amber-950')
          }
        >
          <Icon aria-hidden="true" />
          {positive
            ? t('dm_feedback_yes', 'Customer feedback · Helpful')
            : t('dm_feedback_no', 'Customer feedback · Not helpful')}
        </span>
      )}
    </>
  );
}
