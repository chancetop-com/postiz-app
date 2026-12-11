// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { mutate } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import { ReviewAskBanner } from '@gitroom/frontend/components/launches/review.ask.banner';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('hides a previously eligible calendar review banner when billing is off', async () => {
  const user = new UsersService(
    {
      getReviewAsk: async () => ({ createdAt: new Date('2020-01-01') }),
    } as never,
    undefined!,
    undefined!,
    undefined!
  );
  request.mockImplementation(async (path: string) => {
    expect(path).toBe('/user/review-ask');
    return Response.json(await user.getReviewAsk('fixture-account'));
  });
  vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
  render(<ReviewAskBanner />);
  await screen.findByRole('button', { name: /Review us on/ });
  vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
  await act(async () => {
    await mutate('/user/review-ask');
  });
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('button', { name: /Review us on/ })).toBeNull();
});
