'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { SocialComment } from '@gitroom/helpers/utils/social-comments';
import useSWRMutation from 'swr/mutation';
import useSWR, { SWRConfig } from 'swr';
import { Highlight } from './comment.highlight';
import { primary, secondary } from './inbox.dialog';
import {
  FiMessageSquare,
  FiEdit2,
  FiTrash2,
  FiX,
  FiSearch,
} from '@meronex/icons/fi';
import { useModal } from '@gitroom/frontend/components/ui/use.modal';
import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

type Template = { id: string; title: string; body: string };
type Props = {
  channel: { id: string; name: string; internalId?: string };
  limit: number;
  visitor?: SocialComment;
  onDenied: (status: number) => void;
  onInsert: (value: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
};

const nicknameToken = '{Nickname}';
const button =
  'rounded-md bg-btnSimple text-btnText px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50';
const field =
  'mt-1 block w-full rounded-lg border border-newTableBorder bg-newBgColorInner px-3 py-2.5 focus:ring-2 focus:ring-btnPrimary';

type TemplateRequest = (url: string, init?: RequestInit) => Promise<Response>;
type Change = { id: string; content?: Pick<Template, 'title' | 'body'> };

// Selecting a cached title still requires a fresh, authorized read of its text.
function usePickTemplate(path: string, request: TemplateRequest) {
  return useSWRMutation(
    path + '/pick',
    async (_: string, { arg: id }: { arg: string }): Promise<Template> => {
      const response = await request(path + '/' + encodeURIComponent(id));
      return response.json();
    },
    { populateCache: false, revalidate: false }
  );
}

function useChangeTemplate(path: string, request: TemplateRequest) {
  return useSWRMutation(
    path + '/write',
    async (
      _: string,
      { arg: { id, content } }: { arg: Change }
    ): Promise<Template | undefined> => {
      const response = await request(
        id ? path + '/' + encodeURIComponent(id) : path,
        {
          method: content ? (id ? 'PUT' : 'POST') : 'DELETE',
          body: JSON.stringify(content),
        }
      );
      return content ? response.json() : undefined;
    },
    { populateCache: false, revalidate: false }
  );
}

function useQuickReplies(channelId: string, onDenied: Props['onDenied']) {
  const fetch = useFetch();
  const path = '/social-comments/' + channelId + '/templates';
  const controller = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [path]
  );
  async function request(url: string, init?: RequestInit) {
    const { signal } = (controller.current ??= new AbortController());
    const response = await fetch(
      url,
      { cache: 'no-store', signal, ...init },
      { returnHandledResponse: true }
    );
    signal.throwIfAborted();
    if ([403, 409, 422].includes(response.status)) onDenied(response.status);
    if (!response.ok) throw response;
    return response;
  }
  const library = useSWR<Template[]>(path, async (url: string) => {
    const response = await request(url);
    return response.json();
  });
  const { trigger: pick } = usePickTemplate(path, request);
  const { trigger: change } = useChangeTemplate(path, request);
  async function write(id: string, content?: Change['content']) {
    const saved = await change({ id, content });
    await library.mutate(
      (rows) => [
        ...(saved ? [saved] : []),
        ...(rows ?? []).filter((row) => row.id !== id),
      ],
      { revalidate: false }
    );
  }
  return { ...library, write, pick };
}

export function QuickReplies(props: Props) {
  const t = useT();
  const [selection, show] = useState<{
    draft: string;
    start: number;
    end: number;
  }>();
  const caret = useRef<number | undefined>(undefined);
  const { input } = props;
  useLayoutEffect(() => {
    if (selection || caret.current === undefined) return;
    input.current?.focus();
    input.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  }, [selection, input]);
  function open() {
    const area = input.current;
    if (area)
      show({
        draft: area.value,
        start: area.selectionStart,
        end: area.selectionEnd,
      });
  }
  return (
    <>
      <button
        className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-1 text-xs font-semibold text-btnPrimary hover:bg-violet-100 focus-visible:ring-2 focus-visible:ring-btnPrimary dark:bg-violet-950 dark:text-violet-300"
        type="button"
        aria-haspopup="dialog"
        onClick={open}
      >
        <FiMessageSquare aria-hidden="true" size={14} />
        {t('social_comments_quick_replies', 'Quick replies')}
      </button>
      {selection && (
        <SWRConfig value={{ provider: () => new Map() }}>
          <Library
            limit={
              props.limit -
              [
                ...(selection.draft.slice(0, selection.start) +
                  selection.draft.slice(selection.end)),
              ].length
            }
            channel={props.channel}
            visitor={props.visitor}
            draft={selection.draft}
            onDenied={(status) => {
              show(undefined);
              props.onDenied(status);
            }}
            dismiss={() => show(undefined)}
            onInsert={(text) => {
              const { start, end, draft } = selection;
              caret.current = start + text.length;
              props.onInsert(draft.slice(0, start) + text + draft.slice(end));
              show(undefined);
            }}
          />
        </SWRConfig>
      )}
    </>
  );
}

function Library({
  channel,
  visitor,
  onInsert,
  draft,
  dismiss,
  limit,
  onDenied,
}: Omit<Props, 'input'> & { draft: string; dismiss: () => void }) {
  const t = useT();
  const { dialog, onBackdropClick, close, isClosing } = useModal({ dismiss });
  const { data, error, mutate, write, pick } = useQuickReplies(
    channel.id,
    onDenied
  );
  const [editing, edit] = useState<Template>();
  const [search, filter] = useState('');
  const query = search.trim().toLowerCase();
  const matches =
    data?.filter(
      (row) =>
        row.title.toLowerCase().includes(query) ||
        row.body.toLowerCase().includes(query)
    ) ?? [];
  const [pending, setPending] = useState(false);
  const [failure, fail] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  function addNickname() {
    const area = editor.current;
    if (!editing || !area) return;
    area.focus();
    area.setRangeText(
      nicknameToken,
      area.selectionStart,
      area.selectionEnd,
      'end'
    );
    edit({ ...editing, body: area.value });
  }
  async function insert(id: string) {
    fail('');
    setPending(true);
    try {
      const selected = await pick(id);
      if (!dialog.current || isClosing()) return;
      const own =
        visitor?.ownership === 'channel' ||
        (channel.internalId && channel.internalId === visitor?.author?.id);
      const author = own ? null : visitor?.author;
      const name =
        author?.name?.trim() ||
        author?.username?.trim() ||
        t('social_comments_quick_fallback', 'there');
      const text = selected.body.split(nicknameToken).join(name);
      if ([...text].length > limit) {
        fail(
          t(
            'social_comments_quick_overflow',
            'This quick reply would exceed the character limit.'
          )
        );
        return;
      }
      onInsert(text);
    } catch (error) {
      if (error instanceof Response && error.status === 404) void mutate();
      fail(
        t('social_comments_quick_unavailable', 'Could not load quick replies.')
      );
    } finally {
      setPending(false);
    }
  }
  const label = t('social_comments_quick_replies', 'Quick replies');
  async function submit(row: Template, remove = false) {
    if (
      remove &&
      !window.confirm(
        t(
          'social_comments_quick_delete',
          'Delete this quick reply for everyone on this channel?'
        )
      )
    )
      return;
    fail('');
    setPending(true);
    try {
      await write(
        row.id,
        remove ? undefined : { title: row.title, body: row.body }
      );
      if (!remove) filter('');
      edit(undefined);
    } catch {
      fail(
        t(
          'social_comments_write_failed',
          'Could not save this change. Try again.'
        )
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      onClick={onBackdropClick}
      aria-label={label}
      aria-modal="true"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      className="m-auto w-[min(92vw,500px)] h-[540px] max-h-[calc(100dvh-2rem)] overflow-y-auto open:flex flex-col rounded-2xl bg-newBgColorInner text-newTextColor text-sm shadow-xl backdrop:bg-popup [overflow-wrap:anywhere]"
    >
      <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-3 border-b border-newTableBorder bg-newBgColorInner px-5 py-3.5">
        <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">
          <FiMessageSquare
            className="text-btnPrimary dark:text-violet-300"
            aria-hidden="true"
          />
          {label}
        </h2>
        <button
          className="rounded-lg p-2 hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
          type="button"
          onClick={close}
          aria-label={t('close', 'Close')}
        >
          <FiX aria-hidden="true" size={18} />
        </button>
      </div>
      {failure && (
        <p role="alert" className="px-5 pt-3 text-red-700 dark:text-red-300">
          {failure}
        </p>
      )}
      {error ? (
        <ListState
          message={t(
            'social_comments_quick_unavailable',
            'Could not load quick replies.'
          )}
          retry={() => void mutate()}
        />
      ) : !data ? (
        <ListState />
      ) : editing ? (
        <fieldset disabled={pending} className="min-w-0 space-y-3 p-5">
          <bdi className="block text-xs text-[#686b78] dark:text-zinc-400">
            {channel.name}
          </bdi>
          <label className="block">
            {t('title', 'Title')}
            <input
              required
              dir="auto"
              className={field}
              autoFocus
              value={editing.title}
              onChange={(e) => edit({ ...editing, title: e.target.value })}
            />
          </label>
          <label className="block">
            {t('social_comments_quick_body', 'Reply text')}
            <textarea
              ref={editor}
              required
              dir="auto"
              className={field}
              rows={4}
              value={editing.body}
              onChange={(e) => edit({ ...editing, body: e.target.value })}
            />
          </label>
          <button
            type="button"
            dir="ltr"
            className={button}
            onClick={addNickname}
          >
            {nicknameToken}
          </button>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={secondary}
              onClick={() => {
                edit(undefined);
                fail('');
              }}
            >
              {t('cancel', 'Cancel')}
            </button>
            <button
              type="button"
              className={primary}
              disabled={!editing.body.trim() || !editing.title.trim()}
              onClick={() => submit(editing)}
            >
              {t('save', 'Save')}
            </button>
          </div>
        </fieldset>
      ) : (
        <fieldset
          disabled={pending}
          className="flex min-h-[205px] min-w-0 flex-1 flex-col"
        >
          <label className="relative mx-5 mt-4 block">
            <FiSearch
              aria-hidden="true"
              className="absolute start-3 top-1/2 -translate-y-1/2 text-[#686b78] dark:text-zinc-400"
            />
            <input
              type="search"
              aria-label={t(
                'social_comments_quick_search',
                'Search quick replies'
              )}
              placeholder={t(
                'social_comments_quick_search',
                'Search quick replies'
              )}
              dir="auto"
              className="block h-11 w-full rounded-lg border border-newTableBorder bg-newBgColorInner ps-9 pe-3 focus:ring-2 focus:ring-btnPrimary"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
          <bdi className="mx-5 mt-2.5 block truncate text-xs text-[#686b78] dark:text-zinc-400">
            {channel.name}
          </bdi>
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-4">
            {!data.length && (
              <ListState
                message={t(
                  'social_comments_quick_empty',
                  'No quick replies for this channel yet.'
                )}
              />
            )}
            {!!data.length && !matches.length && (
              <ListState
                message={t(
                  'social_comments_quick_no_matches',
                  'No matching quick replies.'
                )}
              />
            )}
            <ul className="divide-y divide-newTableBorder">
              {matches.map((row) => (
                <li key={row.id} className="flex items-center gap-1 py-2">
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
                    aria-label={t('social_comments_quick_insert', 'Insert')}
                    onClick={() => insert(row.id)}
                  >
                    <bdi className="font-semibold">
                      <Highlight text={row.title} search={query} />
                    </bdi>
                    <bdi className="mt-1 block whitespace-pre-wrap text-[13px] leading-5 text-[#686b78] dark:text-zinc-400">
                      <Highlight text={row.body} search={query} />
                    </bdi>
                  </button>
                  <button
                    type="button"
                    className="rounded-md p-2 text-[#686b78] hover:bg-boxHover hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-zinc-400"
                    aria-label={t('edit', 'Edit')}
                    onClick={() => edit(row)}
                  >
                    <FiEdit2 aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="rounded-md p-2 text-[#686b78] hover:bg-red-50 hover:text-red-700 focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-zinc-400"
                    aria-label={t('delete', 'Delete')}
                    onClick={() => submit(row, true)}
                  >
                    <FiTrash2 aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 justify-end border-t border-newTableBorder bg-newBgColorInner px-5 py-3.5">
            <button
              className={primary}
              type="button"
              onClick={() => edit({ id: '', title: '', body: draft })}
            >
              {draft.trim()
                ? t('social_comments_quick_from_draft', 'Create from draft')
                : t('social_comments_quick_new', 'New quick reply')}
            </button>
          </div>
        </fieldset>
      )}
    </dialog>
  );
}
