'use client';

import React, { FC, useCallback, useMemo, useState } from 'react';
import useSWRInfinite from 'swr/infinite';
import { useDebounce } from 'use-debounce';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  CalendarContext,
  useCalendar,
} from '@gitroom/frontend/components/launches/calendar.context';
import {
  CalendarItem,
  usePostActions,
} from '@gitroom/frontend/components/launches/calendar';
import { SelectCustomer } from '@gitroom/frontend/components/launches/select.customer';
import { SelectChannels } from '@gitroom/frontend/components/launches/select.channels';
import { DNDProvider } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';

type SearchPage = { posts: any[]; cursor: number; hasMore: boolean };

function useSearchPosts(params: string, enabled: boolean) {
  const fetch = useFetch();
  return useSWRInfinite<SearchPage>(
    (index, previous: SearchPage | null) =>
      enabled && (!index || previous?.hasMore)
        ? `/posts/search?${params}&cursor=${previous?.cursor || 0}`
        : null,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Search unavailable');
      return response.json();
    },
    { revalidateOnFocus: false, revalidateAll: true }
  );
}

const SearchPostsPage: FC<{
  data?: SearchPage;
  first: boolean;
  isLast: boolean;
  loadMore: () => void;
}> = ({ data, first, isLast, loadMore }) => {
  const t = useT();
  const user = useUser();
  const { integrations } = useCalendar();
  const modal = useModals();
  const {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  } = usePostActions(undefined, () => modal.closeById('add-edit-modal'));

  if (!data) {
    return (
      <div className="text-textColor text-center py-[20px]">
        {t('loading', 'Loading...')}
      </div>
    );
  }

  if (!data?.posts?.length && !data?.hasMore) {
    return (
      <div className="text-textColor text-center py-[20px]">
        {!first
          ? t('no_more_posts_found', 'No more posts found')
          : t('no_posts_found', 'No posts found')}
      </div>
    );
  }

  return (
    <>
      {(data?.posts || []).map((post: any) => (
        <div key={post.id} className="flex flex-col gap-[4px]">
          <div className="text-textColor/50 text-[12px]">
            {fromUtc(post.publishDate).format(
              isUSCitizen() ? 'MM/DD/YYYY hh:mm A' : 'DD/MM/YYYY HH:mm'
            )}
          </div>
          <CalendarItem
            display="day"
            isBeforeNow={false}
            date={fromUtc(post.publishDate)}
            state={post.state}
            statistics={openStatistics(post.id)}
            missingRelease={openMissingRelease(post.id)}
            openPost={openPost(post)}
            editPost={editPost(post, false)}
            duplicatePost={editPost(post, true)}
            copyDebugJson={user?.isSuperAdmin ? copyDebugJson(post) : undefined}
            post={post}
            integrations={integrations}
            deletePost={deletePost(post)}
          />
        </div>
      ))}
      {isLast && data?.hasMore && (
        <div
          onClick={loadMore}
          className="self-center cursor-pointer px-[16px] py-[8px] rounded-[8px] border border-newTableBorder hover:text-textItemFocused hover:bg-boxFocused text-[14px]"
        >
          {t('load_more', 'Load more')}
        </div>
      )}
    </>
  );
};

const SearchPostsContent: FC = () => {
  const t = useT();
  const calendar = useCalendar();
  const { reloadCalendarView } = calendar;
  const [keywords, setKeywords] = useState('');
  const [debouncedKeywords] = useDebounce(keywords.trim(), 300);
  const [customer, setCustomer] = useState(calendar.customer);
  const [selectedChannels, setSelectedChannels] = useState(
    calendar.selectedChannels
  );
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const params = useMemo(() => {
    return new URLSearchParams({
      keywords: debouncedKeywords,
      customer: customer || '',
      ...(selectedChannels ? { integrations: selectedChannels.join(',') } : {}),
      ...(startDate
        ? { startDate: newDayjs(startDate).startOf('day').utc().format() }
        : {}),
      ...(endDate
        ? { endDate: newDayjs(endDate).endOf('day').utc().format() }
        : {}),
    }).toString();
  }, [debouncedKeywords, customer, selectedChannels, startDate, endDate]);

  const {
    data: pages,
    error,
    size,
    setSize,
    mutate,
  } = useSearchPosts(params, debouncedKeywords.length >= 2);
  const loadMore = () => {
    void setSize(size + 1);
  };

  const changeCustomer = useCallback((value: string) => {
    setCustomer(value);
    setSelectedChannels(null);
  }, []);

  const onMutate = useCallback(() => {
    reloadCalendarView();
    void mutate();
  }, [reloadCalendarView, mutate]);

  const filterButtons = (
    <>
      <SelectCustomer
        customer={customer as string}
        onChange={changeCustomer}
        integrations={calendar.integrations}
      />
      <SelectChannels />
    </>
  );

  return (
    <CalendarContext.Provider
      value={{
        ...calendar,
        reloadCalendarView: onMutate,
        customer,
        selectedChannels,
        setSelectedChannels,
      }}
    >
      <div className="flex flex-col gap-[16px] text-textColor">
        <div className="flex flex-row gap-[8px] items-center">
          <input
            type="text"
            autoFocus={true}
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder={t(
              'search_posts_placeholder',
              'Search posts by keywords'
            )}
            className="flex-1 min-w-0 h-[44px] px-[14px] rounded-[8px] bg-newBgColorInner border border-newColColor text-[14px] outline-none focus:border-[#612BD3]"
          />
          <div className="hidden mobile:contents">{filterButtons}</div>
        </div>
        <div className="flex flex-row flex-wrap gap-[8px] items-end">
          <div className="contents mobile:hidden">{filterButtons}</div>
          <div className="flex flex-row gap-[8px] mobile:w-full">
            <div className="flex flex-col gap-[6px] mobile:flex-1 mobile:min-w-0">
              <div className="text-[12px] opacity-70">
                {t('search_posts_from', 'From')}
              </div>
              <input
                type="date"
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-newBgColorInner h-[42px] border border-newTableBorder rounded-[8px] px-[10px] mobile:px-[6px] mobile:text-[13px] text-[14px] text-textColor"
              />
            </div>
            <div className="flex flex-col gap-[6px] mobile:flex-1 mobile:min-w-0">
              <div className="text-[12px] opacity-70">
                {t('search_posts_to', 'To')}
              </div>
              <input
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-newBgColorInner h-[42px] border border-newTableBorder rounded-[8px] px-[10px] mobile:px-[6px] mobile:text-[13px] text-[14px] text-textColor"
              />
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-[10px] max-h-[60vh] overflow-auto -mx-[10px] px-[10px] pb-[2px] scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor">
          {debouncedKeywords.length < 2 ? (
            <div className="text-textColor/50 text-center py-[20px]">
              {t(
                'search_posts_hint',
                'Type at least 2 characters to search your posts'
              )}
            </div>
          ) : error ? (
            <div role="alert" className="text-center py-[20px]">
              {t('search_posts_unavailable', 'Could not load search results.')}
              <button
                type="button"
                className="ms-2 underline"
                onClick={() => void mutate()}
              >
                {t('try_again', 'Try again')}
              </button>
            </div>
          ) : (
            Array.from({ length: pages?.length || 1 }, (_, index) => (
              <SearchPostsPage
                key={index}
                data={pages?.[index]}
                first={index === 0}
                isLast={index === size - 1}
                loadMore={loadMore}
              />
            ))
          )}
        </div>
      </div>
    </CalendarContext.Provider>
  );
};

export const SearchPostsModal: FC<{ calendar: any }> = ({ calendar }) => {
  return (
    <CalendarContext.Provider value={calendar}>
      <DNDProvider>
        <SearchPostsContent />
      </DNDProvider>
    </CalendarContext.Provider>
  );
};
