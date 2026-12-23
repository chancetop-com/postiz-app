'use client';

import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import useSWR from 'swr';
import useSWRMutation from 'swr/mutation';
import { useRouter } from 'next/navigation';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { FC, useCallback, useRef, useState } from 'react';
import clsx from 'clsx';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useClickAway } from '@uidotdev/usehooks';
import ReactLoading from '@gitroom/frontend/components/layout/loading';
import { localizedReconnectContent } from '@gitroom/helpers/utils/collaboration-reconnect';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
// notifications are plain text, the urls in them become short links
function replaceLinks(text: string) {
  const urlRegex =
    /(\bhttps?:\/\/[-A-Z0-9+&@#/%?=~_|!:,.;]*[-A-Z0-9+&@#/%=~_|])/gi;
  return text.split(urlRegex).map((part, index) => {
    if (index % 2 === 0) {
      return part;
    }
    return (
      <a
        key={index}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        title={part}
        className="lbox inline-block max-w-full truncate align-bottom font-[500] underline decoration-newTextColor/30 underline-offset-[3px] hover:decoration-newTextColor"
      >
        {part.replace(/^https?:\/\/(www\.)?/i, '')}
      </a>
    );
  });
}
type CommentAlert = {
  channel: string;
  name: string;
  generation: string;
  kind: 'new' | 'backlog';
  count: number;
};

function useCommentAlert(alert: CommentAlert) {
  const fetch = useFetch();
  return useSWRMutation(
    '/notifications/comments/' +
      encodeURIComponent(alert.generation) +
      '/' +
      alert.kind,
    async (path: string) => {
      const response = await fetch(
        path,
        { cache: 'no-store' },
        { returnHandledResponse: true }
      );
      if (!response.ok || (await response.json()).channel !== alert.channel)
        throw response;
    }
  );
}

function CommentNotification({
  alert,
  close,
  refresh,
}: {
  alert: CommentAlert;
  close?: () => void;
  refresh?: () => void;
}) {
  const t = useT();
  const { language } = useTranslationSettings();
  const router = useRouter();
  const { count, name, channel, generation } = alert;
  const quantity = { count, value: count.toLocaleString(language) };
  const { trigger, isMutating } = useCommentAlert(alert);
  const open = async () => {
    try {
      await trigger();
    } catch {
      refresh?.();
      return;
    }
    const url =
      '/social-comments?' +
      new URLSearchParams({ channel, generation, handling: 'unhandled' });
    close?.();
    if (window.location.pathname !== '/social-comments') {
      router.push(url);
      return;
    }
    window.history.pushState(null, '', url);
    window.dispatchEvent(new Event('postiz:comment-alert'));
  };
  return (
    <>
      <bdi className="block font-semibold">{name}</bdi>
      <div>
        {alert.kind === 'new'
          ? t(
              'social_comments_alert_new',
              '{{value}} new visitor messages',
              quantity
            )
          : t(
              'social_comments_alert_backlog',
              '{{value}} discussions unhandled for at least 24 hours',
              quantity
            )}
      </div>
      <button
        type="button"
        disabled={isMutating}
        onClick={open}
        className="mt-1 rounded underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-btnPrimary"
      >
        {t('social_comments_view_unhandled', 'View unhandled')}
      </button>
    </>
  );
}

type NotificationItem = {
  createdAt: string;
  content?: string;
  commentAlert?: CommentAlert;
  link?: string | null;
};

export const ShowNotification: FC<{
  notification: NotificationItem;
  newNotification: boolean;
  close?: () => void;
  refresh?: () => void;
}> = (props) => {
  const { notification, newNotification } = props;
  const language = useTranslationSettings().resolvedLanguage;
  const content =
    localizedReconnectContent(notification.link, language) ??
    notification.content;
  const createdAt = newDayjs(notification.createdAt);
  const isWithin24h = newDayjs().diff(createdAt, 'hour') < 24;
  const fullDate = createdAt.format('MMM D, YYYY h:mm A');
  return (
    <div className="flex gap-[12px] px-[16px] py-[14px] border-b border-newTableBorder last:border-b-0">
      <div className="flex-1 min-w-0 flex flex-col gap-[4px]">
        <div className="text-[14px] leading-[20px] break-words">
          {notification.commentAlert ? (
            <CommentNotification
              alert={notification.commentAlert}
              close={props.close}
              refresh={props.refresh}
            />
          ) : (
            replaceLinks(content ?? '')
          )}
        </div>
        <div
          className="text-[12px] text-textItemBlur"
          title={isWithin24h ? fullDate : undefined}
        >
          {notification.commentAlert
            ? new Intl.DateTimeFormat(language, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(notification.createdAt))
            : isWithin24h
            ? createdAt.fromNow()
            : fullDate}
        </div>
      </div>
      {newNotification && (
        <div className="w-[8px] h-[8px] mt-[6px] rounded-full bg-[#FF3EA2] shrink-0" />
      )}
    </div>
  );
};
// Opening the popup advances progress once. Rechecks are read-only.
const useNotificationsList = () => {
  const user = useUser();
  const fetch = useFetch();
  const opened = useRef<string>(undefined);
  return useSWR(
    ['notifications', user?.orgId, user?.id],
    async () => {
      const response = await fetch(
        opened.current
          ? '/notifications/list?preview=1'
          : '/notifications/list',
        { cache: 'no-store' }
      );
      if (!response.ok) throw response;
      const list = await response.json();
      opened.current ??= list.lastReadNotifications;
      return { ...list, lastReadNotifications: opened.current };
    },
    {
      revalidateOnMount: true,
      focusThrottleInterval: 0,
      refreshInterval: (data) =>
        data?.notifications?.some((row: NotificationItem) => row.commentAlert)
          ? 30000
          : 0,
      dedupingInterval: 0,
    }
  );
};
export const NotificationOpenComponent = ({
  close,
}: {
  close?: () => void;
}) => {
  const t = useT();
  const { data, error, isValidating, mutate } = useNotificationsList();
  // Never display a cached channel alert from a previous opening.
  const isLoading = isValidating;
  const notifications: NotificationItem[] =
    isLoading || error ? [] : data?.notifications || [];
  const isNew = (createdAt: string) =>
    !isValidating &&
    new Date(createdAt) > new Date(data?.lastReadNotifications);
  const newCount = notifications.filter((p) => isNew(p.createdAt)).length;
  return (
    <div
      id="notification-popup"
      className={clsx(
        'opacity-0 animate-normalFadeDown mt-[10px] absolute w-[400px] top-[100%] end-0 bg-newBgColorInner text-newTextColor rounded-[12px] flex flex-col border border-newTableBorder shadow-menu overflow-hidden z-[600]',
        // on phones it spans the top bar, the ! beats the end-0 of tailwindcss-rtl
        'mobile:mt-0 mobile:w-auto mobile:start-[8px] mobile:!end-[8px]'
      )}
    >
      <div className="flex items-center gap-[8px] h-[56px] px-[16px] border-b border-newTableBorder">
        <div className="flex-1 text-[16px] font-[600]">
          {t('notifications', 'Notifications')}
        </div>
        {!!newCount && (
          <div className="h-[20px] min-w-[20px] px-[6px] rounded-full bg-[#FF3EA2] text-white text-[12px] font-[600] flex items-center justify-center">
            {newCount}
          </div>
        )}
      </div>

      <div className="flex flex-col max-h-[440px] overflow-y-auto scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner">
        {isLoading && (
          <div className="h-[160px] flex justify-center items-center">
            <ReactLoading type="spin" width={32} height={32} />
          </div>
        )}
        {!isLoading && !notifications.length && (
          <div className="flex flex-col items-center justify-center gap-[12px] py-[40px] px-[16px] text-center">
            <div className="w-[48px] h-[48px] rounded-full bg-[#612bd3]/10 flex items-center justify-center text-[#612bd3]">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
            </div>
            <div className="text-[15px] text-newTableText">
              {t('no_notifications', 'No notifications')}
            </div>
          </div>
        )}
        {!isLoading &&
          notifications.map((notification, index) => (
            <ShowNotification
              notification={notification}
              close={close}
              refresh={() => void mutate()}
              newNotification={isNew(notification.createdAt)}
              key={`notifications_${index}`}
            />
          ))}
      </div>
    </div>
  );
};
function useNotificationCount() {
  const user = useUser();
  const fetch = useFetch();
  return useSWR(
    ['notifications-list', user?.orgId, user?.id],
    async () => {
      const response = await fetch('/notifications', { cache: 'no-store' });
      if (!response.ok) throw response;
      return response.json();
    },
    { refreshInterval: (data) => (data?.commentAlerts ? 30000 : 0) }
  );
}

const NotificationComponent = () => {
  const t = useT();
  const user = useUser();
  const [show, setShow] = useState(false);
  const { data, mutate, error } = useNotificationCount();
  const changeShow = useCallback(() => {
    mutate(
      {
        ...data,
        total: 0,
      },
      {
        revalidate: false,
      }
    );
    setShow(!show);
  }, [show, data, mutate]);
  const ref = useClickAway<HTMLDivElement>(() => setShow(false));
  return (
    // on phones the popup spans the top bar instead of hanging off the bell
    <div className="relative mobile:static" ref={ref}>
      <button
        type="button"
        aria-label={t('notifications', 'Notifications')}
        aria-expanded={show}
        className="flex cursor-pointer select-none rounded focus-visible:ring-2 focus-visible:ring-btnPrimary"
        onClick={changeShow}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          className={clsx(
            'hover:text-newTextColor',
            show && 'text-newTextColor'
          )}
        >
          <path
            d="M14 21H10M18 8C18 6.4087 17.3679 4.88258 16.2427 3.75736C15.1174 2.63214 13.5913 2 12 2C10.4087 2 8.8826 2.63214 7.75738 3.75736C6.63216 4.88258 6.00002 6.4087 6.00002 8C6.00002 11.0902 5.22049 13.206 4.34968 14.6054C3.61515 15.7859 3.24788 16.3761 3.26134 16.5408C3.27626 16.7231 3.31488 16.7926 3.46179 16.9016C3.59448 17 4.19261 17 5.38887 17H18.6112C19.8074 17 20.4056 17 20.5382 16.9016C20.6852 16.7926 20.7238 16.7231 20.7387 16.5408C20.7522 16.3761 20.3849 15.7859 19.6504 14.6054C18.7795 13.206 18 11.0902 18 8Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {!error && data && data.total > 0 && (
            <circle
              cx="17.0625"
              cy="5"
              r="4"
              fill="#FF3EA2"
              stroke="currentColor"
              strokeWidth="2"
              className="text-newBgColorInner"
            />
          )}
        </svg>
      </button>
      {show && (
        <NotificationOpenComponent
          key={user?.orgId + '-' + user?.id}
          close={() => setShow(false)}
        />
      )}
    </div>
  );
};
export default NotificationComponent;
