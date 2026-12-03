// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { useAutomationTypes } from '@gitroom/frontend/components/automations/use.automations';

const { fetchTypes } = vi.hoisted(() => ({ fetchTypes: vi.fn() }));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => fetchTypes,
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ automations: true }),
}));
afterEach(cleanup);

it.each([200, 500])(
  'keeps the editor usable for a malformed automation response (HTTP %s)',
  async (status) => {
    fetchTypes.mockResolvedValue(
      Response.json({ message: 'Unavailable' }, { status })
    );
    const { result } = renderHook(useAutomationTypes, {
      wrapper: ({ children }) => (
        <SWRConfig
          value={{ provider: () => new Map(), shouldRetryOnError: false }}
        >
          {children}
        </SWRConfig>
      ),
    });
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(
      result.current.data?.some((rule) => rule.identifier === 'facebook')
    ).toBe(false);
  }
);
