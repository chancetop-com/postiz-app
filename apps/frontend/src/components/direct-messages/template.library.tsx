'use client';
import { DrawerHint, hint, toolStyle } from './drawer.hint';
import { FiFileText } from '@meronex/icons/fi';
import { useDrawer } from './use.drawer';

import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  TemplateEditor,
  TemplatePreview,
  actionStyle,
} from './template.editor';
import type {
  SavedTemplate,
  Template,
  TemplateRef,
} from '@gitroom/helpers/utils/message.template';
import {
  CloseIcon,
  SettingsOutlineIcon,
} from '@gitroom/frontend/components/ui/icons';
import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';
import useSWR from 'swr';

type Channel = { id: string; name: string; identifier: string };

function useTemplates(active: boolean, channel: Channel) {
  const fetch = useFetch();
  const query = '?' + new URLSearchParams({ integrationId: channel.id });
  const path = '/direct-messages/templates';
  const list = useSWR<SavedTemplate[]>(
    active ? path + query : null,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error();
      return response.json();
    },
    { dedupingInterval: 0, shouldRetryOnError: false }
  );
  async function write(id?: string, body?: Template, image?: File) {
    let payload: string | FormData | undefined;
    if (body && image) {
      payload = new FormData();
      payload.set('template', JSON.stringify(body));
      payload.set('image', image);
    } else if (body) payload = JSON.stringify(body);
    const response = await fetch(
      path + (id ? '/' + encodeURIComponent(id) : '') + query,
      {
        method: !body ? 'DELETE' : id ? 'PUT' : 'POST',
        body: payload,
      },
      { returnHandledResponse: true }
    );
    if (!response.ok) throw new Error((await response.json()).reason);
    const saved: SavedTemplate | undefined = body
      ? await response.json()
      : undefined;
    await list.mutate(
      (rows) => [
        ...(saved ? [saved] : []),
        ...(rows ?? []).filter((row) => row.id !== id),
      ],
      { revalidate: false }
    );
    return saved;
  }
  return { ...list, write };
}

const Library = createContext<{
  library: ReturnType<typeof useTemplates>;
  channel: Channel;
  pick: (value: boolean) => void;
  enabled: boolean;
  setSendAccess: (value: boolean) => void;
  open: (initial?: string) => void;
} | null>(null);
// A provider may revoke send consent while the channel list is still cached.
// Only a channel-level capability can change this, never an expired window.
export function useTemplateSendAccess(send?: boolean) {
  const setSendAccess = useContext(Library)?.setSendAccess;
  useLayoutEffect(() => {
    if (send !== undefined) setSendAccess?.(send);
  }, [send, setSendAccess]);
}

export type TemplateChannel = {
  channel: Channel;
  writable: boolean;
  lock?: (value: boolean) => void;
};
export function TemplateWorkspace({
  channel,
  writable,
  lock,
  embedded = false,
  children,
}: TemplateChannel & { embedded?: boolean; children: ReactNode }) {
  const t = useT();
  const { directMessagesTemplates } = useVariables();
  const [canSend, setSendAccess] = useState(true);
  const available =
    !!directMessagesTemplates &&
    writable &&
    ['facebook', 'instagram', 'instagram-standalone'].includes(
      channel.identifier
    );
  const enabled = available && canSend;
  const [opened, show] = useState<{ initial?: string }>();
  const [picking, pick] = useState(false);
  const open = (initial?: string) => show({ initial });
  const library = useTemplates(enabled && (!!opened || picking), channel);
  const label = t('dm_templates', 'Message templates');
  return (
    <>
      {enabled && !embedded && (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => open()}
          className="mb-2 flex items-center gap-2 self-end rounded-lg px-3 py-2 text-sm font-medium hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
        >
          <SettingsOutlineIcon size={16} />
          {label}
        </button>
      )}
      <Library.Provider
        value={
          available
            ? { channel, library, pick, open, enabled, setSendAccess }
            : null
        }
      >
        {children}
      </Library.Provider>
      {enabled && opened && (
        <LibraryDrawer
          initial={opened.initial}
          channel={channel}
          lock={lock}
          close={() => show(undefined)}
          library={library}
        />
      )}
    </>
  );
}

function LibraryDrawer({
  channel,
  lock,
  close: dismiss,
  library,
  initial,
}: {
  initial?: string;
  channel: Channel;
  lock?: (value: boolean) => void;
  close: () => void;
  library: ReturnType<typeof useTemplates>;
}) {
  const t = useT();
  const { dialog, close, events } = useDrawer(dismiss, undefined, lock);
  const label = t('dm_templates', 'Message templates');
  const { data, error, isLoading, mutate } = library;
  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 m-0 ml-auto h-full max-h-full w-[920px] max-w-full bg-newBgColorInner p-0 text-newTextColor shadow-xl backdrop:bg-popup backdrop:backdrop-blur-[8px]"
      {...events}
    >
      <div className="flex h-full min-w-0 flex-col text-sm">
        <header className="flex items-center gap-3 border-b border-newTableBorder px-5 py-3">
          <h2 className="min-w-0 flex-1 text-xl font-semibold">
            {label}
            <span className="block truncate text-sm font-normal text-newTextColor/70">
              {channel.name} ·{' '}
              {channel.identifier === 'facebook' ? 'Facebook' : 'Instagram'}
            </span>
          </h2>
          <button
            type="button"
            className="rounded-lg p-2 hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
            aria-label={t('close', 'Close')}
            {...hint(t('close', 'Close'), 'dm-library-tip')}
            onClick={close}
          >
            <CloseIcon />
          </button>
        </header>
        {error ? (
          <ListState
            message={t('dm_template_error', 'Could not load templates.')}
            retry={() => void mutate()}
          />
        ) : isLoading || !data ? (
          <ListState />
        ) : (
          <TemplateEditor
            initial={initial}
            rows={data}
            products={channel.identifier === 'facebook'}
            write={library.write}
          />
        )}
      </div>
      <DrawerHint id="dm-library-tip" />
    </dialog>
  );
}

export function TemplatePicker({
  visible,
  toggle,
  confirmation,
  onPreview,
  disabled,
  postItem,
}: {
  visible: boolean;
  toggle: (value: boolean) => void;
  confirmation: ReactNode;
  onPreview: (revision: string) => void;
  disabled: boolean;
  postItem: (item: {
    clientIdempotencyKey: string;
    template: TemplateRef;
  }) => Promise<boolean>;
}) {
  const t = useT();
  const workspace = useContext(Library);
  const context = workspace?.enabled ? workspace : null;

  const [selected, select] = useState<TemplateRef>();
  const intent = useRef<{
    clientIdempotencyKey: string;
    template: TemplateRef;
  }>(undefined);
  const pick = context?.pick;
  useEffect(() => {
    pick?.(visible);
    return () => pick?.(false);
  }, [visible, pick]);
  const saved = visible
    ? context?.library.data?.find(
        (row) => row.id === selected?.id && row.revision === selected.revision
      )
    : undefined;
  const version = saved?.revision;
  useLayoutEffect(() => {
    onPreview(version ?? '');
  }, [version, onPreview]);
  if (!context) return null;
  const { open, library } = context;
  const { data, error, mutate } = library;
  async function send() {
    if (!saved || disabled) return;
    const { id, revision } = saved;
    if (
      intent.current?.template.revision !== revision ||
      intent.current?.template.id !== id
    )
      intent.current = {
        clientIdempotencyKey: crypto.randomUUID(),
        template: { id, revision },
      };
    if (await postItem(intent.current)) {
      intent.current = undefined;
      select(undefined);
      toggle(false);
    } else await mutate();
  }
  const label = t('dm_templates', 'Message templates');
  return (
    <>
      <button
        type="button"
        aria-label={label}
        {...hint(label)}
        aria-expanded={visible}
        className={toolStyle}
        onClick={() => toggle(!visible)}
      >
        <FiFileText size={19} />
      </button>
      {visible && (
        <section
          aria-label={label}
          className="absolute inset-x-0 bottom-full z-10 mb-3 max-h-[min(52dvh,28rem)] overflow-y-auto rounded-xl border border-newTableBorder bg-newBgColorInner p-3 text-sm shadow-xl"
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">
                {label}
                {data && ' · ' + data.length}
              </h3>
              <p className="truncate text-xs text-newTextColor/70">
                {context.channel.name}
              </p>
            </div>
            <button
              type="button"
              className={actionStyle}
              onClick={() => open('')}
            >
              {t('dm_template_new', 'New')}
            </button>
            <button
              type="button"
              className={actionStyle}
              onClick={() => open()}
            >
              {t('dm_template_manage', 'Manage')}
            </button>
          </div>
          {error ? (
            <ListState
              message={t('dm_template_error', 'Could not load templates.')}
              retry={() => void mutate()}
            />
          ) : !data ? (
            <ListState />
          ) : !data.length ? (
            <p className="rounded-lg bg-newBgColor p-3 text-newTextColor/80">
              {t(
                'dm_templates_empty',
                'No templates for this channel yet. Choose New to create one.'
              )}
            </p>
          ) : (
            <>
              <div className="grid max-h-44 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                {data.map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    aria-label={row.name}
                    className={
                      actionStyle +
                      ' min-w-0 text-start aria-pressed:bg-boxFocused aria-pressed:text-textItemFocused'
                    }
                    aria-pressed={saved?.id === row.id}
                    onClick={() =>
                      select({ id: row.id, revision: row.revision })
                    }
                  >
                    <span className="block truncate font-semibold">
                      {row.name}
                    </span>
                    <span className="block truncate text-xs opacity-80">
                      <TemplateSummary row={row} />
                    </span>
                  </button>
                ))}
              </div>
              {saved && (
                <div className="mt-3">
                  <TemplatePreview item={saved} />
                  {confirmation}
                  <div className="mt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      className={actionStyle}
                      onClick={() => open(saved.id)}
                    >
                      {t('edit', 'Edit')}
                    </button>
                    <button
                      type="button"
                      className={actionStyle + ' !bg-btnPrimary text-white'}
                      disabled={disabled}
                      onClick={() => void send()}
                    >
                      {t('dm_template_send', 'Send template')}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

function TemplateSummary({ row }: { row: SavedTemplate }) {
  const t = useT();
  if (row.type === 'product')
    return (
      <>
        {t('dm_product', 'Product')} · {row.content.productIds.join(', ')}
      </>
    );
  const buttons = row.content.buttons
    ?.map((action) => action.title)
    .join(' · ');
  const type =
    row.type === 'generic'
      ? t('dm_template_generic', 'Generic')
      : t('dm_template_button', 'Button');
  return (
    <>
      {type} ·{' '}
      {buttons ||
        (row.type === 'generic' ? row.content.title : row.content.text)}
    </>
  );
}
