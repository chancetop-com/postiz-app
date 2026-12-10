'use client';

import useSWR from 'swr';
import { useDebounce } from 'use-debounce';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useCustomProviderFunction } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import {
  normalizeSearchOutcome,
  SearchOutcome,
} from '@gitroom/frontend/components/new-launch/providers/search.outcome';

/**
 * Shared provider-function search used by the Location and Collaborator
 * pickers. The SWR key is scoped by provider function, a caller key, channel
 * and query, so a channel switch never reuses another channel's results (and
 * the two pickers never share each other's cache entry).
 */
export const useProviderSearch = <T>(options: {
  query: string;
  searchFunction: string;
  // Extra provider-function parameters (e.g. includeWithoutLocation).
  params?: Record<string, unknown>;
  // Distinguishes two searches that share the same provider function.
  key?: string;
}) => {
  const { query, searchFunction, params = {}, key = '' } = options;
  const { integration } = useIntegration();
  const { get } = useCustomProviderFunction();
  const [term] = useDebounce(query, 500);
  const ready = query && query === term && integration?.id;
  const paramsKey = JSON.stringify(params);
  const { data, isLoading } = useSWR<SearchOutcome<T>>(
    ready ? [searchFunction, key, integration.id, term, paramsKey] : null,
    async ([name, , , q]: [string, string, string, string, string]) => {
      try {
        return normalizeSearchOutcome(await get(name, { q, ...params }));
      } catch {
        return { status: 'error', data: [] };
      }
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  return {
    results: data?.data ?? [],
    status: data?.status ?? 'ok',
    loading: query !== term || isLoading,
  };
};
