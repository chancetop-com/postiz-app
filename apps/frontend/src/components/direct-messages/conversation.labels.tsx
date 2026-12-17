'use client';

import { DrawerHint, hint } from './drawer.hint';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  CloseIcon,
  PencilIcon,
  TagIcon,
  TrashIcon,
} from '@gitroom/frontend/components/ui/icons';
import { useDialog } from './use.drawer';
import type { Label } from './use.inbox';

interface LabelsProps {
  assigned: Label[];
  catalog: Label[];
  integrationId: string;
  conversationId: string;
  refresh: () => void;
}

export function ConversationLabels(props: LabelsProps) {
  const t = useT();
  const { directMessagesAutomations: writable } = useVariables();
  const [opener, setOpener] = useState<HTMLButtonElement>();
  if (!props.assigned.length && !writable) return null;
  const title = t('direct_messages_edit_labels', 'Edit labels');
  return (
    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs">
      {writable && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={!!opener}
          onClick={(event) => setOpener(event.currentTarget)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-newSep px-2.5 py-1.5 hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary"
        >
          <TagIcon className="size-3.5" />
          {title}
        </button>
      )}
      {!!props.assigned.length && (
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          {props.assigned.map(({ id, name }) => (
            <span
              key={id}
              className="max-w-full shrink-0 truncate rounded-full bg-btnSimple px-2.5 py-1 text-btnText"
            >
              {name}
            </span>
          ))}
        </div>
      )}
      {writable && opener && (
        <LabelEditor
          {...props}
          opener={opener}
          dismiss={() => setOpener(undefined)}
          title={title}
        />
      )}
    </div>
  );
}

const action =
  'rounded-md p-2 hover:bg-btnSimple focus-visible:ring-2 focus-visible:ring-btnPrimary';

function LabelEditor({
  assigned,
  catalog,
  integrationId,
  conversationId,
  refresh,
  opener,
  dismiss,
  title,
}: LabelsProps & {
  opener: HTMLButtonElement;
  dismiss: () => void;
  title: string;
}) {
  const t = useT();
  const { dialog, close, events } = useDialog(dismiss, opener);
  const fetch = useFetch();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => () => pending.current?.abort(), []);
  const query = '?' + new URLSearchParams({ integrationId });
  const link = (id: string) =>
    'conversations/' +
    encodeURIComponent(conversationId) +
    '/labels/' +
    encodeURIComponent(id);
  const field = t('direct_messages_label_name', 'Label name');
  function edit(label?: Label) {
    setEditing(label?.id);
    setName(label?.name ?? '');
    setRemoving(undefined);
    setError('');
    input.current?.focus();
  }
  async function write(method: string, path: string, value?: string) {
    if (pending.current) return;
    const { signal } = (pending.current = new AbortController());
    setBusy(true);
    setError('');
    try {
      const res = await fetch(
        '/direct-messages/' + path + query,
        {
          method,
          signal,
          body:
            value &&
            JSON.stringify({
              name: value.trim(),
              ...(method === 'POST' && { conversationId }),
            }),
        },
        { returnHandledResponse: true }
      );
      if (!res.ok) throw res;
      if (path.startsWith('labels')) edit();
    } catch (failure) {
      if (!signal.aborted)
        setError(
          failure instanceof Response && failure.status === 409
            ? t('direct_messages_label_exists', 'That label already exists.')
            : t(
                'direct_messages_label_error',
                'Could not update labels. Try again.'
              )
        );
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
      refresh();
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      aria-modal="true"
      className="fixed inset-0 m-0 h-full max-h-full w-full max-w-full items-center justify-center bg-popup p-3 text-sm text-newTextColor backdrop:bg-transparent open:flex"
      {...events}
    >
      <div className="flex max-h-[min(80dvh,36rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-newTableBorder bg-newBgColorInner shadow-xl">
        <div className="flex shrink-0 items-center gap-2 border-b border-newTableBorder px-5 py-3">
          <TagIcon className="size-5 text-btnPrimary" />
          <h3 className="min-w-0 flex-1 text-lg font-semibold">{title}</h3>
          <button
            type="button"
            aria-label={t('close', 'Close')}
            {...hint(t('close', 'Close'), 'dm-label-tip')}
            className={action}
            onClick={close}
          >
            <CloseIcon size={18} />
          </button>
        </div>
        <fieldset
          disabled={busy}
          className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-5 pb-2"
        >
          <form
            className="sticky top-0 flex flex-wrap items-center gap-2 bg-newBgColorInner py-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim())
                void write(
                  editing ? 'PATCH' : 'POST',
                  editing ? 'labels/' + editing : 'labels',
                  name
                );
            }}
          >
            <input
              ref={input}
              value={name}
              maxLength={80}
              aria-label={field}
              placeholder={field}
              onChange={(event) => setName(event.target.value)}
              className="h-10 min-w-0 flex-1 basis-32 rounded-lg border border-newTableBorder bg-newTableHeader px-3 focus:ring-2 focus:ring-btnPrimary"
            />
            <Button
              type="submit"
              disabled={!name.trim() || busy}
              className="grow rounded-lg !bg-btnPrimary !px-3 sm:grow-0"
            >
              {editing
                ? t('save', 'Save')
                : t('direct_messages_create_label', 'Create and add')}
            </Button>
            {editing && (
              <button type="button" className={action} onClick={() => edit()}>
                {t('cancel', 'Cancel')}
              </button>
            )}
            {error && (
              <p role="alert" className="w-full">
                {error}
              </p>
            )}
          </form>
          {catalog.map((label) => {
            const { id, name } = label;
            const checked = assigned.some((item) => item.id === id);
            return (
              <div
                key={id}
                className="flex flex-wrap items-center gap-1 border-t border-newTableBorder py-2"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary"
                    checked={checked}
                    onChange={() =>
                      void write(checked ? 'DELETE' : 'PUT', link(id))
                    }
                  />
                  <span className="truncate">{name}</span>
                </label>
                <button
                  type="button"
                  className={action}
                  aria-label={t('edit', 'Edit') + ' ' + name}
                  {...hint(t('edit', 'Edit') + ' ' + name, 'dm-label-tip')}
                  onClick={() => edit(label)}
                >
                  <PencilIcon size={16} />
                </button>
                <button
                  type="button"
                  className={action}
                  aria-label={t('delete', 'Delete') + ' ' + name}
                  {...hint(t('delete', 'Delete') + ' ' + name, 'dm-label-tip')}
                  onClick={() => setRemoving(id)}
                >
                  <TrashIcon size={16} />
                </button>
                {removing === id && (
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <p>
                      {t(
                        'direct_messages_delete_label',
                        'Delete this label from every conversation?'
                      )}
                    </p>
                    <button
                      type="button"
                      className={action}
                      onClick={() => setRemoving(undefined)}
                    >
                      {t('cancel', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      className={action}
                      onClick={() => void write('DELETE', 'labels/' + id)}
                    >
                      {t('delete', 'Delete')}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      </div>
      <DrawerHint id="dm-label-tip" />
    </dialog>
  );
}
