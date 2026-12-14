'use client';

import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useTranslationSettings } from '@gitroom/react/translation/get.transation.service.client';

export function useCollaborationRequest() {
  const fetch = useFetch();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  return async (
    url: string,
    options?: Pick<RequestInit, 'method' | 'body'>
  ) => {
    const response = await fetch(url, {
      ...options,
      headers: { 'Accept-Language': language },
    });
    if (!response.ok) throw response;
    return response.json();
  };
}

export type CollaborationSource = 'local' | 'instagram' | 'facebook';

export function collaborationFailure(
  error: unknown,
  source: CollaborationSource
) {
  const status = error instanceof Response ? error.status : undefined;
  if (status === 409) return 'reconnect';
  if (status === 429 && source === 'instagram') return 'quota';
  return 'failed';
}
