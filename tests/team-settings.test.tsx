// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AddMember } from '@gitroom/frontend/components/settings/teams.component';

const ui = vi.hoisted(() => ({
  fetch: vi.fn(),
  copy: vi.fn(),
  close: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => ui.fetch,
}));
vi.mock('copy-to-clipboard', () => ({ default: ui.copy }));
vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ closeAll: ui.close }),
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: ui.toast }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function submitInvite() {
  render(<AddMember />);
  fireEvent.change(screen.getByPlaceholderText('Enter email'), {
    target: { value: 'teammate@example.test' },
  });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'USER' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send Invitation Link' }));
}

it('keeps the invitation URL available to share after email failure even with clipboard access denied', async () => {
  const url = 'http://localhost/?org=signed-invitation';
  ui.copy.mockReturnValue(false);
  ui.fetch.mockResolvedValue(Response.json({ url, emailFailed: true }));
  await submitInvite();
  expect(await screen.findByDisplayValue(url)).toBeTruthy();
  expect(ui.close).not.toHaveBeenCalled();
});
