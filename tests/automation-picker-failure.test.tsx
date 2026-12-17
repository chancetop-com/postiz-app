// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import {
  useAutomationTypes,
  useAutomations,
  useAutomationRuns,
} from '@gitroom/frontend/components/automations/use.automations';

const { fetchTypes, flags } = vi.hoisted(() => ({
  fetchTypes: vi.fn(),
  flags: {
    commentAutomations: true,
    directMessages: true,
    directMessagesAutomations: true,
  },
}));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => fetchTypes,
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => flags,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  flags.commentAutomations = true;
});

it('does not load comment rules or history for a DM-only workspace', () => {
  flags.commentAutomations = false;
  fetchTypes.mockImplementation(async () => Response.json([]));
  renderHook(() => {
    useAutomationTypes();
    useAutomations();
    useAutomationRuns('post');
  });
  expect(fetchTypes).not.toHaveBeenCalled();
});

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
