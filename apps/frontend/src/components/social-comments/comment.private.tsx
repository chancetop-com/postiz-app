'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import useSWRMutation from 'swr/mutation';
import useSWR, { SWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { ListState } from '../collaboration/paginated.list';
import { useDrawer } from '../direct-messages/use.drawer';
import { useConversations, useHistory } from '../direct-messages/use.inbox';
import {
  ConversationFrame,
  ConversationHeader,
  ConversationDetail,
} from '../direct-messages/conversation.drawer';
import { ReplyInput, SendReconnect } from '../direct-messages/reply.composer';
import { TemplateWorkspace } from '../direct-messages/template.library';
import { MessageTime } from '../direct-messages/correspondent';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { replyTextLimit } from '@gitroom/helpers/utils/direct-message.files';
import {
  privateReplyDeadline,
  type SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import { Drafts } from './comment.composer';

type Props = {
  item: SocialComment;
  target: string;
  postId: string;
  name: string;
};
type Result = {
  status:
    | 'sent'
    | 'ready'
    | 'failed'
    | 'uncertain'
    | 'expired'
    | 'blocked'
    | 'restricted'
    | 'missing_consent';
  submitted?: boolean;
  conversation?: { integrationId: string; id: string };
};

const control =
  'rounded-md px-3 py-2 bg-btnSimple text-btnText text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';

type PrivateDraft = { key: string; text: string };
function useSendPrivateReply(
  url: string,
  postId: string,
  target: string,
  request: (draft: PrivateDraft) => Promise<Result>
) {
  // Drafts belong to the member's editor. Only the result may update status.
  return useSWRMutation(
    [url, postId, target, 'send'],
    async (_: string[], { arg }: { arg: PrivateDraft }) => request(arg),
    { populateCache: false, revalidate: false }
  );
}

function usePrivateReply(
  channelId: string,
  postId: string,
  target: string,
  verify?: string
) {
  const fetch = useFetch();
  const url = '/social-comments/' + channelId + '/private-reply';
  async function request(draft?: PrivateDraft): Promise<Result> {
    const response = await fetch(
      url,
      {
        method: 'POST',
        cache: 'no-store',
        body: JSON.stringify({ target, postId, ...(draft ?? { verify }) }),
      },
      { returnHandledResponse: true }
    );
    if (!response.ok) throw response;
    return response.json();
  }
  const state = useSWR([url, postId, target], () => request(), {
    shouldRetryOnError: false,
  });
  const { trigger } = useSendPrivateReply(url, postId, target, request);
  return { state, request: trigger };
}

type OpenReply = Props & { opener: HTMLButtonElement };
const OpenPrivateReply = createContext<((reply: OpenReply) => void) | null>(
  null
);

// Own the drawer at the detail level. A channel refresh can replace a
// paginated reply (including its trigger) as soon as the first DM is sent.
export function PrivateReplies({
  channel,
  children,
}: {
  channel: Integrations | null;
  children: ReactNode;
}) {
  const t = useT();
  const [opened, show] = useState<OpenReply>();
  const dismiss = useCallback(() => show(undefined), []);
  useEffect(() => {
    window.addEventListener('postiz:sign-out', dismiss);
    return () => window.removeEventListener('postiz:sign-out', dismiss);
  }, [dismiss]);
  return (
    <OpenPrivateReply.Provider value={channel ? show : null}>
      {children}
      {opened && channel && (
        <SWRConfig
          key={JSON.stringify([channel.id, opened.postId, opened.target])}
          value={{ provider: () => new Map() }}
        >
          <PrivateDialog
            {...opened}
            label={t('social_comments_run_private', 'Private message')}
            channel={channel}
            dismiss={dismiss}
          />
        </SWRConfig>
      )}
    </OpenPrivateReply.Provider>
  );
}

export function PrivateMessage(props: Props) {
  const t = useT();
  const show = useContext(OpenPrivateReply);
  if (!show) return null;
  return (
    <button
      type="button"
      className="inline-flex items-center rounded py-1.5 text-[13px] font-medium text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
      aria-haspopup="dialog"
      onClick={(e) => show({ ...props, opener: e.currentTarget })}
    >
      {t('social_comments_run_private', 'Private message')}
    </button>
  );
}

function PrivateDialog({
  item,
  name,
  channel,
  postId,
  target,
  label,
  dismiss,
  opener,
}: Props & {
  channel: Integrations;
  label: string;
  dismiss: () => void;
  opener: HTMLElement;
}) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const { directMessages } = useVariables();
  const drawer = useDrawer(dismiss, opener);
  const [emoji, setEmoji] = useState(false);
  const [sent, setSent] = useState<string>();
  const store = useContext(Drafts)!;
  const address = JSON.stringify([
    'private',
    channel.id,
    channel.internalId,
    postId,
    item.id,
    item.author?.id,
  ]);
  const draft = store.drafts.get(address);
  const { state, request } = usePrivateReply(
    channel.id,
    postId,
    target,
    draft?.key
  );
  // Another member or a rule may have won the opportunity. A sent result
  // can clear only the draft whose request the server recognized.
  useEffect(() => {
    if (state.data?.submitted && draft?.uncertain && !draft.pending)
      store.save(address);
  }, [state.data?.submitted, draft, store, address]);
  const text = draft?.text ?? '';
  const limit = channel.identifier.startsWith('instagram')
    ? 1000
    : replyTextLimit(channel.identifier);
  const status = state.data?.status;
  const deadline = privateReplyDeadline(channel.identifier, item.publishedAt);
  const conversation = state.data?.conversation;
  const waiting =
    !!directMessages && status === 'sent' && !conversation && !state.error;
  const { mutate } = state;
  useEffect(() => {
    if (!waiting || !sent) return;
    // An outbound echo may arrive after the send receipt. Recheck only the
    // read form of private-reply. It cannot reserve or send a second message.
    const timers = [2000, 6000, 15000].map((delay) =>
      window.setTimeout(() => {
        void mutate().catch(() => {});
      }, delay)
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [waiting, sent, mutate]);
  const canWrite = !state.error && (status === 'ready' || status === 'failed');
  const length = [...text].length;
  const canSend =
    canWrite &&
    !state.isValidating &&
    !draft?.pending &&
    !!text.trim() &&
    length <= limit;
  async function submit() {
    if (!draft || !canSend) return;
    store.save(address, { ...draft, pending: true });
    const result = await request({ key: draft.key, text }).catch(
      () => ({ status: 'uncertain' } as Result)
    );
    store.save(
      address,
      result.submitted
        ? undefined
        : {
            ...draft,
            key:
              result.status === 'failed' || result.status === 'missing_consent'
                ? crypto.randomUUID()
                : draft.key,
            uncertain: result.status === 'uncertain',
          }
    );
    if (result.submitted) setSent(text);
    await state.mutate(result, false);
  }
  const guidance = {
    failed: t(
      'social_comments_run_rejected',
      'The platform rejected the request'
    ),
    expired: t(
      'social_comments_run_expired',
      'The private reply window expired or is unknown'
    ),
    uncertain: t(
      'social_comments_uncertain',
      'Delivery is unconfirmed. Check before sending again.'
    ),
    restricted: t(
      'social_comments_private_restricted',
      'This comment or recipient cannot receive a private reply.'
    ),
    blocked: t(
      'social_comments_private_blocked',
      'Unblock this visitor before sending a private message.'
    ),
    sent: t('run_sent', 'Sent'),
    missing_consent: t(
      'social_comments_private_consent',
      'Allow messaging on this channel to send a private reply.'
    ),
    ready: '',
  };
  const header = (
    <ConversationHeader
      row={{
        name:
          item.author?.username &&
          item.author.username.replace(/^@/, '') === name.replace(/^@/, '')
            ? undefined
            : name,
        platform: channel.identifier,
        // The public author ID is not necessarily the messaging identity.
        correspondentId: '',
        username: item.author?.username,
        picture: item.author?.avatar,
      }}
      channelName={channel.name}
      send={canWrite || undefined}
      close={drawer.close}
    />
  );
  const sentMessage = sent && (
    <bdi className="ms-auto mt-4 block w-fit max-w-[80%] whitespace-pre-wrap rounded-2xl bg-btnPrimary px-4 py-2 text-white [overflow-wrap:anywhere]">
      {sent}
    </bdi>
  );
  return (
    <ConversationFrame drawer={drawer} label={label}>
      {directMessages &&
      conversation &&
      conversation.integrationId === channel.id &&
      !state.error ? (
        <LinkedConversation
          key={conversation.id}
          id={conversation.id}
          channel={channel}
          drawer={drawer}
          dismiss={dismiss}
          header={header}
          sentMessage={sentMessage}
          authorName={name}
        />
      ) : (
        <>
          {header}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4 text-sm mobile:px-3">
            <blockquote className="mt-auto shrink-0 rounded-lg border-s-2 border-btnPrimary bg-btnSimple px-4 py-3 text-btnText [overflow-wrap:anywhere]">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-textItemBlur">
                <span>{t('comments', 'Comments')}</span>
                <bdi className="font-semibold">{name}</bdi>
                {item.publishedAt && <MessageTime value={item.publishedAt} />}
              </div>
              <bdi className="block whitespace-pre-wrap">
                {item.text || t('collaboration_image', 'Image')}
              </bdi>
            </blockquote>
            {sentMessage}
          </div>
          <footer className="shrink-0 space-y-2 border-t border-newTableBorder p-3 text-sm">
            {status !== 'sent' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs opacity-80">
                  {channel.identifier === 'tiktok-business'
                    ? t(
                        'social_comments_tiktok_private_window',
                        'Send one private reply within 48 hours of the original comment.'
                      )
                    : t(
                        'social_comments_private_window',
                        'Send one private reply within 7 days of the original comment.'
                      )}
                  {Number.isFinite(deadline) && (
                    <time
                      className="block"
                      dateTime={new Date(deadline).toISOString()}
                    >
                      {t(
                        'social_comments_private_deadline',
                        'Send by {{date}}',
                        {
                          date: new Date(deadline).toLocaleString(language, {
                            dateStyle: 'medium',
                            timeStyle: 'medium',
                          }),
                        }
                      )}
                    </time>
                  )}
                </p>
                {canWrite && (
                  <bdi className="text-xs">
                    {length.toLocaleString(language)} /{' '}
                    {limit.toLocaleString(language)}
                  </bdi>
                )}
              </div>
            )}
            <div role="status" className="empty:hidden">
              {state.error
                ? t('social_comments_failed', 'Could not load comments.')
                : status
                ? guidance[status]
                : t('loading', 'Loading')}
              {!state.error && status === 'missing_consent' && (
                <>
                  {' '}
                  <ReconnectChannel
                    channel={channel}
                    purpose="social-comments"
                    inline
                  />
                </>
              )}
            </div>
            {(canWrite || (draft && status && !state.data?.submitted)) && (
              <ReplyInput
                sendLabel={t(
                  'social_comments_private_send',
                  'Send private message'
                )}
                label={label}
                placeholder={label}
                text={text}
                disabled={!canWrite || !!draft?.pending}
                edit={(value) =>
                  store.save(address, { key: crypto.randomUUID(), text: value })
                }
                emoji={emoji}
                toggleEmoji={setEmoji}
                canSend={canSend}
                busy={!!draft?.pending}
                send={submit}
              />
            )}
            {(waiting || status === 'uncertain' || state.error) && (
              <button
                type="button"
                className={control}
                onClick={() => void state.mutate()}
                disabled={state.isValidating}
              >
                {t('social_comments_check_delivery', 'Check delivery')}
              </button>
            )}
          </footer>
        </>
      )}
    </ConversationFrame>
  );
}

function LinkedConversation({
  channel,
  id,
  drawer,
  dismiss,
  header,
  sentMessage,
  authorName,
}: {
  channel: Integrations;
  id: string;
  drawer: ReturnType<typeof useDrawer>;
  dismiss: () => void;
  header: ReactNode;
  sentMessage: ReactNode;
  authorName: string;
}) {
  const [reviewUnknown, setReviewUnknown] = useState(false);
  const { directMessagesAutomations } = useVariables();
  const inbox = useConversations(channel.id, '', dismiss);
  const history = useHistory(channel.id, id, inbox.version ?? '', dismiss);
  const row = history.conversation;
  if (!row)
    return (
      <>
        {header}
        {sentMessage && !history.error && (
          <div className="px-5 text-sm">{sentMessage}</div>
        )}
        <ListState
          error={history.error}
          retry={history.error ? () => void history.mutate() : undefined}
        />
      </>
    );
  return (
    <SendReconnect.Provider
      value={
        directMessagesAutomations && (
          <ReconnectChannel channel={channel} inline />
        )
      }
    >
      <TemplateWorkspace
        channel={channel}
        embedded
        writable={
          !!directMessagesAutomations && !!history.policy?.capabilities?.send
        }
      >
        <ConversationDetail
          drawer={drawer}
          channelName={channel.name}
          row={row.name || row.username ? row : { ...row, name: authorName }}
          catalog={inbox.labels ?? []}
          refresh={inbox.refresh}
          integrationId={channel.id}
          invalidate={dismiss}
          history={history}
          reviewUnknown={reviewUnknown}
          setReviewUnknown={setReviewUnknown}
        />
      </TemplateWorkspace>
    </SendReconnect.Provider>
  );
}
