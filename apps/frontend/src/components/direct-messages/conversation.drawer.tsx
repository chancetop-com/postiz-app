'use client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { DrawerHint } from './drawer.hint';
import { useDrawer } from './use.drawer';

import {
  SendStatus,
  ReplyComposer,
  ReplyDeadline,
  useReplyWindow,
} from './reply.composer';
import {
  MessageAttachments,
  AttachmentViewer,
  useMessageFiles,
} from './message.attachments';
import { MessageReactions } from './message.reactions';
import { ChangeLabel } from './message.context';
import { MessageText, RichContent } from './rich.content';
import { canQuoteMessage } from '@gitroom/helpers/utils/direct-message.files';
import { useReadProgress } from './use.read.progress';
import { useHistoryScroll } from './use.history.scroll';
import { type ReactNode, useRef, useState } from 'react';
import { ConversationLabels } from './conversation.labels';
import { messagePlaceholder } from './message.placeholder';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { CloseIcon } from '@gitroom/frontend/components/ui/icons';
import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';
import { Conversation, Label, Message, useHistory } from './use.inbox';
import {
  Avatar,
  Correspondent,
  identity,
  MessageTime,
  type Profile,
} from './correspondent';

type DrawerProps = {
  channelName?: string;
  row?: Conversation;
  id: string;
  catalog: Label[];
  refresh: () => void;
  version: string;
  invalidate: (denied?: boolean) => void;
  integrationId: string;
  opener?: HTMLButtonElement;
  close: () => void;
};

// A linked conversation can be outside the first page. The same authorized
// history read provides the summary without requiring a matching list row.
export function ConversationDrawer(props: DrawerProps) {
  const history = useHistory(
    props.integrationId,
    props.id,
    props.version,
    props.invalidate
  );
  const row = props.row ?? history.conversation;
  if (!row) return <ListState />;
  return <OpenConversation {...props} row={row} history={history} />;
}

type Drawer = ReturnType<typeof useDrawer>;
export function ConversationFrame({
  drawer: { dialog, events },
  label,
  children,
}: {
  drawer: Drawer;
  label: string;
  children: ReactNode;
}) {
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      aria-modal="true"
      className="fixed inset-0 m-0 ml-auto h-full max-h-full w-[880px] max-w-full bg-newBgColorInner p-0 text-newTextColor shadow-xl backdrop:bg-popup backdrop:backdrop-blur-[8px]"
      {...events}
    >
      <div className="flex h-full min-w-0 flex-col">{children}</div>
      <DrawerHint />
    </dialog>
  );
}

export function ConversationHeader({
  row,
  close,
  channelName,
  send,
  children,
}: {
  row: Profile & Pick<Conversation, 'adReferral' | 'mutualFollow'>;
  close: () => void;
  channelName?: string;
  send?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <header className="flex min-h-[60px] shrink-0 items-center gap-2 border-b border-newTableBorder px-4">
      <Avatar row={row} />
      <div className="min-w-0 flex-1 py-3">
        <h2 className="truncate text-xl font-semibold">
          <Correspondent row={row} channelName={channelName} send={send} />
        </h2>
        {children}
      </div>
      <button
        type="button"
        aria-label={t('close', 'Close')}
        onClick={close}
        className="flex size-8 items-center justify-end text-[#A3A3A3] focus-visible:ring-2 focus-visible:ring-btnPrimary"
      >
        <CloseIcon />
      </button>
    </header>
  );
}

type Loaded = DrawerProps & {
  row: Conversation;
  history: ReturnType<typeof useHistory>;
};
function OpenConversation(props: Loaded) {
  const [reviewUnknown, setReviewUnknown] = useState(false);
  const drawer = useDrawer(
    reviewUnknown ? () => props.invalidate() : props.close,
    props.opener
  );
  return (
    <ConversationFrame drawer={drawer} label={identity(props.row)}>
      <ConversationDetail
        {...props}
        drawer={drawer}
        reviewUnknown={reviewUnknown}
        setReviewUnknown={setReviewUnknown}
      />
    </ConversationFrame>
  );
}

export function ConversationDetail({
  channelName,
  row,
  catalog,
  refresh,
  integrationId,
  invalidate,
  history,
  drawer: { dialog, close },
  reviewUnknown,
  setReviewUnknown,
}: Omit<Loaded, 'close' | 'opener' | 'id' | 'version'> & {
  drawer: Drawer;
  reviewUnknown: boolean;
  setReviewUnknown: (value: boolean) => void;
}) {
  const t = useT();
  const user = useUser();
  const quoteAction = useRef<((message: Message) => void) | null>(null);
  const detail = history.conversation;
  const reply = useReplyWindow(history.policy);
  const current =
    detail && BigInt(detail.version) > BigInt(row.version) ? detail : row;
  useReadProgress(dialog, integrationId, row.id, history.messages, invalidate);
  return (
    <>
      <ConversationHeader
        row={current}
        channelName={channelName}
        close={close}
        send={reply.policy?.capabilities?.send}
      >
        <ReplyDeadline key={reply.end} reply={reply} />
        <ConversationLabels
          assigned={current.labels ?? []}
          catalog={catalog}
          conversationId={current.id}
          integrationId={integrationId}
          refresh={refresh}
        />
      </ConversationHeader>
      <History
        key={JSON.stringify([user?.orgId, user?.id, integrationId, row.id])}
        correspondent={current}
        result={history}
        invalidate={invalidate}
        reply={reply}
        refresh={refresh}
        integrationId={integrationId}
        id={row.id}
        platform={row.platform}
        onQuote={
          !reply.reason && reply.policy?.capabilities?.send
            ? (message) => quoteAction.current?.(message)
            : undefined
        }
        canReact={
          current.platform !== 'tiktok-business' &&
          reply.source !== 'human_agent' &&
          !reply.reason &&
          !!reply.policy?.capabilities?.reactions
        }
      />
      {reviewUnknown && (
        <p role="alert" className="px-3 py-2 text-sm">
          {t(
            'dm_review_unknown',
            'We could not confirm the review. Close the conversation to refresh your inbox.'
          )}
        </p>
      )}
      {history.policy?.eligibility && (
        <ReplyComposer
          key={'reply:' + integrationId + ':' + row.id}
          platform={row.platform}
          quoteAction={quoteAction}
          messages={history.messages}
          reply={reply}
          integrationId={integrationId}
          conversationId={row.id}
          onReviewUnknown={() => {
            setReviewUnknown(true);
            refresh();
          }}
          onResult={(policy, message) => {
            history.applyReply(policy, message);
            if (message) refresh();
          }}
        />
      )}
    </>
  );
}

function InteractionLabel({ message }: { message: Message }) {
  const t = useT();
  let label: string | undefined;
  if (message.withdrawn) return null;
  if (message.tag === 'HUMAN_AGENT') {
    label = t('dm_human_agent', 'Human Agent');
  } else if (message.origin === 'commentAutomation') {
    label = t('direct_message_comment_rule', 'Comment automation');
    if (message.ruleName) label += ' · ' + message.ruleName;
  } else if (message.type === 'postback') {
    label = t('direct_message_button_selected', 'Button selected');
  } else if (message.direction === 'inbound' && message.postbackPayload) {
    label = t('direct_message_quick_reply', 'Quick reply');
  }
  const ad =
    message.adReferral &&
    !message.display?.sourceTitle &&
    !message.display?.sourceImage;
  if (!ad && !label) return null;
  return (
    <span className="col-start-2 flex max-w-[80%] flex-wrap gap-2 text-xs text-newTextColor/70 [overflow-wrap:anywhere]">
      {ad && <span>{t('dm_ad_referral', 'Ad referral')}</span>}
      {label && <span>{label}</span>}
    </span>
  );
}

function MessageBody({
  message,
  locate,
  indicator,
  attachments,
  children,
}: {
  message: Message;
  locate: (id: string) => void;
  indicator?: ReactNode;
  attachments?: { ordinal: number; node: ReactNode }[];
  children: ReactNode;
}) {
  const t = useT();
  if (message.withdrawn) return <ChangeLabel message={message} />;
  const content = (
    <div
      className={
        'relative flex min-w-0 flex-col gap-1 ' +
        (message.type === 'text' && message.text
          ? 'max-w-[min(80%,calc(100%_-_6rem))] '
          : 'max-w-[min(80%,calc(100%_-_4rem))] ') +
        (message.direction === 'outbound' ? 'items-end' : 'items-start')
      }
    >
      <RichContent
        message={message}
        locate={locate}
        attachments={attachments}
      />
      {((message.text &&
        !(
          message.origin === 'manual' &&
          message.type === 'template' &&
          message.display?.cards?.length
        )) ||
        (!message.attachments?.length &&
          !message.story &&
          !message.display?.cards?.length &&
          !message.display?.missing?.length &&
          message.type !== 'sticker')) && (
        <p
          className={
            'max-w-full whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm [overflow-wrap:anywhere] ' +
            (message.direction === 'outbound'
              ? 'bg-btnPrimary text-white'
              : 'bg-btnSimple text-btnText')
          }
        >
          {message.text ? (
            <MessageText text={message.text} />
          ) : (
            messagePlaceholder(
              message.type === 'unsupported'
                ? t(
                    'dm_unsupported_message',
                    'Unsupported message type. View it in the original app.'
                  )
                : t('direct_message_unavailable', 'Message unavailable')
            )
          )}
        </p>
      )}
      <ChangeLabel message={message} />
      {children}
    </div>
  );
  if (!indicator) return content;
  return (
    <div className="flex w-full items-start justify-end gap-2">
      {indicator}
      {content}
    </div>
  );
}

function History({
  correspondent,
  reply,
  refresh,
  canReact,
  onQuote,
  platform,
  result,
  invalidate,
  integrationId,
  id,
}: {
  correspondent: Profile;
  integrationId: string;
  id: string;
  reply: ReturnType<typeof useReplyWindow>;
  refresh: () => void;
  result: ReturnType<typeof useHistory>;
  invalidate: DrawerProps['invalidate'];
  canReact: boolean;
  platform: string;
  onQuote?: (message: Message) => void;
}) {
  const t = useT();
  const { history, readTo, highlight, locate, latest, events } =
    useHistoryScroll(result);
  const [selected, select] = useState<string>();
  const { data, messages, error, isLoading, isValidating, mutate } = result;
  const messageFiles = useMessageFiles(integrationId, id, result, invalidate);
  const older = data?.at(-1)?.hasOlder;

  if (isLoading) return <ListState />;
  const failure = (
    <ListState
      message={t('direct_messages_load_failed', 'Could not load messages.')}
      retry={() => void mutate()}
    />
  );
  if (!data) return failure;
  const count = readTo
    ? messages.length -
      1 -
      messages.findIndex((message) => message.id === readTo)
    : 0;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {(result.checkingHistory || result.historyFailed) && (
        <div
          role="status"
          className="shrink-0 px-4 py-2 text-center text-xs text-newTextColor/70"
        >
          {result.checkingHistory
            ? t('dm_history_loading', 'Checking for earlier messages…')
            : t(
                'dm_history_failed',
                'Earlier messages could not be loaded. Reopen this conversation to retry.'
              )}
        </div>
      )}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 [overflow-anchor:none] mobile:p-3"
        ref={history}
        role="log"
        {...events}
      >
        {error
          ? failure
          : older && (
              // Reserve the spinner's height so scroll anchoring can't push it
              // out of view as the request starts.
              <div data-scroll-control className="h-14">
                {isValidating && <ListState />}
              </div>
            )}
        {!messages.length && (
          <ListState
            message={t(
              'there_are_no_messages_yet',
              'There are no messages yet.'
            )}
          />
        )}
        {messages.map((message) => {
          const inbound = message.direction === 'inbound';
          return (
            <div
              key={message.id}
              data-message-id={message.id}
              tabIndex={-1}
              data-highlighted={highlight === message.id || undefined}
              data-inbound-id={inbound ? message.id : undefined}
              className={
                'group/message mb-3 items-end gap-y-1 rounded-xl outline-none transition-colors duration-300 motion-reduce:transition-none data-[highlighted=true]:bg-boxFocused ' +
                (inbound
                  ? 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-2'
                  : 'flex flex-col')
              }
            >
              <InteractionLabel message={message} />
              <SendStatus
                message={message}
                conversationId={id}
                integrationId={integrationId}
                reply={reply}
                onResult={(policy, item) => {
                  result.applyReply(policy, item);
                  refresh();
                }}
              >
                {(status, indicator) => {
                  const body = (
                    <MessageBody
                      message={message}
                      indicator={indicator}
                      locate={locate}
                      attachments={messageFiles(message).map((file, i) => ({
                        ordinal: file.ordinal ?? i,
                        node: (
                          <MessageAttachments
                            key={file.id}
                            items={[file]}
                            open={select}
                            sticker={message.type === 'sticker'}
                          />
                        ),
                      }))}
                    >
                      <MessageReactions
                        message={message}
                        enabled={canReact}
                        onQuote={
                          onQuote &&
                          message.quoteTarget &&
                          canQuoteMessage(platform, message.type)
                            ? () => onQuote(message)
                            : undefined
                        }
                        integrationId={integrationId}
                        conversationId={id}
                        onResult={result.applyReply}
                      />
                    </MessageBody>
                  );
                  return (
                    <>
                      {inbound ? (
                        <>
                          <Avatar row={correspondent} size="sm" decorative />
                          <div className="flex min-w-0 flex-col items-start">
                            {body}
                          </div>
                        </>
                      ) : (
                        body
                      )}
                      <div className="col-start-2 flex max-w-full flex-wrap items-center gap-1 text-xs">
                        <MessageTime value={message.occurredAt} />
                        {status}
                      </div>
                    </>
                  );
                }}
              </SendStatus>
            </div>
          );
        })}
      </div>
      {selected && (
        <AttachmentViewer
          items={messages.flatMap(messageFiles)}
          id={selected}
          select={select}
        />
      )}
      {count > 0 && (
        <button
          type="button"
          className="absolute bottom-3 self-center rounded-full bg-btnPrimary px-4 py-2 text-sm font-semibold text-white shadow-lg"
          onClick={latest}
        >
          {count}{' '}
          {count === 1
            ? t('direct_messages_one_new', 'new message')
            : t('direct_messages_new', 'new messages')}
        </button>
      )}
    </div>
  );
}
