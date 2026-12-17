// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { SWRConfig } from 'swr';
import { AutomationSelect } from '@gitroom/frontend/components/launches/automation.select.component';
import { RenderAnalytics } from '@gitroom/frontend/components/platform-analytics/render.analytics';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ commentAutomations: true }),
}));
vi.mock('@gitroom/react/helpers/use.media.directory', () => ({
  useMediaDirectory: () => ({ set: (p: string) => p }),
}));
vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({}),
}));
vi.mock('@gitroom/frontend/components/automations/automation.modal', () => ({
  AutomationModal: () => null,
}));
vi.mock(
  '@gitroom/frontend/components/launches/helpers/use.integration',
  () => ({
    useIntegration: () => ({
      integration: {
        id: 'channel',
        identifier: 'facebook',
        automations: ['reply'],
      },
      value: [],
    }),
  })
);
vi.mock(
  '@gitroom/frontend/components/launches/helpers/use.existing.data',
  () => ({
    useExistingData: () => ({
      integration: 'channel',
      posts: [{ id: 'post' }],
    }),
  })
);
afterEach(cleanup);

function Editor() {
  const form = useForm({ defaultValues: { automationId: '' } });
  return (
    <FormProvider {...form}>
      <AutomationSelect />
    </FormProvider>
  );
}

it('loads saved post history when the channel supplies the automation', async () => {
  request.mockImplementation(async (path: string) => {
    if (path === '/automations/types')
      return Response.json([{ identifier: 'facebook', actions: [] }]);
    if (path === '/automations/post/post')
      return Response.json({
        stats: { sent: 7, failed: 0, queued: 0 },
        runs: [],
      });
    return Response.json([
      {
        id: 'rule',
        name: 'Default rule',
        platform: 'facebook',
        activated: true,
        channels: ['channel'],
        reply: ['hello'],
        dm: [],
      },
    ]);
  });
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <Editor />
    </SWRConfig>
  );
  expect(await screen.findByText('7')).toBeTruthy();
});

it('shows post-level analytics when the channel has no aggregate metrics', async () => {
  request.mockImplementation(async (path: string) =>
    Response.json(
      path.includes('/posts?')
        ? [
            {
              id: 'post',
              content: 'Best post',
              image: '[]',
              publishDate: '2026-12-01',
              analytics: [{ label: 'Clicks', total: '3' }],
            },
          ]
        : []
    )
  );
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <RenderAnalytics integration={{ id: 'channel' } as any} date={7} />
    </SWRConfig>
  );
  expect(await screen.findByText('Best post')).toBeTruthy();
  expect(screen.getByText('Reconnect channel')).toBeTruthy();
});
