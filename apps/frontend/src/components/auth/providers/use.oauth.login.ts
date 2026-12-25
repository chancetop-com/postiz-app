'use client';

import { useCallback, useRef } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export const useOAuthLogin = (
  provider: 'APPLE' | 'GITHUB' | 'GOOGLE' | 'GENERIC',
  errorLabel?: string
) => {
  const fetch = useFetch();
  const loading = useRef(false);

  return useCallback(async () => {
    // a double click would start two sign-ins and fail the first
    if (loading.current) {
      return;
    }
    loading.current = true;
    let navigating = false;
    try {
      const response = await fetch(`/auth/oauth/${provider}`);
      if (!response.ok) {
        throw new Error(
          `Login link request failed with status ${response.status}`
        );
      }
      const link = await response.text();
      if (!link) {
        throw new Error('Empty login link');
      }
      navigating = true;
      window.location.href = link;
    } catch (error) {
      if (errorLabel) {
        console.error(errorLabel, error);
      }
    } finally {
      if (!navigating) {
        loading.current = false;
      }
    }
  }, [fetch, provider, errorLabel]);
};
