import { dialogBody, dialogFooter, primary, secondary } from './inbox.dialog';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { BlockedUsers } from './comment.blocks';
import { PlatformIcon } from '../ui/platform.icon.component';
import { useId, useState } from 'react';
import useSWRMutation from 'swr/mutation';
import useSWR, { SWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  hideKeywords,
  type KeywordHiding,
} from '@gitroom/helpers/utils/social-comments';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';

type KeywordChange = { generation: string; enabled: boolean; keywords: string };
function useSaveKeywordHiding(
  path: string,
  request: (init?: RequestInit) => Promise<KeywordHiding>
) {
  return useSWRMutation(
    path,
    async (_: string, { arg }: { arg: KeywordChange }) =>
      request({ method: 'PUT', body: JSON.stringify(arg) }),
    { populateCache: true, revalidate: false }
  );
}

function useKeywordHiding(channelId: string, onUnavailable: () => void) {
  const fetch = useFetch();
  const path = '/social-comments/' + channelId + '/keyword-hiding';
  async function request(init?: RequestInit): Promise<KeywordHiding> {
    const response = await fetch(path, init);
    if (!response.ok) throw response;
    return response.json();
  }
  const rule = useSWR(path, () => request(), {
    shouldRetryOnError: false,
    onSuccess(settings) {
      if (!settings.generation) onUnavailable();
    },
  });
  const { trigger } = useSaveKeywordHiding(path, request);
  function save(generation: string, enabled: boolean, keywords: string) {
    return trigger({ generation, enabled, keywords });
  }
  return { ...rule, save };
}

type Props = {
  channel: Integrations;
  close: () => void;
  refresh?: () => Promise<unknown>;
};
function KeywordSettings({ channel, close, refresh }: Props) {
  const channelId = channel.id;
  const formId = useId();
  const blocked =
    channel.identifier === 'facebook' ? (
      <BlockedUsers channel={channelId} refresh={refresh} />
    ) : null;
  const t = useT();
  const toast = useToaster();
  const { data, error, save, mutate } = useKeywordHiding(channelId, () => {
    if (blocked) return;
    close();
    toast.show(
      t(
        'social_comments_keyword_subscription',
        'Keyword hiding requires a working comment subscription.'
      ),
      'warning'
    );
    void refresh?.().catch(() => {});
  });
  const hint = useId();
  const [draft, edit] = useState<{
    generation: string;
    enabled: boolean;
    keywords: string;
  }>();
  const [status, setStatus] = useState<'saving' | 'failed' | 'saved'>();
  if (error)
    return (
      <div className={dialogBody}>
        <p role="alert" className="text-sm">
          {t(
            'social_comments_keyword_load',
            'Could not load keyword settings.'
          )}
          <button
            className="ms-2 underline"
            type="button"
            onClick={() => void mutate()}
          >
            {t('collaboration_retry', 'Retry')}
          </button>
        </p>
        {blocked}
      </div>
    );
  if (!data)
    return (
      <div className={dialogBody} role="status">
        <span className="sr-only">{t('loading', 'Loading')}</span>
        <div className="h-8 rounded-lg bg-newTableHeader motion-safe:animate-pulse" />
        <div className="mt-8 h-28 rounded-lg bg-newTableHeader motion-safe:animate-pulse" />
      </div>
    );
  const { generation, canManage } = data;
  if (!generation)
    return blocked ? <div className={dialogBody}>{blocked}</div> : null;
  const { enabled, keywords } =
    draft?.generation === generation && canManage
      ? draft
      : {
          enabled: data.enabled,
          keywords: data.keywords.join('\n'),
        };
  const saving = status === 'saving';
  return (
    <>
      <div className={dialogBody}>
        <form
          id={formId}
          className="mb-4 space-y-2.5 text-sm"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              !canManage ||
              saving ||
              (enabled && !hideKeywords(keywords).length)
            )
              return;
            setStatus('saving');
            try {
              await save(generation, enabled, keywords);
              edit(undefined);
              setStatus('saved');
            } catch {
              setStatus('failed');
              void mutate();
            }
          }}
        >
          <div className="flex items-center gap-2 text-[13px] text-[#686b78] dark:text-zinc-300">
            <PlatformIcon
              identifier={channel.identifier}
              size={18}
              iconClassName="rounded"
            />
            <bdi className="truncate">{channel.name}</bdi>
          </div>
          <fieldset
            className="space-y-3.5"
            disabled={!canManage || saving}
            onChange={() => setStatus(undefined)}
          >
            <label className="flex cursor-pointer items-center justify-between gap-4 font-semibold">
              <input
                type="checkbox"
                className="order-last h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-zinc-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform before:content-[''] checked:bg-btnPrimary checked:before:translate-x-4 focus-visible:ring-2 focus-visible:ring-btnPrimary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 rtl:checked:before:-translate-x-4"
                checked={enabled}
                onChange={(event) =>
                  edit({ generation, enabled: event.target.checked, keywords })
                }
              />
              {t(
                'social_comments_keyword_hide',
                'Hide new visitor comments and replies containing keywords'
              )}
            </label>
            <label className="block text-[13px] font-medium">
              {t('social_comments_keywords', 'Keywords')}
              <textarea
                dir="auto"
                rows={4}
                className="block mt-1.5 h-28 w-full resize-none rounded-xl border border-newTableBorder bg-newTableHeader px-3 py-2.5 text-sm font-normal leading-6 text-newTextColor outline-none focus-visible:ring-2 focus-visible:ring-btnPrimary"
                aria-describedby={hint}
                value={keywords}
                onChange={(event) =>
                  edit({ generation, enabled, keywords: event.target.value })
                }
              />
            </label>
            <p
              id={hint}
              className="text-xs leading-5 text-[#686b78] dark:text-zinc-400"
            >
              {t(
                'social_comments_keyword_hint',
                'Enter one keyword per line. Matches can occur anywhere in the text, regardless of case.'
              )}
            </p>
          </fieldset>
          {!canManage && (
            <p>
              {t(
                'social_comments_keyword_read_only',
                'Only channel managers can edit this rule.'
              )}
            </p>
          )}
        </form>
        {blocked}
      </div>
      <footer className={dialogFooter}>
        <div className="me-auto min-w-0 flex-1 text-xs">
          {status === 'saved' && (
            <p role="status">
              {t('social_comments_keyword_saved', 'Keyword rule saved.')}
            </p>
          )}
          {status === 'failed' && (
            <p role="alert">
              {t(
                'social_comments_write_failed',
                'Could not save this change. Try again.'
              )}
            </p>
          )}
        </div>
        <button type="button" onClick={close} className={secondary}>
          {t('cancel', 'Cancel')}
        </button>
        <button
          type="submit"
          form={formId}
          disabled={
            !canManage || saving || (enabled && !hideKeywords(keywords).length)
          }
          className={primary}
        >
          {saving ? t('loading', 'Loading') : t('save', 'Save')}
        </button>
      </footer>
    </>
  );
}

export function CommentKeywords(props: Props) {
  return (
    <SWRConfig key={props.channel.id} value={{ provider: () => new Map() }}>
      <KeywordSettings {...props} />
    </SWRConfig>
  );
}
