'use client';

import useSWR from 'swr';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { orderBy, uniqBy } from 'lodash';
import clsx from 'clsx';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { Channels } from '@gitroom/frontend/components/ui/channels';
import { subscribeToChannelUpdates } from '@gitroom/frontend/components/launches/channel.popup';
import {
  suggestedFeatures,
  useReconnectSuggested,
} from '@gitroom/frontend/components/launches/reconnect.suggested';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { RenderAnalytics } from '@gitroom/frontend/components/platform-analytics/render.analytics';
import dayjs from 'dayjs';
import { Button } from '@gitroom/react/form/button';
import { useRouter } from 'next/navigation';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';

// Every provider with channel analytics, for the empty state
const useAnalyticsProviders = (enabled: boolean) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await (await fetch('/integrations')).json()).social.filter(
      (p: any) => p.analyticsDays?.length
    );
  }, []);
  return useSWR(enabled ? 'analytics-providers' : null, load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    fallbackData: [],
  });
};

export const PlatformAnalytics = () => {
  const t = useT();
  const router = useRouter();

  const [current, setCurrent] = useState<string>();
  const [key, setKey] = useState(7);
  const [refresh, setRefresh] = useState(false);
  const toaster = useToaster();
  const reconnectSuggested = useReconnectSuggested('analytics');
  const { data, isLoading, mutate } = useIntegrationList();
  useEffect(() => subscribeToChannelUpdates(() => mutate()), [mutate]);
  const sortedIntegrations = useMemo(() => {
    return orderBy(
      data.filter(
        (channel: { analyticsDays?: number[] }) => channel.analyticsDays?.length
      ),
      ['type', 'disabled', 'identifier'],
      ['desc', 'asc', 'asc']
    );
  }, [data]);
  const { data: analyticsProviders } = useAnalyticsProviders(
    !isLoading && !sortedIntegrations.length
  );
  const currentIntegration = useMemo(() => {
    return (
      sortedIntegrations.find((channel) => channel.id === current) ??
      sortedIntegrations[0]
    );
  }, [current, sortedIntegrations]);
  const options = useMemo(() => {
    if (!currentIntegration) {
      return [];
    }
    // The ranges come from the provider (analyticsDays)
    const days: Record<number, string> = {
      7: t('7_days', '7 Days'),
      30: t('30_days', '30 Days'),
      90: t('90_days', '90 Days'),
    };
    return (currentIntegration.analyticsDays as number[])
      .filter((p) => days[p])
      .map((p) => ({
        key: p,
        value: days[p],
      }));
  }, [currentIntegration]);
  const keys = useMemo(() => {
    if (!currentIntegration) {
      return 7;
    }
    if (options.find((p) => p.key === key)) {
      return key;
    }
    return options[0]?.key;
  }, [key, currentIntegration]);

  if (isLoading) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] transition-all items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  if (!sortedIntegrations.length && !isLoading) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-col gap-[15px] transition-all flex-1 justify-center items-center text-center">
        <div>
          <img src="/peoplemarketplace.svg" />
        </div>
        <div className="text-[48px]">
          {t('can_t_show_analytics_yet', "Can't show analytics yet")}
          <br />
          {t(
            'you_have_to_add_social_media_channels',
            'You have to add Social Media channels'
          )}
        </div>
        {!!analyticsProviders.length && (
          <div className="text-[20px]">
            {t('supported', 'Supported:')}
            {uniqBy(
              analyticsProviders.map((p: any) => p.name),
              (p: string) => p.toLowerCase()
            ).join(', ')}
          </div>
        )}
        <Button onClick={() => router.push('/launches')}>
          {t(
            'go_to_the_calendar_to_add_channels',
            'Go to the calendar to add channels'
          )}
        </Button>
      </div>
    );
  }
  return (
    <>
      <Channels
        channels={sortedIntegrations}
        current={currentIntegration}
        reauthSuggested={(channel) =>
          !!suggestedFeatures('analytics', channel).length
        }
        onReauthSuggested={(channel) => reconnectSuggested(channel)()}
        select={(channel) => {
          if (channel.refreshNeeded) {
            toaster.show(
              'Please reconnect the channel from the calendar',
              'warning'
            );
            return;
          }
          setRefresh(true);
          setTimeout(() => setRefresh(false), 10);
          setCurrent(channel.id);
        }}
      />
      <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px] mobile:p-[12px] gap-[12px]">
        {!!options.length && (
          <div className="flex-1 flex flex-col gap-[14px]">
            <div className="flex items-center justify-between gap-[12px] mobile:flex-col mobile:items-stretch">
              <div className="flex flex-col min-w-0">
                <div className="text-[18px] font-[600] truncate">
                  {currentIntegration?.name}
                </div>
                <div className="text-[13px] text-textItemBlur">
                  {dayjs().subtract(keys, 'day').format('MMM D')} -{' '}
                  {dayjs().format('MMM D, YYYY')}
                </div>
              </div>
              <div className="flex p-[4px] border border-newTableBorder rounded-[8px] text-[14px] font-[500]">
                {options.map((option) => (
                  <button
                    type="button"
                    key={option.key}
                    onClick={() => setKey(option.key)}
                    className={clsx(
                      'pt-[6px] pb-[5px] px-[12px] min-w-[80px] text-center rounded-[6px] mobile:flex-1 mobile:min-w-0',
                      keys === option.key
                        ? 'text-textItemFocused bg-boxFocused'
                        : 'text-textItemBlur'
                    )}
                  >
                    {option.value}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex-1">
              {!!keys && !!currentIntegration && !refresh && (
                <RenderAnalytics integration={currentIntegration} date={keys} />
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
