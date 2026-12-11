// @vitest-environment jsdom
import 'reflect-metadata';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import { Impersonate } from '@gitroom/frontend/components/layout/impersonate';
import { ModalManager } from '@gitroom/frontend/components/layout/new-modal';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import {
  VariableContextComponent,
  useVariables,
} from '@gitroom/react/helpers/variable.context';

function Organization({ orgId }: { orgId: string }) {
  return (
    <VariableContextComponent {...useVariables()} billingEnabled>
      <FetchWrapperComponent baseUrl="">
        <ContextWrapper
          user={{ orgId, impersonate: true, tier: 'TEAM' } as any}
        >
          <ModalManager>
            <Impersonate />
          </ModalManager>
        </ContextWrapper>
      </FetchWrapperComponent>
    </VariableContextComponent>
  );
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('discards the previous merchant’s usage, balance and period when the selected organization changes within one SWR cache', async () => {
  const usage: Record<string, number[]> = { alpha: [11, 12], beta: [21, 22] };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const org = new Headers(init.headers).get('impersonate')!;
    if (!url.startsWith('/billing/credits-usage')) {
      return Response.json({ credits: org === 'alpha' ? 101 : 202 });
    }
    const period = Number(
      new URL(url, 'http://localhost').searchParams.get('page')
    );
    return Response.json({
      hasMore: !period,
      rows: [
        {
          id: org,
          type: 'ai_images',
          credits: usage[org][period],
          createdAt: '2026-01-01',
          source: null,
          path: null,
          clips: null,
        },
      ],
    });
  });
  const cache = new Map();
  const select = (orgId: string) => {
    sessionStorage.setItem('impersonate', orgId);
    return (
      <SWRConfig value={{ provider: () => cache }}>
        <Organization orgId={orgId} />
      </SWRConfig>
    );
  };
  const view = render(select('alpha'));
  fireEvent.click(screen.getByText('AI Credits'));
  await screen.findByRole('cell', { name: '11' });
  fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
  await screen.findByRole('cell', { name: '12' });
  view.rerender(select('beta'));
  expect(screen.queryByRole('cell', { name: '12' })).toBeNull();
  await screen.findByRole('cell', { name: '21' });
  expect((await screen.findAllByText('202')).length).toBe(3);
  fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
  await screen.findByRole('cell', { name: '22' });
});

it('shows a failed usage request separately from an empty period and retries it', async () => {
  let failed = true;
  vi.stubGlobal('fetch', async (url: string) =>
    url.startsWith('/billing/credits-usage')
      ? failed
        ? Response.json({ message: 'Unavailable' }, { status: 500 })
        : Response.json({ rows: [] })
      : Response.json({ credits: 3 })
  );
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <Organization orgId="alpha" />
    </SWRConfig>
  );
  fireEvent.click(screen.getAllByText('AI Credits').at(-1)!);
  expect((await screen.findAllByRole('alert')).at(-1)!.textContent).toContain(
    'Could not load credit usage'
  );
  expect(screen.queryByText('No usage in this period')).toBeNull();
  failed = false;
  fireEvent.click(screen.getAllByRole('button', { name: 'Try again' }).at(-1)!);
  await screen.findAllByText('No usage in this period');
});
