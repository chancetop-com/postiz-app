'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useVariables } from '@gitroom/react/helpers/variable.context';

export interface AutomationActionInterface {
  type: 'reply' | 'dm';
  title: string;
  description: string;
  scopes: string[];
  maxLength: number;
  linksClickable: boolean;
  methodName: string;
}

export interface AutomationTypeInterface {
  name: string;
  identifier: string;
  actions: AutomationActionInterface[];
}

export interface AutomationInterface {
  id: string;
  name: string;
  platform: string;
  activated: boolean;
  trigger: {
    match: 'any' | 'contains' | 'word' | 'exact';
    keywords: string[];
    exclude: string[];
  };
  reply: string[];
  dm: string[];
  channels: string[];
  stats: { sent: number; failed: number; skipped: number };
}

export interface AutomationRunsInterface {
  stats: { queued: number; sent: number; failed: number; skipped: number };
  runs: {
    id: string;
    senderName?: string;
    text: string;
    status: 'QUEUED' | 'SENT' | 'SKIPPED' | 'FAILED';
    reason?: string;
    createdAt: string;
  }[];
}

// loaded once on mount: with fallbackData and without revalidateIfStale, SWR
// would never fetch at all
const swrOptions = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  revalidateIfStale: false,
  revalidateOnMount: true,
  refreshWhenHidden: false,
  refreshWhenOffline: false,
};

async function fetchAutomationList<T>(
  fetch: ReturnType<typeof useFetch>,
  path: string
): Promise<T[]> {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Could not load automations');
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error('Invalid automation list');
  return items;
}

// the platforms that can run automations and their actions
export const useAutomationTypes = () => {
  const fetch = useFetch();
  const { commentAutomations } = useVariables();
  const load = useCallback(
    () =>
      fetchAutomationList<AutomationTypeInterface>(fetch, '/automations/types'),
    [fetch]
  );
  // nothing to load when automations are off on this instance
  return useSWR<AutomationTypeInterface[]>(
    commentAutomations ? 'automation-types' : null,
    load,
    {
      ...swrOptions,
      fallbackData: [],
    }
  );
};

export const useAutomations = () => {
  const fetch = useFetch();
  const { commentAutomations } = useVariables();
  const load = useCallback(
    () => fetchAutomationList<AutomationInterface>(fetch, '/automations'),
    [fetch]
  );
  return useSWR<AutomationInterface[]>(
    commentAutomations ? 'automations' : null,
    load,
    {
      ...swrOptions,
      fallbackData: [],
    }
  );
};

// the people the automation of a published post reached
export const useAutomationRuns = (postId?: string) => {
  const fetch = useFetch();
  const { commentAutomations } = useVariables();
  const load = useCallback(async () => {
    return (await fetch(`/automations/post/${postId}`)).json();
  }, [fetch, postId]);
  return useSWR<AutomationRunsInterface>(
    commentAutomations && postId ? `automation-runs-${postId}` : null,
    load,
    swrOptions
  );
};
